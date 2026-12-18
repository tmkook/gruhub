import { afterEach, beforeEach, expect, test } from 'bun:test';
import { ClientServerDb } from '../src/db';
import { shanghaiDayStart } from '../src/funds';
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

test('APP 端未建单成功（含普通失败与断线）时释放占用并轮询下一个账号/用户', async () => {
  const { WsHub, NoAvailableDeviceError, UnsupportedPtcodeError } = await import('../src/ws-hub');
  const hub = new WsHub(db, 'test');
  // 用户 1 下两个账号（busy 权重更高）
  db.upsertAccount({
    ...owner,
    accountKey: 'busy',
    externalId: 'b',
    nickname: 'busy',
    weight: 999,
    acceptStatus: 'ready',
  });
  // 用户 2 下一个设备与账号，用于验证跨用户/跨设备轮询
  const user2 = db.createUser({
    username: 'user2',
    password: 'secret',
    productName: 'douyin',
    balance: 1000,
  });
  db.upsertDevice({ deviceId: 'dev2', userId: user2.id, productName: 'douyin', name: 'dev2' });
  db.upsertAccount({
    deviceId: 'dev2',
    userId: user2.id,
    productName: 'douyin',
    accountKey: 'acct2',
    externalId: 'c',
    nickname: 'user2-acct',
    acceptStatus: 'ready',
  });

  const picked: string[] = [];
  const makeWs = (
    data: { deviceId: string; userId: number; productName: string; username: string },
    respond: (
      reqData: Record<string, unknown>,
      reqId: string,
      ws: Parameters<typeof hub.onOpen>[0],
    ) => void,
  ) => {
    const ws = {
      data,
      send(raw: string) {
        const { type, id, data: reqData } = JSON.parse(raw);
        if (type !== 'order.create.req') return;
        picked.push(reqData.account_key);
        respond(reqData, id, ws);
      },
    } as unknown as Parameters<typeof hub.onOpen>[0];
    return ws;
  };

  const ws1 = makeWs({ ...owner, username: 'admin' }, (reqData, reqId, ws) => {
    const orderNo = String(reqData.order_no);
    const acc = String(reqData.account_key);
    let result: Record<string, unknown>;
    if (orderNo === 'unsupported') {
      result = { ok: false, error_code: 'UNSUPPORTED_PTCODE' };
    } else if (orderNo === 'cross_user') {
      // 用户 1 两个账号分别返回 CREATE_FAILED 和 NOT_STARTED，应顺延到用户 2
      result =
        acc === 'busy'
          ? { ok: false, error_code: 'CREATE_FAILED', error_message: '风控拦截' }
          : { ok: false, error_code: 'NOT_STARTED' };
    } else if (orderNo === 'all_fail') {
      result = { ok: false, error_code: 'CREATE_FAILED', error_message: '建单失败' };
    } else if (acc === 'busy') {
      result = { ok: false, error_code: 'CREATE_FAILED', error_message: '账号异常' };
    } else {
      result = { ok: true, trade_no: 'trade', order_key: 'key_' + orderNo, account_key: acc };
    }
    queueMicrotask(() =>
      hub.onMessage(
        ws,
        JSON.stringify({
          type: 'order.create.ack',
          data: { ...result, order_no: orderNo, req_id: reqId },
        }),
      ),
    );
  });

  const ws2 = makeWs(
    { deviceId: 'dev2', userId: user2.id, productName: 'douyin', username: 'user2' },
    (reqData, reqId, ws) => {
      const orderNo = String(reqData.order_no);
      const acc = String(reqData.account_key);
      const result =
        orderNo === 'all_fail'
          ? { ok: false, error_code: 'CREATE_FAILED', error_message: '用户2也失败' }
          : { ok: true, trade_no: 'trade2', order_key: 'key_' + orderNo, account_key: acc };
      queueMicrotask(() =>
        hub.onMessage(
          ws,
          JSON.stringify({
            type: 'order.create.ack',
            data: { ...result, order_no: orderNo, req_id: reqId },
          }),
        ),
      );
    },
  );

  hub.onOpen(ws1);
  hub.onMessage(
    ws1,
    JSON.stringify({
      type: 'client.heartbeat',
      data: { device_ready: true, capacity: { free_slots: 5 } },
    }),
  );

  const dispatch = (orderNo: string) =>
    hub.dispatchCreateOrder({
      orderNo,
      amount: 300,
      productName: 'douyin',
      ptcode: 'wechat',
      extractSchema: false,
    });

  // 1. 仅 dev 在线时，busy 报 CREATE_FAILED，自动轮询到同设备 acct 并成功，仅占用 acct 对应额度
  expect((await dispatch('retry_same_dev')).account_key).toBe('acct');
  expect(picked).toEqual(['busy', 'acct']);
  expect(db.funds.available(1)).toBe(700);
  db.clearDispatchFailure('dev', 'busy');

  // 2. 用户 2 的设备 dev2 上线就绪；dev 的 busy 失败后，因 dev 还有健康号 acct（账号级失败不惩罚整台设备），按权重/可用账号数继续尝试 dev(acct) 再顺延到 dev2(acct2)
  hub.onOpen(ws2);
  hub.onMessage(
    ws2,
    JSON.stringify({
      type: 'client.heartbeat',
      data: { device_ready: true, capacity: { free_slots: 1 } },
    }),
  );
  picked.length = 0;
  expect((await dispatch('cross_user')).account_key).toBe('acct2');
  expect(picked).toEqual(['busy', 'acct', 'acct2']);
  expect(db.funds.available(1)).toBe(700);
  expect(db.funds.available(user2.id)).toBe(700);
  db.clearDispatchFailure('dev', 'busy');

  // 3. 所有候选账号均失败时，释放全部占用并抛 NoAvailableDeviceError
  picked.length = 0;
  await expect(dispatch('all_fail')).rejects.toBeInstanceOf(NoAvailableDeviceError);
  expect(picked).toEqual(['busy', 'acct', 'acct2']);
  expect(db.funds.available(1)).toBe(700);
  expect(db.funds.available(user2.id)).toBe(700);
  db.clearDispatchFailure('dev', 'busy');
  db.clearDispatchFailure('dev', 'acct');
  db.clearDispatchFailure('dev2', 'acct2');

  // 4. UNSUPPORTED_PTCODE 直接拒绝，不继续轮询其他账号
  picked.length = 0;
  await expect(dispatch('unsupported')).rejects.toBeInstanceOf(UnsupportedPtcodeError);
  expect(picked).toEqual(['busy']);
  expect(db.funds.available(1)).toBe(700);
});

test('核销设备与账号列表返回关联用户名和设备名，并支持关键词检索', () => {
  const devices = db.queryDevices();
  expect(devices.total).toBe(1);
  expect(devices.items[0]?.username).toBe('admin');

  const accounts = db.queryAccounts();
  expect(accounts.total).toBe(1);
  expect(accounts.items[0]?.username).toBe('admin');
  expect(accounts.items[0]?.device_name).toBe('test');

  expect(db.queryAccounts({ keyword: 'admin' }).total).toBe(1);
  expect(db.queryAccounts({ keyword: 'test' }).total).toBe(1);
  expect(db.queryAccounts({ keyword: 'not-exist' }).total).toBe(0);
});

test('建单失败在数据库持久化 fail_count 降权，成功后清零，且支持服务端开关控制 pool.prepull', async () => {
  const { WsHub } = await import('../src/ws-hub');
  const hubOff = new WsHub(db, 'test', undefined, false);
  expect(hubOff.isPoolPrepullEnabled).toBe(false);
  const hub = new WsHub(db, 'test', undefined, true);
  expect(hub.isPoolPrepullEnabled).toBe(true);

  db.upsertAccount({
    ...owner,
    accountKey: 'busy',
    externalId: 'b',
    nickname: 'busy',
    weight: 999,
    acceptStatus: 'ready',
  });

  const picked: string[] = [];
  const prepullMessages: Array<Record<string, unknown>> = [];
  let failBusy = true;

  const ws = {
    data: { ...owner, username: 'admin' },
    send(raw: string) {
      const { type, id, data: reqData } = JSON.parse(raw);
      if (type === 'pool.prepull') {
        prepullMessages.push(reqData);
        return;
      }
      if (type !== 'order.create.req') return;
      const acc = String(reqData.account_key);
      picked.push(acc);
      const ok = !(failBusy && acc === 'busy');
      queueMicrotask(() =>
        hub.onMessage(
          ws,
          JSON.stringify({
            type: 'order.create.ack',
            data: ok
              ? {
                  req_id: id,
                  order_no: reqData.order_no,
                  ok: true,
                  trade_no: 't_' + reqData.order_no,
                  order_key: 'k_' + reqData.order_no,
                  account_key: acc,
                }
              : {
                  req_id: id,
                  order_no: reqData.order_no,
                  ok: false,
                  error_code: 'CREATE_FAILED',
                  error_message: '风控失败',
                },
          }),
        ),
      );
    },
  } as unknown as Parameters<typeof hub.onOpen>[0];

  hub.onOpen(ws);
  hub.onMessage(
    ws,
    JSON.stringify({
      type: 'client.heartbeat',
      data: { device_ready: true, capacity: { free_slots: 3 } },
    }),
  );

  // 第 1 单：busy 权重更高但失败 -> fail_count + 1，自动改派 acct 成功并清零 acct/device 的 fail_count
  const ord1 = await hub.dispatchCreateOrder({
    orderNo: 'P1',
    productName: 'douyin',
    amount: 100,
    ptcode: 'wechat',
    extractSchema: false,
  });
  expect(ord1.account_key).toBe('acct');
  expect(picked).toEqual(['busy', 'acct']);
  expect(db.getAccountByKey('busy')?.fail_count).toBe(1);
  expect(db.getAccountByKey('acct')?.fail_count).toBe(0);
  expect(db.getDeviceByDeviceId('dev')?.fail_count).toBe(0);

  // 第 2 单：即使 busy 权重更高，因为数据库 fail_count=1 > 0，优先分配给 fail_count=0 的 acct
  picked.length = 0;
  const ord2 = await hub.dispatchCreateOrder({
    orderNo: 'P2',
    productName: 'douyin',
    amount: 100,
    ptcode: 'wechat',
    extractSchema: false,
  });
  expect(ord2.account_key).toBe('acct');
  expect(picked).toEqual(['acct']);

  // 1. 仅 2 笔正式订单（<= 30 笔/分钟）时不统计也不下发 pool.prepull
  expect(db.queryPoolPrepullTargets('douyin')).toHaveLength(0);
  expect(hub.pushPoolPrepull()).toBe(0);
  expect(prepullMessages).toHaveLength(0);

  // 2. 补充到每分钟超过 30 笔正式订单后，才统计金额并下发 pool.prepull
  const now = Date.now();
  for (let i = 0; i < 30; i++) {
    db.sqlite
      .query(
        `INSERT INTO orders (order_key, order_no, product_name, device_id, user_id, account_key, amount, ptcode, expires_at, created_at)
         VALUES (?, ?, 'douyin', 'dev', 1, 'acct', 100, 'wechat', ?, ?)`,
      )
      .run('k_rate_' + i, 'P_rate_' + i, now + 60_000, now);
  }
  const targets = db.queryPoolPrepullTargets('douyin');
  expect(targets).toHaveLength(1);
  expect(targets[0]?.amount).toBe(100);
  expect(targets[0]?.ptcode).toBe('wechat');
  expect(targets[0]?.order_count).toBe(32);
  expect(hub.pushPoolPrepull()).toBe(1);
  expect(prepullMessages).toHaveLength(1);
  expect(prepullMessages[0]?.allocated).toBe(true);
  const firstTargets = prepullMessages[0]?.targets as Array<Record<string, unknown>>;
  expect(firstTargets[0]?.amount).toBe(100);
  expect(firstTargets[0]?.add_count).toBe(3);

  // 3. 多台设备同时在线时，服务端按全网缺口分配且总预拉数严格不超过 30 笔
  prepullMessages.length = 0;
  const user2 = db.createUser({ username: 'u2_prepull', password: 'secret', productName: 'douyin', balance: 1000 });
  db.upsertDevice({ deviceId: 'dev2', userId: user2.id, productName: 'douyin', name: 'dev2' });
  const ws2 = {
    data: { deviceId: 'dev2', userId: user2.id, productName: 'douyin', username: 'u2_prepull' },
    send(raw: string) {
      const { type, data: reqData } = JSON.parse(raw);
      if (type === 'pool.prepull') prepullMessages.push(reqData);
    },
  } as unknown as Parameters<typeof hub.onOpen>[0];
  hub.onOpen(ws2);
  hub.onMessage(
    ws2,
    JSON.stringify({
      type: 'client.heartbeat',
      data: { device_ready: true, capacity: { free_slots: 20 } },
    }),
  );
  // 注入多规格高单量，使总缺口 > 30 笔
  for (const amt of [200, 300, 500, 1000]) {
    for (let i = 0; i < 30; i++) {
      db.sqlite
        .query(
          `INSERT INTO orders (order_key, order_no, product_name, device_id, user_id, account_key, amount, ptcode, expires_at, created_at)
           VALUES (?, ?, 'douyin', 'dev', 1, 'acct', ?, 'alipay', ?, ?)`,
        )
        .run(`k_${amt}_${i}`, `P_${amt}_${i}`, amt, now + 60_000, now);
    }
  }
  expect(hub.pushPoolPrepull()).toBe(2);
  const totalAllocated = prepullMessages.reduce(
    (sum, msg) =>
      sum +
      (msg.targets as Array<{ add_count: number }>).reduce((s, item) => s + item.add_count, 0),
    0,
  );
  expect(totalAllocated).toBeLessThanOrEqual(30);
  expect(totalAllocated).toBe(23); // dev(free_slots=3) + dev2(free_slots=20)

  // 服务端未开启 POOL_PREPULL_ENABLED 时，即使订单 > 30 笔/分钟也不下发
  hubOff.onOpen(ws);
  expect(hubOff.pushPoolPrepull()).toBe(0);

  // 恢复 busy 后若手动清零 fail_count 或成功建单，fail_count 保持为 0
  failBusy = false;
  db.clearDispatchFailure('dev', 'busy');
  expect(db.getAccountByKey('busy')?.fail_count).toBe(0);
});

test('派单优先匹配精准码池，其次按降权/权重/可用账号数排序，且超时迟到回执自动转入码池', async () => {
  const { WsHub } = await import('../src/ws-hub');
  const hub = new WsHub(db, 'test');

  // dev_high: 更高权重(500)，但无码池
  const user2 = db.createUser({ username: 'u_high', password: 'secret', productName: 'douyin', balance: 1000 });
  db.upsertDevice({ deviceId: 'dev_high', userId: user2.id, productName: 'douyin', name: 'dev_high' });
  db.upsertAccount({
    deviceId: 'dev_high',
    userId: user2.id,
    productName: 'douyin',
    accountKey: 'acct_high',
    externalId: 'h1',
    nickname: 'high',
    weight: 500,
    acceptStatus: 'ready',
  });

  // dev: 权重较低(100)且曾失败过，但拥有精准匹配的 100 分微信码池单
  db.recordDispatchFailure('dev', 'acct', { deviceFailure: true });
  db.upsertClientOrder({
    ...owner,
    orderKey: 'pool_exact_100',
    orderNo: '',
    tradeNo: 'T_POOL_100',
    amount: 100,
    ptcode: 'wechat',
    payUrl: 'cashdesk://pool/100',
    status: 'pending',
    expiresAt: Date.now() + 300_000,
  });

  const pickedDevices: string[] = [];
  const syncedToDev: Array<Record<string, unknown>> = [];
  const makeWs = (data: { deviceId: string; userId: number; productName: string; username: string }) => {
    const ws = {
      data,
      send(raw: string) {
        const { type, id, data: d } = JSON.parse(raw);
        if (type === 'order.sync' && data.deviceId === 'dev') {
          syncedToDev.push(d);
          return;
        }
        if (type !== 'order.create.req') return;
        pickedDevices.push(data.deviceId);
        queueMicrotask(() =>
          hub.onMessage(
            ws,
            JSON.stringify({
              type: 'order.create.ack',
              data: {
                req_id: id,
                order_no: d.order_no,
                ok: true,
                trade_no: d.order_no === 'ORD_POOL' ? 'T_POOL_100' : 'T_' + d.order_no,
                order_key: d.order_no === 'ORD_POOL' ? 'pool_exact_100' : 'k_' + d.order_no,
                account_key: d.account_key,
              },
            }),
          ),
        );
      },
    } as unknown as Parameters<typeof hub.onOpen>[0];
    return ws;
  };

  const wsDev = makeWs({ ...owner, username: 'admin' });
  const wsHigh = makeWs({ deviceId: 'dev_high', userId: user2.id, productName: 'douyin', username: 'u_high' });
  hub.onOpen(wsDev);
  hub.onOpen(wsHigh);
  for (const w of [wsDev, wsHigh]) {
    hub.onMessage(w, JSON.stringify({ type: 'client.heartbeat', data: { device_ready: true, capacity: { free_slots: 2 } } }));
  }

  // 1. 100 分微信命中 dev 的码池，优先分配给 dev
  await hub.dispatchCreateOrder({ orderNo: 'ORD_POOL', productName: 'douyin', amount: 100, ptcode: 'wechat', extractSchema: false });
  expect(pickedDevices).toEqual(['dev']);

  // 2. 200 分无码池匹配，dev_high 权重 500 > dev 权重 100，优先分配给 dev_high
  pickedDevices.length = 0;
  await hub.dispatchCreateOrder({ orderNo: 'ORD_HIGH', productName: 'douyin', amount: 200, ptcode: 'wechat', extractSchema: false });
  expect(pickedDevices).toEqual(['dev_high']);

  // 3. 超时后迟到的 order.create.ack（pending 已移除）自动转为可用码池单并同步给客户端
  hub.onMessage(
    wsDev,
    JSON.stringify({
      type: 'order.create.ack',
      data: {
        req_id: 'req_already_timed_out',
        order_no: 'ORD_TIMEOUT_ORIG',
        order_key: 'late_order_key_1',
        ok: true,
        trade_no: 'T_LATE_999',
        account_key: 'acct',
        amount: 300,
        ptcode: 'alipay',
        pay_url: 'cashdesk://late/300',
        expires_at: Date.now() + 300_000,
      },
    }),
  );
  const lateOrder = db.getOrderByKey('late_order_key_1');
  expect(lateOrder).not.toBeNull();
  expect(lateOrder?.order_no).toBe('');
  expect(lateOrder?.status).toBe('pending');
  expect(lateOrder?.trade_no).toBe('T_LATE_999');
  expect(syncedToDev.some((o) => o.order_key === 'late_order_key_1' && o.order_no === '')).toBe(true);
});

test('核销账号列表按派单顺序排序：可派单优先，再按设备级与账号级优先级', () => {
  // dev 在线就绪，下挂 4 个账号：acct(权100)、a_high(权300)、a_failed(权500但fail=1)、a_paused(暂停)
  db.upsertDevice({ ...owner, name: 'dev', online: true, ready: true, freeSlots: 3 });
  db.upsertAccount({
    ...owner,
    accountKey: 'acct',
    externalId: 'a1',
    nickname: 'a_low',
    weight: 100,
    acceptStatus: 'ready',
    lastOrderAt: 2000,
  });
  db.upsertAccount({
    ...owner,
    accountKey: 'a_high',
    externalId: 'a2',
    nickname: 'a_high',
    weight: 300,
    acceptStatus: 'ready',
    lastOrderAt: 3000,
  });
  db.upsertAccount({
    ...owner,
    accountKey: 'a_failed',
    externalId: 'a3',
    nickname: 'a_failed',
    weight: 500,
    acceptStatus: 'ready',
  });
  db.recordDispatchFailure('dev', 'a_failed', { deviceFailure: false });
  db.upsertAccount({
    ...owner,
    accountKey: 'a_paused',
    externalId: 'a4',
    nickname: 'a_paused',
    weight: 999,
    acceptStatus: 'paused',
  });

  // dev_top 在线就绪且最高权重 600 > dev 的 500（且 fail=0），排在 dev 之前
  const user2 = db.createUser({ username: 'u_top', password: 'secret', productName: 'douyin', balance: 1000 });
  db.upsertDevice({
    deviceId: 'dev_top',
    userId: user2.id,
    productName: 'douyin',
    name: 'dev_top',
    online: true,
    ready: true,
    freeSlots: 2,
  });
  db.upsertAccount({
    deviceId: 'dev_top',
    userId: user2.id,
    productName: 'douyin',
    accountKey: 'top_never_ordered',
    externalId: 't1',
    nickname: 'top1',
    weight: 600,
    acceptStatus: 'ready',
  });
  db.upsertAccount({
    deviceId: 'dev_top',
    userId: user2.id,
    productName: 'douyin',
    accountKey: 'top_ordered',
    externalId: 't2',
    nickname: 'top2',
    weight: 600,
    acceptStatus: 'ready',
    lastOrderAt: 1000,
  });

  // dev_offline 离线，即使权重 999 也沉底
  db.upsertDevice({
    deviceId: 'dev_offline',
    userId: user2.id,
    productName: 'douyin',
    name: 'dev_offline',
    online: false,
    ready: true,
    freeSlots: 1,
  });
  db.upsertAccount({
    deviceId: 'dev_offline',
    userId: user2.id,
    productName: 'douyin',
    accountKey: 'off_acct',
    externalId: 'o1',
    nickname: 'off',
    weight: 999,
    acceptStatus: 'ready',
  });

  const keys = db.queryAccounts().items.map((a) => a.account_key);
  expect(keys.slice(0, 5)).toEqual([
    'top_never_ordered',
    'top_ordered',
    'a_high',
    'acct',
    'a_failed',
  ]);
  expect(new Set(keys.slice(5))).toEqual(new Set(['a_paused', 'off_acct']));
});

test('北京时间跨日建单和迟付按订单聚合，区分设备、用户和无账号订单', () => {
  const today = shanghaiDayStart();
  const day = 86400000;
  const create = (orderKey: string, createdAt: number, accountKey: string | undefined = 'acct') =>
    db.upsertClientOrder({
      ...owner, orderKey, createdAt, accountKey, amount: 50, ptcode: 'wechat', expiresAt: today + day,
    });
  db.markOrderPaid(create('late', today - 1), 'late', today);
  db.markOrderPaid(create('earlier', today - day - 1), 'earlier', today - 1);
  create('yesterday', today - day);
  create('today', today);
  create('no-account', today, '');
  const other = db.createUser({ username: 'other', password: 'local' });
  db.upsertDevice({ name: 'other', deviceId: 'other', userId: other.id, productName: 'douyin' });
  db.upsertDevice({ ...owner, name: 'dev2', deviceId: 'dev2' });
  db.upsertClientOrder({
    ...owner, deviceId: 'dev2', accountKey: '', orderKey: 'dev2', createdAt: today,
    amount: 75, ptcode: 'wechat', expiresAt: today + day,
  });
  const stats = {
    today_amount: 50, today_order_count: 1, today_paid_count: 1,
    yesterday_amount: 50, yesterday_order_count: 2, yesterday_paid_count: 1,
  };
  expect(db.queryAccounts().items[0]).toMatchObject(stats);
  expect(db.getAccountByKey('acct')).toMatchObject(stats);
  expect(db.queryDevices().items.find(d => d.device_id === 'dev')).toMatchObject({ ...stats, today_order_count: 2 });
  expect(db.queryUsers({ offset: 1, limit: 1 }).items[0]).toMatchObject({ ...stats, today_order_count: 3 });
  expect(db.queryUsers({ limit: 1 }).items[0]).toMatchObject({ today_amount: 0, yesterday_paid_count: 0 });
  expect(db.queryDevices({ userId: other.id }).items[0].today_order_count).toBe(0);
});

test('旧库移除六列，累计支付回填且重启、清理和重复确认不影响历史用量与流水', () => {
  const now = shanghaiDayStart();
  const cutoff = now - 7 * 86400000;
  reserve('past', 600);
  const paid = bind('past', 600);
  db.markOrderPaid(paid, 'tpast', cutoff);
  db.sqlite.run('UPDATE orders SET created_at=?', [cutoff]);
  db.sqlite.run('UPDATE accounts SET total_amount=0,total_limit=700');
  const fields = ['today_amount','today_order_count','today_paid_count','yesterday_amount','yesterday_order_count','yesterday_paid_count'];
  for (const field of fields) db.sqlite.run('ALTER TABLE accounts ADD COLUMN ' + field + ' INTEGER DEFAULT 999');
  migrate(db.sqlite);
  for (const table of ['accounts','devices','users']) {
    const cols = db.sqlite.query<{ name: string }, []>('PRAGMA table_info(' + table + ')').all();
    expect(cols.filter(c => fields.includes(c.name))).toHaveLength(0);
  }
  db.markOrderPaid(paid, 'tpast');
  expect(db.getAccountByKey('acct')?.total_amount).toBe(600);
  expect(db.pruneOrders(now - 1)).toHaveLength(0);
  expect(db.pruneOrders(now)).toHaveLength(1);
  expect(db.pruneOrders(now)).toHaveLength(0);
  migrate(db.sqlite);
  expect(db.funds.list('past', 'charge', 10, 0).total).toBe(1);
  expect(db.funds.hold('past')?.order_id).toBeNull();
  expect(db.getUserById(1)?.balance).toBe(400);
  expect(db.welcomeOrders('dev', 'douyin', ['keypast']).removed).toEqual(['keypast']);
  expect(db.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([]);
  expect(db.getAccountByKey('acct')?.total_amount).toBe(600);
  expect(reserve('over', 101)).toBeNull();
  expect(reserve('within', 100)).toBe('acct');
});

test('启动补清全部满七天订单，包括未结、未完成通知与近期迟付，通知设备并保留累计', () => {
  const now = Date.now();
  const old = now - 8 * 86400000;
  for (const key of ['open', 'done', 'pending', 'failed', 'late']) {
    const order = db.upsertClientOrder({
      ...owner, orderKey: key, createdAt: old, expiresAt: key === 'open' ? now + 60000 : old + 60000,
      amount: 10, ptcode: 'wechat', status: key === 'done' ? 'expired' : 'pending',
      notifyUrl: ['pending', 'failed'].includes(key) ? 'https://example.test' : '',
    });
    if (key === 'open' || key === 'done') continue;
    db.markOrderPaid(order, key, key === 'late' ? now : old);
    if (key === 'failed') db.updateOrderNotifyResultById(order.id, false);
  }
  reserve('held', 100);
  const held = bind('held', 100);
  db.sqlite.run('UPDATE orders SET created_at=? WHERE id=?', [old, held.id]);
  expect(db.funds.available(1)).toBe(900);
  expect(db.getAccountByKey('acct')?.today_amount).toBe(10);
  db.sqlite.run('UPDATE accounts SET active_unpaid_count=2');
  const removed: string[] = [];
  db.startCleanup((device, key) => removed.push(device + '/' + key));
  expect(removed.sort()).toEqual(['dev/done','dev/failed','dev/keyheld','dev/late','dev/open','dev/pending']);
  expect(db.queryOrders().total).toBe(0);
  expect(db.pendingNotifications()).toHaveLength(0);
  expect(db.getAccountByKey('acct')).toMatchObject({ today_amount: 0, total_amount: 30, active_unpaid_count: 0 });
  expect(db.funds.available(1)).toBe(1000);
  expect(db.funds.hold('held')?.order_id).toBeNull();
  expect(() => bind('held', 100)).toThrow();
});

test('本地订单拒绝非正整数和变更金额，不污染日统计及累计限额', () => {
  const input = { ...owner, orderKey: 'bad', ptcode: 'wechat' as const,
    status: 'paid', expiresAt: Date.now() + 60000 };
  for (const amount of [0, -10, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => db.upsertClientOrder({ ...input, amount })).toThrow('正整数');
  }
  expect(db.queryOrders().total).toBe(0);
  db.upsertClientOrder({ ...input, status: 'pending', amount: 100 });
  expect(() => db.upsertClientOrder({ ...input, amount: 200 })).toThrow('金额不匹配');
  expect(db.getAccountByKey('acct')).toMatchObject({ total_amount: 0, today_amount: 0 });
});

test('本地已付订单首次上报写入支付时间，重复上报不重复累计', () => {
  const input = { ...owner, orderKey: 'local', amount: 120, ptcode: 'wechat' as const,
    status: 'paid', expiresAt: Date.now() + 60000 };
  const paid = db.upsertClientOrder(input);
  expect(paid.paid_at).toBeNumber();
  expect(db.upsertClientOrder(input).paid_at).toBe(paid.paid_at);
  expect(db.getAccountByKey('acct')).toMatchObject({ today_amount: 120, total_amount: 120, today_paid_count: 1 });
});

test('超过一个批次时继续清理，保留未满七天的订单', async () => {
  const now = Date.now();
  db.sqlite.run(`WITH RECURSIVE nums(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM nums WHERE i<501)
    INSERT INTO orders(order_key,user_id,device_id,product_name,amount,ptcode,expires_at,created_at)
    SELECT 'expired-'||i,1,'dev','douyin',1,'wechat',1,1 FROM nums`);
  db.upsertClientOrder({ ...owner, orderKey: 'recent', amount: 1, ptcode: 'wechat',
    createdAt: now - 6 * 86400000, expiresAt: now + 1000 });
  const removed = new Set<string>();
  db.startCleanup((_, key) => removed.add(key));
  for (let i = 0; i < 50 && removed.size < 501; i++) await Bun.sleep(10);
  expect(removed.size).toBe(501);
  expect(db.listOrders().map(order => order.order_key)).toEqual(['recent']);
});

test('按流水创建时间清理满三十天的占用、扣款与调账，保留余额和累计用量', () => {
  const now = Date.now();
  const cutoff = now - 30 * 86400000;
  reserve('old', 600);
  db.markOrderPaid(bind('old', 600), 'told');
  db.sqlite.run('UPDATE orders SET created_at=?', [cutoff]);
  db.pruneOrders(now);
  db.sqlite.run('UPDATE user_ledgers SET created_at=?', [cutoff]);
  db.funds.adjust(1, 450);
  db.sqlite.run('UPDATE user_ledgers SET created_at=? WHERE balance_after=450', [cutoff + 1]);
  expect(db.pruneLedgers(now - 1)).toBe(0);
  expect(db.pruneLedgers(now)).toBe(3);
  expect(db.pruneLedgers(now)).toBe(0);
  expect(db.funds.list('', '', 10, 0).total).toBe(1);
  expect(db.funds.hold('old')).toBeNull();
  migrate(db.sqlite);
  expect(db.funds.available(1)).toBe(450);
  expect(db.getAccountByKey('acct')?.total_amount).toBe(600);
});

test('没有订单也能在启动时分批清理过期流水', async () => {
  db.sqlite.run(`WITH RECURSIVE nums(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM nums WHERE n<501)
    INSERT INTO user_ledgers(user_id,kind,amount,balance_after,created_at)
    SELECT 1,'adjust',1,n,1 FROM nums`);
  const count = () => db.funds.list('', '', 1, 0).total;
  db.startCleanup(() => {});
  for (let i = 0; i < 50 && count() > 1; i++) await Bun.sleep(10);
  expect(count()).toBe(1);
});

test('跨日后先同步当天快照再派单，同日不重复同步', async () => {
  const { WsHub } = await import('../src/ws-hub');
  const hub = new WsHub(db, 'test');
  const sent: string[] = [];
  const ws = {
    data: { ...owner, username: 'admin', statsDay: shanghaiDayStart() - 86400000 },
    send(raw: string) {
      const { type, data } = JSON.parse(raw);
      sent.push(type);
      if (type === 'stats.sync') {
        expect(data.accounts[0]).toMatchObject({ account_key: 'acct', today_amount: 0 });
      }
    },
  } as unknown as Parameters<typeof hub.onOpen>[0];
  hub.onOpen(ws);
  hub.sendRaw(ws, 'order.create.req', {});
  hub.sendRaw(ws, 'order.create.req', {});
  expect(sent).toEqual(['stats.sync', 'order.create.req', 'order.create.req']);
  ws.data.statsDay = shanghaiDayStart() - 86400000;
  hub.sendRaw(ws, 'pool.prepull', {});
  expect(sent.slice(-2)).toEqual(['stats.sync', 'pool.prepull']);
  db.upsertDevice({ ...owner, name: 'test', ready: true, online: true, freeSlots: 0 });
  ws.data.statsDay = shanghaiDayStart() - 86400000;
  sent.length = 0;
  expect(hub.pushPoolPrepull('dev', 30, true)).toBe(0);
  expect(hub.pushPoolPrepull('dev', 30, true)).toBe(0);
  expect(sent).toEqual(['stats.sync']);
});
