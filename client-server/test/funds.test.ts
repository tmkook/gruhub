import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ClientServerDb } from '../src/db';
import { migrate } from '../src/migrations';

let db: ClientServerDb;
const owner = { deviceId: 'dev', productName: 'douyin', userId: 1, accountKey: 'acct' };
beforeEach(() => {
  db = new ClientServerDb(':memory:');
  db.funds.adjust(1, 1000);
  db.upsertDevice({ ...owner, name: 'test' });
  db.upsertAccount({ ...owner, externalId: 'a', nickname: 'demo', acceptStatus: 'ready' });
});
afterEach(() => db.close());

function reserve(orderNo: string, amount: number) {
  return db.funds.reserve(1, 'dev', { orderNo, amount, ptcode: 'wechat' });
}
function bind(orderNo: string, amount: number) {
  return db.upsertClientOrder({
    ...owner,
    orderKey: 'key' + orderNo,
    orderNo,
    tradeNo: 't' + orderNo,
    amount,
    ptcode: 'wechat',
    expiresAt: Date.now() + 60000,
  });
}

test('在途派单占额，账号和用户限额同时校验', async () => {
  const results = await Promise.all(['a', 'b'].map(async (no) => reserve(no, 600)));
  expect(results).toEqual(['acct', null]);
  expect(db.funds.available(1)).toBe(400);
  expect(() => bind('a', 500)).toThrow();
  const order = bind('a', 600);
  expect(db.funds.adjust(1, 599)).toBeFalse();
  db.markOrderPaid(order, 'ta');
  db.sqlite.run('UPDATE accounts SET daily_limit=700,total_limit=750');
  expect(reserve('b', 101)).toBeNull();
  db.sqlite.run("UPDATE orders SET paid_at=1 WHERE order_no='a'");
  expect(reserve('b', 151)).toBeNull();
  expect(reserve('b', 150)).toBe('acct');
  expect(reserve('c', 1)).toBeNull();
});

test('迟付扣款一次，重复确认与账面余额无关', () => {
  reserve('a', 600);
  const order = bind('a', 600);
  db.sqlite.run("UPDATE user_ledgers SET expires_at=1 WHERE kind='hold'");
  expect(db.funds.available(1)).toBe(1000);
  expect(db.funds.releaseExpired()).toHaveLength(1);
  expect(db.funds.releaseExpired()).toHaveLength(0);
  expect(db.funds.adjust(1, 500)).toBeTrue();
  db.markOrderPaid(order, 'ta');
  db.markOrderPaid(order, 'ta');
  expect(db.funds.available(1)).toBe(-100);
  expect(reserve('b', 1)).toBeNull();
  expect(db.funds.list('a', 'charge', 10, 0).total).toBe(1);
  expect(db.getAccountByKey('acct')?.today_paid_count).toBe(1);
});

test('流水写入失败回滚扣款和支付状态', () => {
  reserve('a', 100);
  const order = bind('a', 100);
  db.sqlite.run(
    "CREATE TRIGGER fail_charge BEFORE INSERT ON user_ledgers WHEN NEW.kind='charge' BEGIN SELECT RAISE(ABORT,'test'); END;",
  );
  expect(() => db.markOrderPaid(order, 'ta')).toThrow();
  expect(db.getOrderByNo('a')?.status).toBe('pending');
  expect(db.getUserById(1)?.balance).toBe(1000);
  expect(db.funds.available(1)).toBe(900);
  expect(db.getAccountByKey('acct')?.today_paid_count).toBe(0);
});

test('没有占用凭证的历史订单和本地测试单不追扣', () => {
  const order = db.upsertClientOrder({
    ...owner,
    orderKey: 'old',
    amount: 200,
    ptcode: 'wechat',
    expiresAt: Date.now() + 10000,
  });
  db.sqlite.run("UPDATE orders SET order_no='OLD' WHERE id=?", [order.id]);
  db.markOrderPaid(db.getOrderByNo('OLD')!, 'legacy');
  const pool = db.upsertClientOrder({
    ...owner,
    orderKey: 'pool',
    amount: 100,
    ptcode: 'wechat',
    isTest: true,
    expiresAt: Date.now() + 10000,
  });
  db.markOrderPaid(pool, 'pool');
  expect(db.funds.available(1)).toBe(1000);
  expect(db.funds.list('', 'charge', 10, 0).total).toBe(0);
});

test('旧库升级后重新打开，保留历史订单和新占用', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const temp = mkdtempSync(join(tmpdir(), 'funds-test-'));
  let dbFile = new ClientServerDb(join(temp, 'test.db'));
  try {
    dbFile.funds.adjust(1, 900);
    dbFile.upsertDevice({ ...owner, name: 'test' });
    dbFile.upsertAccount({ ...owner, externalId: 'a', nickname: 'demo', acceptStatus: 'ready' });
    dbFile.upsertClientOrder({
      ...owner,
      orderKey: 'legacy',
      amount: 200,
      ptcode: 'wechat',
      expiresAt: Date.now() + 10000,
    });
    dbFile.sqlite.run("UPDATE orders SET order_no='legacy', ptcode='wx'; DROP TABLE user_ledgers;");
    dbFile.close();
    dbFile = new ClientServerDb(join(temp, 'test.db'));
    expect(dbFile.getOrderByNo('legacy')?.ptcode).toBe('wechat');
    dbFile.markOrderPaid(dbFile.getOrderByNo('legacy')!, 't');
    expect(dbFile.funds.available(1)).toBe(900);
    dbFile.funds.reserve(1, 'dev', { orderNo: 'new', ptcode: 'wechat', amount: 800 });
    dbFile.close();
    dbFile = new ClientServerDb(join(temp, 'test.db'));
    expect(dbFile.funds.available(1)).toBe(100);
    expect(dbFile.sqlite.query('PRAGMA foreign_key_check').all()).toHaveLength(0);
  } finally {
    dbFile.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

test('重建旧表后保留在途占额、流水外键和级联删除', () => {
  reserve('active', 300);
  const order = bind('active', 300);
  db.sqlite.run(`
    PRAGMA foreign_keys = OFF;
    CREATE TABLE legacy_devices AS SELECT * FROM devices;
    DROP TABLE devices;
    ALTER TABLE legacy_devices RENAME TO devices;
    PRAGMA foreign_keys = ON;
  `);
  migrate(db.sqlite);
  migrate(db.sqlite);
  expect(db.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.funds.hold('active')?.order_id).toBe(order.id);
  expect(db.funds.available(1)).toBe(700);
  db.sqlite.run("DELETE FROM devices WHERE device_id='dev'");
  expect(db.getOrderByNo('active')).toBeNull();
  expect(db.funds.hold('active')).toBeNull();
  expect(db.funds.available(1)).toBe(1000);
});

test('重连保留历史页之外的待查订单，只核对当前设备的缓存键', () => {
  for (let i = 0; i < 204; i++) {
    db.upsertClientOrder({
      ...owner, orderKey: 'p' + i, amount: 1, ptcode: 'wechat',
      status: i === 0 ? 'pending' : 'expired',
      expiresAt: i === 0 ? Date.now()+1000 : 1,
    });
  }
  const snapshot = db.welcomeOrders('dev', 'douyin', ['p1', 'missing']);
  expect(snapshot.orders).toHaveLength(202);
  expect(snapshot.orders.map(o => o.order_key)).toContain('p0');
  expect(snapshot.orders.map(o => o.order_key)).toContain('p1');
  expect(snapshot.removed).toEqual(['missing']);
  expect(db.welcomeOrders('other', 'douyin', ['p0']).orders).toHaveLength(0);
});

test('仅明确未执行时排除忙账号重新预占，普通失败保留占用', async () => {
  const {WsHub} = await import('../src/ws-hub');
  const hub = new WsHub(db, 'test');
  db.upsertAccount({...owner, accountKey:'busy', externalId:'b', nickname:'busy',weight:999,acceptStatus:'ready'});
  const picked: string[] = [];
  const ws = {
    data: {...owner, username:'test'},
    send(raw: string) {
      const {type,id,data} = JSON.parse(raw);
      if(type !== 'order.create.req') return;
      picked.push(data.account_key);
      const result = data.order_no === 'unknown' ? {ok:false,error_code:'CREATE_FAILED'}
        : data.account_key === 'busy' || data.order_no === 'decline'
          ? {ok:false,error_code:'NOT_STARTED'}
          : {ok:true,trade_no:'trade',order_key:'key',account_key:data.account_key};
      queueMicrotask(() => hub.onMessage(ws, JSON.stringify({
        type:'order.create.ack',data:{...result,order_no:data.order_no,req_id:id},
      })));
    },
  } as unknown as Parameters<typeof hub.onOpen>[0];
  hub.onOpen(ws);
  hub.onMessage(ws,JSON.stringify({type:'client.heartbeat',data:{device_ready:true}}));
  const dispatch = (orderNo: string) => hub.dispatchCreateOrder({
    orderNo, amount:300, productName:'douyin',ptcode:'wechat',extractSchema:false,
  });
  expect((await dispatch('retry')).account_key).toBe('acct');
  expect(picked).toEqual(['busy','acct']);
  expect(db.funds.available(1)).toBe(700);
  await expect(dispatch('decline')).rejects.toThrow('可用额度不足');
  expect(db.funds.available(1)).toBe(700);
  await expect(dispatch('unknown')).rejects.toThrow('CREATE_FAILED');
  expect(picked).toHaveLength(5);
  expect(db.funds.available(1)).toBe(400);
});
