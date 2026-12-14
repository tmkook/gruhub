import { expect, test } from 'bun:test';
import { startServer } from '../src/index';

test('回调任务鉴权、并发去重、自动次数上限和人工重推', async () => {
  let calls = 0;
  const endpoint = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch() {
      calls++;
      await Bun.sleep(15);
      return new Response('', { status: calls <= 5 ? 503 : 200 });
    },
  });
  const apiKey = crypto.randomUUID(),
    gatewayKey = crypto.randomUUID();
  const { db, server } = startServer({ dbPath: ':memory:', port: 0, apiKey, gatewayKey });
  try {
    const owner = { deviceId: 'd', userId: 1, accountKey: 'a', productName: 'douyin' };
    db.upsertDevice({ ...owner, name: 'd' });
    db.upsertAccount({ ...owner, acceptStatus: 'ready', externalId: 'x', nickname: 'demo' });
    db.funds.adjust(1, 100);
    const input = {
      ...owner,
      orderNo: 'R1',
      ptcode: 'wechat' as const,
      amount: 10,
      notifyUrl: 'http://127.0.0.1:' + endpoint.port,
    };
    db.funds.reserve(1, 'd', input);
    const order = db.upsertClientOrder({ ...input, orderKey: 'key', expiresAt: Date.now() + 60000 });
    db.markOrderPaid(order, 't');
    const post = (path = 'notify/retry', key = apiKey) =>
      fetch('http://127.0.0.1:' + server.port + '/api/' + path, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key },
      });
    expect((await post('notify/retry', gatewayKey)).status).toBe(401);
    await Promise.all([post(), post()]);
    expect(calls).toBe(1);
    for (let i = 0; i < 6; i++) await post();
    expect(calls).toBe(5);
    expect(db.getOrderByNo('R1')?.notify_status).toBe('failed');
    await post('order/R1/notify');
    expect(db.getOrderByNo('R1')?.notify_status).toBe('success');
    const proc = Bun.spawn(['bun', 'run', 'retry'], {
      env: { ...process.env, API_KEY: apiKey, PORT: String(server.port) },
    });
    expect(await proc.exited).toBe(0);
    expect(await new Response(proc.stdout).json()).toEqual({ sent: 0, failed: 0 });
    expect(calls).toBe(6);
    expect(db.funds.available(1)).toBe(90);
  } finally {
    endpoint.stop(true);
    server.stop(true);
    db.close();
  }
});
