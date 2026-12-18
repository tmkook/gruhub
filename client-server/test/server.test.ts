import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { decryptUserToken, encryptUserToken, hashPassword, sha256Hex, signOrder } from '../src/crypto';
import { resolveProduct } from '../src/config';
import type { ClientServerDb } from '../src/db';
import { startServer } from '../src/index';

describe('client-server end-to-end', () => {
  const apiKey = 'test-key-123';
  let baseUrl = '';
  let wsBaseUrl = '';
  let dbRef: ClientServerDb | null = null;
  let cleanup: (() => void) | null = null;

  beforeAll(() => {
    const instance = startServer({
      port: 0,
      dbPath: ':memory:',
      apiKey,
    });
    dbRef = instance.db;
    baseUrl = `http://127.0.0.1:${instance.server.port}`;
    wsBaseUrl = `ws://127.0.0.1:${instance.server.port}`;
    cleanup = () => {
      instance.server.stop(true);
      instance.db.close();
    };
  });

  afterAll(() => {
    cleanup?.();
  });

  test('accepts only canonical channels before dispatch, defaulting omitted ptcode', async () => {
    for (const [ptcode, status] of [
      ['wx', 400],
      ['qrcode', 400],
      ['', 400],
      [null, 400],
      ['bank', 502],
      ['wechat', 502],
      ['cashier', 502],
      ['alipay', 502],
      [undefined, 502],
    ] as const) {
      const response = await fetch(`${baseUrl}/api/order`, {
        method: 'POST',
        headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ order_no: 'channel-test', amount: 100, ptcode }),
      });
      // Valid requests reach dispatch, where this isolated server has no devices.
      expect(response.status).toBe(status);
    }
  });

  test('reversible token encrypt/decrypt invalidates when password_hash changes', () => {
    const hash1 = hashPassword('pass1');
    const hash2 = hashPassword('pass2');
    const token = encryptUserToken({ id: 7, username: 'alice' }, hash1);

    expect(decryptUserToken(token, () => hash1)).toEqual({
      id: 7,
      username: 'alice',
    });
    expect(decryptUserToken(token, () => hash2)).toBeNull();
  });

  test('rejects login when user product_name has no configured script', async () => {
    dbRef!.createUser({
      username: 'badprod_user',
      password: 'secret',
      productName: 'nonexistent_product',
    });
    const resp = await fetch(`${baseUrl}/api/client/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'badprod_user',
        password: 'secret',
      }),
    });
    expect(resp.status).toBe(400);
    const json = (await resp.json()) as { code: number; message: string };
    expect(json.code).toBe(400);
    expect(json.message).toContain('关联产品不存在');
  });

  test('login auto-matches product_name -> ws sync accounts & orders -> order & paid notify', async () => {
    // 1. Scripts are never served anonymously
    const staticResp = await fetch(`${baseUrl}/script/douyin.js`);
    expect(staticResp.status).toBe(404);

    // 2. Client login auto-matches users.product_name = 'douyin'
    const loginResp = await fetch(`${baseUrl}/api/client/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: '123456',
        device_id: 'DEV_TEST_01',
        device_name: 'Test Mac',
        device_model: 'Apple Mac',
      }),
    });
    expect(loginResp.status).toBe(200);
    const loginData = (await loginResp.json()) as {
      code: number;
      data: {
        token: string;
        product_name: string;
        scripts: string;
        script_sha256: string;
      };
    };
    expect(loginData.code).toBe(0);
    expect(loginData.data.product_name).toBe('douyin');
    expect(loginResp.headers.get('cache-control')).toBe('no-store');
    expect(loginData.data).not.toHaveProperty('script_url');
    const source = await Bun.file(new URL('../scripts/douyin.js', import.meta.url)).text();
    expect(loginData.data.scripts).toBe(source);
    expect(loginData.data.script_sha256).toBe(sha256Hex(source));
    for (const key of ['login_url', 'home_url', 'pay_url']) {
      expect(loginData.data).not.toHaveProperty(key);
    }
    const token = loginData.data.token;

    // 3. Connect WebSocket
    const ws = new WebSocket(
      `${wsBaseUrl}/ws/client?token=${encodeURIComponent(token)}&device_id=DEV_TEST_01`,
    );

    const waitMsg = (type: string) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const onMsg = (ev: MessageEvent) => {
          const msg = JSON.parse(String(ev.data)) as {
            type: string;
            data: Record<string, unknown>;
          };
          if (msg.type === type) {
            ws.removeEventListener('message', onMsg);
            resolve(msg.data);
          }
        };
        ws.addEventListener('message', onMsg);
      });

    await new Promise<void>((resolve) => {
      ws.addEventListener('open', () => resolve(), { once: true });
    });

    const welcomePromise = waitMsg('server.welcome');
    ws.send(
      JSON.stringify({
        id: 'hello_1',
        type: 'client.hello',
        ts: Date.now(),
        data: {
          device_name: 'Test Mac',
          device_model: 'Apple Mac',
          app_version: '1.0.0',
          device_ready: true,
          capacity: {
            account_count: 1,
            ready_account_count: 1,
            free_slots: 2,
            pool_available_count: 1,
          },
        },
      }),
    );

    const welcome = await welcomePromise;
    expect(welcome.username).toBe('admin');
    expect(welcome.product_name).toBe('douyin');
    expect(Array.isArray(welcome.accounts)).toBe(true);
    expect(Array.isArray(welcome.orders)).toBe(true);
    // 未上报脚本摘要视为过期，随欢迎消息下发最新脚本
    const product = resolveProduct('douyin')!;
    expect(welcome.scripts).toBe(product.scripts);
    expect(welcome.script_sha256).toBe(product.script_sha256);

    // 4. Heartbeat updates device capacity and readiness (no ping_ms)
    const pongPromise = waitMsg('server.pong');
    ws.send(
      JSON.stringify({
        id: 'hb_1',
        type: 'client.heartbeat',
        ts: Date.now(),
        data: {
          device_ready: true,
          capacity: { account_count: 1, ready_account_count: 1, free_slots: 2, pool_available_count: 1 },
        },
      }),
    );
    await pongPromise;

    const devResp = await fetch(`${baseUrl}/api/device`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    const devJson = (await devResp.json()) as {
      data: Array<{ device_id: string; product_name: string; online: number; ready: number }>;
    };
    const dev = devJson.data.find((d) => d.device_id === 'DEV_TEST_01');
    expect(dev?.product_name).toBe('douyin');
    expect(dev?.online).toBe(1);
    expect(dev?.ready).toBe(1);
    expect(dev).not.toHaveProperty('ping_ms');

    // 5. Account sync: client -> server (account.upsert) -> HTTP PUT -> server -> client (account.sync)
    ws.send(
      JSON.stringify({
        id: 'acc_1',
        type: 'account.upsert',
        ts: Date.now(),
        data: {
          account_key: 'acc_dy_001',
          external_id: 'uid_999',
          nickname: '测试抖音号',
          today_amount: 8888,
          yesterday_order_count: 30,
          total_amount: 9999,
          weight: 100,
          accept_status: 'ready',
          account_status: 'normal',
        },
      }),
    );
    // Give event loop a tick to persist
    await new Promise((r) => setTimeout(r, 40));

    const accListResp = await fetch(`${baseUrl}/api/account?device_id=DEV_TEST_01`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    const accListJson = (await accListResp.json()) as {
      data: Array<{ account_key: string; weight: number }>;
    };
    expect(accListJson.data.length).toBe(1);
    expect(accListJson.data[0].account_key).toBe('acc_dy_001');

    const syncPromise = waitMsg('account.sync');
    const putAccResp = await fetch(`${baseUrl}/api/account/acc_dy_001`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ weight: 250 }),
    });
    expect(putAccResp.status).toBe(200);
    const synced = await syncPromise;
    expect(synced.weight).toBe(250);
    expect(synced).toMatchObject({ today_amount: 0, yesterday_order_count: 0, total_amount: 0 });

    const uid = dbRef!.getUserByUsername('admin')!.id;
    expect(dbRef!.funds.adjust(uid, 1000)).toBeTrue();
    const remove = waitMsg('order.remove');
    ws.send(JSON.stringify({
      type: 'order.upsert',
      data: {
        order_key: 'stale', account_key: 'acc_dy_001', amount: 100, ptcode: 'wechat',
        created_at: Date.now() - 8 * 86400000, status: 'paid',
      },
    }));
    expect((await remove).order_key).toBe('stale');
    expect(dbRef!.getOrderByKey('stale')).toBeNull();

    // 6. Client pre-creates a pool order (order_no = ''), then upstream POST /api/order claims it in-place
    ws.send(
      JSON.stringify({
        id: 'pool_1',
        type: 'order.upsert',
        ts: Date.now(),
        data: {
          order_key: 'pool_ord_001',
          order_no: '',
          trade_no: 'DY_TRADE_999',
          product_name: 'douyin',
          account_key: 'acc_dy_001',
          account_nickname: '测试抖音号',
          account_uid: 'uid_999',
          amount: 500,
          ptcode: 'wechat',
          is_test: true,
          pay_url: 'https://wx.tenpay.com/pay/999',
          schema_url: 'weixin://wap/pay?prepayid=999',
          status: 'pending',
          expires_at: Date.now() + 300_000,
        },
      }),
    );
    await new Promise((r) => setTimeout(r, 30));

    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data)) as {
        type: string;
        data: Record<string, unknown>;
      };
      if (msg.type === 'order.create.req') {
        if (msg.data.ptcode === 'bank') {
          ws.send(JSON.stringify({
            type: 'order.create.ack',
            data: { req_id: msg.data.req_id, order_no: msg.data.order_no, ok: false, error_code: 'UNSUPPORTED_PTCODE' },
          }));
          return;
        }
        // Simulate client claiming the pool order (sending both order.upsert and order.create.ack)
        ws.send(
          JSON.stringify({
            id: 'pool_claim_1',
            type: 'order.upsert',
            ts: Date.now(),
            data: {
              order_key: 'pool_ord_001',
              order_no: msg.data.order_no,
              trade_no: 'DY_TRADE_999',
              amount: msg.data.amount,
              ptcode: msg.data.ptcode,
              status: 'pending',
              expires_at: Date.now() + 300_000,
            },
          }),
        );
        ws.send(
          JSON.stringify({
            id: 'ack_1',
            type: 'order.create.ack',
            ts: Date.now(),
            data: {
              req_id: msg.data.req_id,
              order_key: 'pool_ord_001',
              order_no: msg.data.order_no,
              ok: true,
              from_pool: true,
              ptcode: msg.data.ptcode,
              amount: msg.data.amount,
              trade_no: 'DY_TRADE_999',
              pay_url: 'https://wx.tenpay.com/pay/999',
              schema_url: 'weixin://wap/pay?prepayid=999',
              account_key: 'acc_dy_001',
              account_nickname: '测试抖音号',
              account_uid: 'uid_999',
            },
          }),
        );
      }
    });

    const rejected = await fetch(`${baseUrl}/api/order`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ order_no: 'UNSUPPORTED_001', amount: 500, ptcode: 'bank' }),
    });
    expect(rejected.status).toBe(400);
    expect(dbRef!.funds.available(uid)).toBe(1000);
    expect((await rejected.json()).message).toContain('暂不支持');
    const createResp = await fetch(`${baseUrl}/api/order`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        order_no: 'ORD_E2E_001',
        product_name: 'douyin',
        amount: 500,
        ptcode: 'wechat',
        extract_schema: true,
      }),
    });
    expect(createResp.status).toBe(200);
    const created = (await createResp.json()) as {
      code: number;
      data: {
        id: number;
        product_name: string;
        order_no: string;
        trade_no: string;
        account_key: string;
      };
    };
    expect(created.data.id).toBeGreaterThan(0);
    expect(created.data.product_name).toBe('douyin');
    expect(created.data.trade_no).toBe('DY_TRADE_999');
    expect(created.data.account_key).toBe('acc_dy_001');

    expect(dbRef!.funds.available(uid)).toBe(500);
    expect(dbRef!.funds.adjust(uid, 499)).toBeFalse();
    // 7. Paid notify with sign
    const paidAckPromise = waitMsg('order.paid.ack');
    ws.send(
      JSON.stringify({
        id: 'paid_1',
        type: 'order.paid.notify',
        ts: Date.now(),
        data: {
          order_no: 'ORD_E2E_001',
          trade_no: 'DY_TRADE_999',
          amount: 500,
          ptcode: 'wechat',
          paid_at: Date.now(),
          notify_count: 1,
          sign: signOrder('ORD_E2E_001', 'DY_TRADE_999', token),
        },
      }),
    );

    const paidAck = await paidAckPromise;
    expect(paidAck.ok).toBe(true);
    expect(dbRef!.getUserById(uid)!.balance).toBe(500);
    expect(dbRef!.funds.available(uid)).toBe(500);
    dbRef!.markOrderPaid(dbRef!.getOrderByNo('ORD_E2E_001')!, 'DY_TRADE_999');
    expect(dbRef!.getUserById(uid)!.balance).toBe(500);
    expect(dbRef!.funds.list('ORD_E2E_001', 'charge', 10, 0).total).toBe(1);

    for (const endpoint of ['user?keyword=admin', 'device?user_id=' + uid, 'account?device_id=DEV_TEST_01']) {
      const list = await fetch(baseUrl + '/api/' + endpoint, {
        headers: { authorization: 'Bearer ' + apiKey },
      });
      const { data } = await list.json() as { data: Record<string, unknown>[] };
      expect(data[0]).toMatchObject({
        today_amount: 500, today_paid_count: 1, today_order_count: 1,
        yesterday_amount: 0, yesterday_paid_count: 0, yesterday_order_count: 0,
      });
      expect(data[0]).not.toHaveProperty('password_hash');
    }

    // 8. Singular /api/order/:orderNo returns DB status directly
    const qResp = await fetch(`${baseUrl}/api/order/ORD_E2E_001`, {
      headers: { authorization: `Bearer ${apiKey}` },
    });
    const qJson = (await qResp.json()) as {
      data: { status: string; trade_no: string };
    };
    expect(qJson.data.status).toBe('paid');

    ws.close();

    // 9. Reconnect hydrates accounts & orders in server.welcome
    const ws2 = new WebSocket(
      `${wsBaseUrl}/ws/client?token=${encodeURIComponent(token)}&device_id=DEV_TEST_01`,
    );
    const welcome2Promise = new Promise<Record<string, unknown>>((resolve) => {
      ws2.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data)) as {
          type: string;
          data: Record<string, unknown>;
        };
        if (msg.type === 'server.welcome') resolve(msg.data);
      });
    });
    await new Promise<void>((resolve) => {
      ws2.addEventListener('open', () => resolve(), { once: true });
    });
    ws2.send(
      JSON.stringify({
        id: 'hello_2',
        type: 'client.hello',
        ts: Date.now(),
        data: {
          device_name: 'Test Mac',
          device_ready: true,
          script_sha256: resolveProduct('douyin')!.script_sha256,
        },
      }),
    );
    const welcome2 = await welcome2Promise;
    expect(welcome2.device_stats).toMatchObject({ today_amount: 500, today_paid_count: 1 });
    expect((welcome2.accounts as unknown[]).length).toBe(1);
    expect((welcome2.orders as unknown[]).length).toBe(1);
    // 脚本摘要一致时不重复下发源码
    expect(welcome2.scripts).toBeUndefined();
    ws2.close();
  });

  test('debug page does not disclose credentials; paused devices cannot receive orders', async () => {
    const debug = await (await fetch(`${baseUrl}/debug`)).text();
    expect(debug).not.toContain(apiKey);
    expect(debug).toContain('<option value="wechat" selected>');
    expect(debug).toContain('<option value="bank">');
    expect(debug).toContain('<option value="ecny">');
    const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };
    const login = await fetch(`${baseUrl}/api/client/login`, {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: '123456', device_id: 'PAUSED' }),
    });
    const { data } = (await login.json()) as { data: { token: string } };
    const ws = new WebSocket(`${wsBaseUrl}/ws/client?token=${data.token}&device_id=PAUSED`);
    await new Promise<void>((resolve) => ws.addEventListener('open', () => resolve()));
    try {
      const deviceUrl = `${baseUrl}/api/device/PAUSED`;
      const update = await fetch(deviceUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ ready: false }),
      });
      expect(update.status).toBe(200);
      for (const device_id of ['PAUSED', undefined]) {
        const response = await fetch(`${baseUrl}/api/order`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ order_no: 'SKIP_PAUSED', amount: 100, device_id, timeout_ms: 1000 }),
        });
        expect(response.status).toBe(502);
        expect(await response.text()).not.toContain('超时');
      }
      const db = dbRef!;
      const userId = db.getDeviceByDeviceId('PAUSED')!.user_id;
      const owner = { userId, deviceId: 'PAUSED', productName: 'douyin', accountKey: 'paused_account' };
      db.upsertAccount({ ...owner, nickname: 'Demo', externalId: '42' });
      db.upsertClientOrder({
        ...owner,
        orderKey: 'paused_order',
        amount: 100,
        ptcode: 'wechat',
        expiresAt: Date.now() + 10000,
      });
      const closed = new Promise<void>((resolve) => ws.addEventListener('close', () => resolve()));
      ws.close();
      await closed;
      expect((await fetch(deviceUrl, { method: 'DELETE', headers })).status).toBe(200);
      expect(db.getAccountByKey(owner.accountKey)).toBeNull();
      expect(db.getOrderByKey('paused_order')).toBeNull();
      expect(db.sqlite.query('PRAGMA foreign_key_check').all()).toEqual([]);
    } finally {
      ws.close();
    }
  });

  test('user dispatch switch removes its devices from platform dispatch', async () => {
    const headers = { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' };
    const login = await fetch(`${baseUrl}/api/client/login`, {
      method: 'POST',
      body: JSON.stringify({ username: 'admin', password: '123456', device_id: 'DISPATCH_OFF' }),
    });
    const { data } = (await login.json()) as { data: { token: string } };
    const ws = new WebSocket(`${wsBaseUrl}/ws/client?token=${data.token}&device_id=DISPATCH_OFF`);
    await new Promise<void>((resolve) => ws.addEventListener('open', () => resolve()));
    const db = dbRef!;
    const userId = db.getDeviceByDeviceId('DISPATCH_OFF')!.user_id;
    const userUrl = `${baseUrl}/api/user/${userId}`;
    const deviceUrl = `${baseUrl}/api/device/DISPATCH_OFF`;
    try {
      expect((await fetch(deviceUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ ready: true }),
      })).status).toBe(200);
      ws.send(
        JSON.stringify({
          type: 'account.upsert',
          data: {
            account_key: 'dispatch_off_account',
            external_id: '7',
            nickname: 'Demo',
            accept_status: 'ready',
            account_status: 'normal',
            platform: 'Linux armv8l',
            max_touch_points: 5,
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 40));
      expect(db.getAccountByKey('dispatch_off_account')!.platform).toBe('Linux armv8l');
      expect(db.getAccountByKey('dispatch_off_account')!.max_touch_points).toBe(5);
      db.funds.adjust(userId, 1000);

      const offResp = await fetch(userUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ dispatch_enabled: false }),
      });
      expect(offResp.status).toBe(200);
      expect(((await offResp.json()) as { data: { dispatch_enabled: boolean } }).data.dispatch_enabled).toBe(
        false,
      );

      const targeted = await fetch(`${baseUrl}/api/order`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ order_no: 'DISPATCH_OFF_1', amount: 100, device_id: 'DISPATCH_OFF' }),
      });
      expect(targeted.status).toBe(502);
      expect(await targeted.text()).toContain('关闭派单');

      const pooled = await fetch(`${baseUrl}/api/order`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ order_no: 'DISPATCH_OFF_2', amount: 100 }),
      });
      expect(pooled.status).toBe(502);
      expect(await pooled.text()).toContain('当前无产品');

      const onResp = await fetch(userUrl, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ dispatch_enabled: true }),
      });
      expect(((await onResp.json()) as { data: { dispatch_enabled: boolean } }).data.dispatch_enabled).toBe(
        true,
      );
    } finally {
      ws.close();
      await new Promise((r) => setTimeout(r, 40));
      await fetch(deviceUrl, { method: 'DELETE', headers });
    }
  });

  test('management CRUD, immutable product_name, client change password, server reset 123456, and ON DELETE CASCADE', async () => {
    const authHeaders = {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    };

    // 1. Create user
    const createUserResp = await fetch(`${baseUrl}/api/user`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        username: 'cascade_user',
        password: 'init_password',
        product_name: 'douyin',
        balance: 1000,
      }),
    });
    expect(createUserResp.status).toBe(200);
    const createdUser = ((await createUserResp.json()) as { data: { id: number; product_name: string } })
      .data;
    expect(createdUser.product_name).toBe('douyin');

    // 2. PUT /api/user/:id MUST reject changing product_name
    const changeProdResp = await fetch(`${baseUrl}/api/user/${createdUser.id}`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ product_name: 'other_prod' }),
    });
    expect(changeProdResp.status).toBe(400);

    // 3. Client logs in and changes own password via POST /api/client/password
    const login1 = await fetch(`${baseUrl}/api/client/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cascade_user',
        password: 'init_password',
        device_id: 'DEV_CASCADE_1',
        device_name: 'Cascade Mac',
      }),
    });
    const token1 = ((await login1.json()) as { data: { token: string } }).data.token;

    const pwChangeResp = await fetch(`${baseUrl}/api/client/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token1}`,
      },
      body: JSON.stringify({
        old_password: 'init_password',
        new_password: 'new_secure_pw',
        device_id: 'DEV_CASCADE_1',
      }),
    });
    expect(pwChangeResp.status).toBe(200);
    const token2 = ((await pwChangeResp.json()) as { data: { token: string } }).data.token;
    expect(token2).not.toBe(token1);

    // Old token is now invalid
    const oldTokenTry = await fetch(`${baseUrl}/api/client/password`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token1}`,
      },
      body: JSON.stringify({
        old_password: 'new_secure_pw',
        new_password: 'another_pw',
      }),
    });
    expect(oldTokenTry.status).toBe(401);

    // 4. Server admin reset-password resets to 123456
    const resetResp = await fetch(`${baseUrl}/api/user/${createdUser.id}/reset-password`, {
      method: 'POST',
      headers: authHeaders,
    });
    expect(resetResp.status).toBe(200);

    const loginAfterReset = await fetch(`${baseUrl}/api/client/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'cascade_user',
        password: '123456',
        device_id: 'DEV_CASCADE_1',
        device_name: 'Cascade Mac',
      }),
    });
    expect(loginAfterReset.status).toBe(200);

    // 5. Seed device + 2 accounts + 2 orders to verify ON DELETE CASCADE at every level
    dbRef!.upsertDevice({
      deviceId: 'DEV_CASCADE_2',
      userId: createdUser.id,
      productName: 'douyin',
      name: 'Cascade Mac 2',
    });
    dbRef!.upsertAccount({
      accountKey: 'acc_cas_1',
      deviceId: 'DEV_CASCADE_1',
      userId: createdUser.id,
      productName: 'douyin',
      externalId: 'u1',
      nickname: 'Acc 1',
      acceptStatus: 'ready',
    });
    dbRef!.upsertAccount({
      accountKey: 'acc_cas_2',
      deviceId: 'DEV_CASCADE_2',
      userId: createdUser.id,
      productName: 'douyin',
      externalId: 'u2',
      nickname: 'Acc 2',
      acceptStatus: 'ready',
    });
    expect(
      dbRef!.funds.reserve(createdUser.id, 'DEV_CASCADE_1', {
        orderNo: 'ORD_CAS_1',
        amount: 100,
        ptcode: 'wechat',
      }),
    ).toBe('acc_cas_1');
    dbRef!.upsertClientOrder({
      orderKey: 'ord_cas_1',
      orderNo: 'ORD_CAS_1',
      productName: 'douyin',
      deviceId: 'DEV_CASCADE_1',
      userId: createdUser.id,
      accountKey: 'acc_cas_1',
      amount: 100,
      ptcode: 'wechat',
      expiresAt: Date.now() + 60_000,
    });
    expect(
      dbRef!.funds.reserve(createdUser.id, 'DEV_CASCADE_2', {
        orderNo: 'ORD_CAS_2',
        amount: 200,
        ptcode: 'alipay',
      }),
    ).toBe('acc_cas_2');
    dbRef!.upsertClientOrder({
      orderKey: 'ord_cas_2',
      orderNo: 'ORD_CAS_2',
      productName: 'douyin',
      deviceId: 'DEV_CASCADE_2',
      userId: createdUser.id,
      accountKey: 'acc_cas_2',
      amount: 200,
      ptcode: 'alipay',
      expiresAt: Date.now() + 60_000,
    });

    // 5a. Deleting account acc_cas_1 cascades to ord_cas_1
    const delAccResp = await fetch(`${baseUrl}/api/account/acc_cas_1`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delAccResp.status).toBe(200);
    expect(dbRef!.getAccountByKey('acc_cas_1')).toBeNull();
    expect(dbRef!.getOrderByKey('ord_cas_1')).toBeNull();

    // 5b. Deleting user createdUser.id cascades to DEV_CASCADE_1, DEV_CASCADE_2, acc_cas_2, and ord_cas_2
    const delUserResp = await fetch(`${baseUrl}/api/user/${createdUser.id}`, {
      method: 'DELETE',
      headers: authHeaders,
    });
    expect(delUserResp.status).toBe(200);
    expect(dbRef!.getDeviceByDeviceId('DEV_CASCADE_1')).toBeNull();
    expect(dbRef!.getDeviceByDeviceId('DEV_CASCADE_2')).toBeNull();
    expect(dbRef!.getAccountByKey('acc_cas_2')).toBeNull();
    expect(dbRef!.getOrderByKey('ord_cas_2')).toBeNull();
    expect(dbRef!.funds.list('cascade_user', '', 20, 0).total).toBe(0);
  });
});
