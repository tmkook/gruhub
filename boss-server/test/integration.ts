// 只接受本地、专用且未初始化的测试库。测试不清理或重用现有数据库。
import assert from "node:assert/strict";
import postgres from "postgres";
import { buildSignString, hmacSha256Hex } from "../src/library/signature";
import { startServer } from "../../client-server/src/index";

const url = new URL(process.env.BOSS_TEST_DATABASE_URL!);
assert(
  ["127.0.0.1", "localhost"].includes(url.hostname) &&
    /^\/boss_test_\w+$/.test(url.pathname) &&
    !url.search,
);
const sql = postgres(url.href, { max: 1 });
assert.equal(
  (
    await sql`select tablename as existing from pg_tables where schemaname not in ('pg_catalog','information_schema') limit 1`
  )[0]?.existing,
  undefined,
);
const apiKey = crypto.randomUUID(),
  gatewayKey = crypto.randomUUID(),
  callbackSecret = crypto.randomUUID();
process.env.DEFAULT_USER_PASSWORD = crypto.randomUUID();
const upstream = startServer({ port: 0, dbPath: ":memory:", apiKey, gatewayKey, callbackSecret });
const base = "http://127.0.0.1:" + upstream.server.port;
const flutterNotifications: string[] = [];
let received = 0;
let merchantKey: string;
const merchant = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const data = (await req.json()) as {
      merchant_no: string;
      pay_status: string;
      order_no: string;
      amount: number;
      currency: string;
      notify_time: string;
    };
    if (data.pay_status === "closed") return new Response("OK");
    assert.equal(data.pay_status, "paid");
    const signed = [data.order_no, data.pay_status, data.amount, data.currency, data.notify_time].join(
      "\n",
    );
    assert.equal(req.headers.get("x-notify-signature"), hmacSha256Hex(merchantKey, signed));
    if (data.merchant_no === "FLUTTER") {
      const id = req.headers.get("x-notify-id");
      assert.equal(id, data.order_no + ":paid");
      flutterNotifications.push(id);
      if (flutterNotifications.length === 1) return new Response("retry", { status: 503 });
    }
    received++;
    return new Response("OK");
  },
});
let handler: (req: Request) => Response | Promise<Response> = () => new Response(null, { status: 503 });
const platform = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => handler(req) });
const origin = "http://127.0.0.1:" + platform.port;
Object.assign(process.env, {
  NODE_ENV: "test",
  SEED_ADMIN_EMAIL: "",
  SEED_ADMIN_PASSWORD: "",
  LOG_LEVEL: "warn",
  APP_URL: origin,
  APP_KEY: crypto.randomUUID(),
  DATABASE_URL: url.href,
  ADMIN_API_KEY: apiKey,
  GATEWAY_API_KEY: gatewayKey,
  CALLBACK_SECRET: callbackSecret,
  CLIENT_SERVER_URL: base,
});
try {
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const { db } = await import("../src/database");
  await migrate(db, { migrationsFolder: "./drizzle" });

  const proc = Bun.spawn(["bun", "--no-env-file", "src/database/seed.ts", "demo"], {
    env: { ...process.env, DATABASE_URL: url.href },
    stdout: "inherit",
    stderr: "inherit",
  });
  assert.equal(await proc.exited, 0);
  await sql`update admin_menu_items set label='定制菜单' where href='/admin/verification/device'`;
  await sql`delete from admin_menu_items where href='/admin/verification/ledger'`;
  const reseed = Bun.spawn(["bun", "--no-env-file", "src/database/seed.ts", "system"], {
    env: { ...process.env, DATABASE_URL: url.href },
  });
  assert.equal(await reseed.exited, 0);
  assert.equal(
    (await sql`select label from admin_menu_items where href='/admin/verification/device'`)[0]?.label,
    "定制菜单",
  );
  assert.equal(
    (await sql`select label from admin_menu_items where href='/admin/verification/ledger'`)[0]?.label,
    "核销流水",
  );
  const { app } = await import("../src/app");
  handler = (req) => app.fetch(req);
  const { client } = await import("../src/database");
  const { settlementService } = await import("../src/modules/settlement");
  const [appRow] = await sql`select * from merchant_apps limit 1`;
  merchantKey = appRow!.app_key;
  await sql`with gw as (insert into gateways(name,currency,pay_type,adapter_uri,adapter_config)
    values ('local','CNY','wechat','client-server','{"product_name":"douyin"}') returning id)
    insert into sub_channel_gateways(sub_channel_id,gateway_id) select 1,id from gw`;
  const gatewayHeaders = { authorization: "Bearer " + gatewayKey };
  assert.equal((await fetch(base + "/api/user", { headers: gatewayHeaders })).status, 401);
  assert.equal(
    (await fetch(base + "/api/order/missing/mark-paid", { method: "POST", headers: gatewayHeaders }))
      .status,
    401,
  );
  assert.equal((await fetch(origin + "/ws/client")).status, 404);
  assert.equal((await fetch(origin + "/api/auth/sign-up/email", { method: "POST" })).status, 404);
  const login = await fetch(origin + "/admin/login", {
    method: "POST",
    body: new URLSearchParams({ email: "admin@demo.com", password: "123456" }),
    redirect: "manual",
  });
  assert.equal(login.status, 303);
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  assert.equal(
    (await fetch(origin + "/admin/profile", { headers: { cookie }, redirect: "manual" })).status,
    200,
  );
  const merchantLogin = await fetch(origin + "/merchant/login", {
    method: "POST",
    body: new URLSearchParams({ email: "merchant@demo.com", password: "123456" }),
    redirect: "manual",
  });
  const merchantCookie = merchantLogin.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  assert.equal(
    (
      await fetch(origin + "/merchant/profile", {
        headers: { cookie: merchantCookie },
        redirect: "manual",
      })
    ).status,
    200,
  );
  assert.notEqual(
    (
      await fetch(origin + "/admin/verification/user", {
        headers: { cookie: merchantCookie },
        redirect: "manual",
      })
    ).status,
    200,
  );
  for (const resource of ["user", "device", "account", "order", "ledger"]) {
    const res = await fetch(origin + "/admin/verification/" + resource, {
      headers: { cookie },
      redirect: "manual",
    });
    const html = await res.text();
    assert.equal(res.status, 200);
    assert(
      html.includes("核销") && !html.includes("核销服务不可用") && !html.includes(apiKey),
      resource,
    );
  }
  const admin = await fetch(origin + "/admin/verification/user/create", {
    method: "POST",
    headers: { cookie, origin },
    body: new URLSearchParams({ username: "tester", password: "sample-test", product_name: "douyin" }),
    redirect: "manual",
  });
  assert.equal(admin.status, 303);
  const uid = upstream.db.getUserByUsername("tester")!.id;
  const adjust = await fetch(origin + "/admin/verification/user/balance", {
    method: "POST",
    headers: { cookie, origin },
    body: new URLSearchParams({ key: String(uid), balance: "3000" }),
    redirect: "manual",
  });
  assert.equal(adjust.status, 303);
  assert.equal(upstream.db.funds.available(uid), 3000);
  const auth = await fetch(base + "/api/client/login", {
    method: "POST",
    body: JSON.stringify({ username: "tester", password: "sample-test", device_id: "DEVICE" }),
  });
  const {
    data: { token },
  } = (await auth.json()) as { data: { token: string } };
  const ws = new WebSocket(
    base.replace("http:", "ws:") + "/ws/client?device_id=DEVICE&token=" + encodeURIComponent(token),
  );
  let creates = 0;
  let customReceived = false;
  await new Promise<void>((resolve, reject) => {
    ws.onerror = () => reject(new Error("设备连接失败"));
    ws.onopen = () => ws.send(JSON.stringify({ type: "client.hello", data: {} }));
    ws.onmessage = (e) => {
      const { type, data } = JSON.parse(String(e.data));
      if (type === "test.ping") customReceived = data.text === "hello";
      if (type === "server.welcome") {
        ws.send(
          JSON.stringify({
            type: "account.upsert",
            data: {
              account_key: "ACCOUNT",
              external_id: "site",
              accept_status: "ready",
              account_status: "normal",
              daily_limit: 3000,
            },
          }),
        );
        ws.send(
          JSON.stringify({
            type: "client.heartbeat",
            data: { device_ready: true, capacity: { free_slots: 1 } },
          }),
        );
      } else if (type === "server.pong") resolve();
      else if (type === "order.create.req") {
        creates++;
        if (creates === 3) return;
        ws.send(
          JSON.stringify({
            type: "order.create.ack",
            data: {
              account_key: data.account_key,
              req_id: data.req_id,
              ok: true,
              order_key: "pool" + creates,
              trade_no: "DY" + creates,
              pay_url: "https://example.test/pay",
            },
          }),
        );
      }
    };
  });
  const send = await fetch(origin + "/admin/verification/device/send", {
    method: "POST",
    headers: { cookie, origin },
    body: new URLSearchParams({ key: "DEVICE", type: "test.ping", data: '{"text":"hello"}' }),
    redirect: "manual",
  });
  assert.equal(send.status, 303);
  for (let i = 0; i < 20 && !customReceived; i++) await Bun.sleep(10);
  assert(customReceived);
  const body = {
    merchant_no: "M1",
    product_code: "888",
    amount: 1000,
    currency: "CNY",
    notify_url: "http://127.0.0.1:" + merchant.port,
  };
  async function payin() {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await fetch(origin + "/api/payin", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "content-type": "application/json",
        "x-app-id": appRow!.app_id,
        "x-timestamp": timestamp,
        "x-signature": hmacSha256Hex(
          appRow!.app_key,
          buildSignString("POST", "/api/payin", { ...body, timestamp }),
        ),
      },
    });
    return (await res.json()) as { code: number; data: { pay_url: string } };
  }
  const created = await payin();
  assert.equal(created.code, 0, JSON.stringify(created));
  assert.equal(created.data.pay_url, "https://example.test/pay");
  assert.equal((await payin()).code, 40203);
  assert.equal(creates, 1);
  const order = upstream.db.getOrderByKey("pool1")!;
  assert.equal(order.notify_url, origin + "/api/callback");
  const event = {
    order_no: order.order_no,
    trade_no: order.trade_no,
    status: "paid",
    amount: 1000,
    ptcode: "wechat",
    sign: hmacSha256Hex(callbackSecret, order.order_no + ":" + order.trade_no),
  };
  const callback = (payload: object) =>
    fetch(origin + "/api/callback", { method: "POST", body: JSON.stringify(payload) });
  assert.equal((await callback({ ...event, sign: "0".repeat(64) })).status, 400);
  assert.equal((await callback(event)).status, 400);
  for (const [kind, label] of Object.entries({ user: "tester", device: "DEVICE", order: "DY1" })) {
    const page = await fetch(origin + "/admin/verification/" + kind, { headers: { cookie } });
    assert((await page.text()).includes(label), kind);
  }
  const paid = await fetch(base + "/api/order/pool1/mark-paid", {
    method: "POST",
    headers: { authorization: "Bearer " + apiKey },
  });
  assert.equal(((await paid.json()) as { data: { notified: boolean } }).data.notified, true);
  assert.equal((await callback({ ...event, amount: 1 })).status, 400);
  await Promise.all([callback(event), callback(event)]);
  for (let i = 0; i < 30 && !received; i++) await Bun.sleep(30);
  assert.equal(received, 1);
  await Promise.all([settlementService.execute(), settlementService.execute()]);
  assert.equal((await sql`select balance from merchants where id=1`)[0]?.balance, 990);
  assert.equal((await sql`select count(*)::int as n from merchant_ledgers`)[0]?.n, 1);
  body.merchant_no = "M2";
  assert.equal((await payin()).code, 0);
  const second = upstream.db.getOrderByKey("pool2")!;
  upstream.db.markOrderPaid(second, second.trade_no, Date.now());
  await sql`update orders set updated_at=now()-interval '2 minutes' where merchant_no='M2'`;
  const { reconcile } = await import("../src/modules/order/reconcile");
  assert.equal((await reconcile()).paid, 1);
  const { drainNotifications } = await import("../src/modules/order/transition");
  await drainNotifications();
  assert.equal(received, 2);
  await sql`update gateways set adapter_config='{"product_name":"douyin","timeout_ms":1000}'`;
  body.merchant_no = "TIMEOUT";
  const inflight = payin();
  for (let i = 0; i < 100 && creates < 3; i++) await Bun.sleep(5);
  const blocked = await fetch(base + "/api/order", {
    method: "POST",
    headers: gatewayHeaders,
    body: JSON.stringify({ order_no: "EXCESS", amount: 1 }),
  });
  assert.equal(blocked.status, 502);
  assert.equal(((await blocked.json()) as { accepted: boolean }).accepted, false);
  assert.notEqual((await inflight).code, 0);
  assert.equal(creates, 3);
  assert.equal(
    (await sql`select pay_status from orders where merchant_no='TIMEOUT'`)[0]?.pay_status,
    "processing",
  );
  assert.equal(upstream.db.funds.available(uid), 0);
  assert.equal(upstream.db.getUserById(uid)!.balance, 1000);
  const ledger = await fetch(origin + "/admin/verification/ledger?kind=charge", { headers: { cookie } });
  assert((await ledger.text()).includes("tester"));
  const missing = (await sql`select id,gateway_request_no from orders where merchant_no='TIMEOUT'`)[0]!;
  await sql`update orders set expires_at=now()-interval '1 minute' where id=${missing.id}`;
  const { expire, close } = await import("../src/modules/order/query");
  await assert.rejects(expire(missing.id));
  upstream.db.sqlite.run("UPDATE user_ledgers SET expires_at=1 WHERE order_no=?", [
    missing.gateway_request_no,
  ]);
  assert.equal((await expire(missing.id)).pay_status, "expired");
  assert.equal((await close(missing.id)).pay_status, "closed");
  assert.equal(upstream.db.funds.available(uid), 1000);
  upstream.hub.kickDevice("DEVICE");
  body.merchant_no = "M3";
  assert.notEqual((await payin()).code, 0);
  assert.equal(
    (await sql`select pay_status from orders where merchant_no='M3'`)[0]?.pay_status,
    "failed",
  );
  console.log("PASS HTTP / RBAC / WS / callback / settlement / reconciliation / rejection");
  await drainNotifications();
  ws.close();
  if (Bun.argv.includes("--flutter")) {
    await sql`update gateways set adapter_config='{"product_name":"douyin"}'`;
    const flutter = Bun.spawn(
      [
        "flutter",
        "--no-version-check",
        "--suppress-analytics",
        "test",
        "--no-pub",
        "--reporter",
        "expanded",
        "--dart-define=LOCAL_CLIENT_PORT=" + upstream.server.port,
        "test/platform_test.dart",
      ],
      {
        cwd: "../client-v2",
        env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, CI: "true" },
        stdout: "inherit",
        stderr: "inherit",
        timeout: 120000,
      },
    );
    try {
      const ready = () =>
        upstream.db
          .listDevices()
          .some((d) => d.device_id !== "DEVICE" && d.online && d.ready && d.free_slots);
      for (let i = 0; i < 2000 && !ready() && flutter.exitCode === null; i++) await Bun.sleep(50);
      assert(ready(), "Flutter 设备未就绪");
      body.merchant_no = "FLUTTER";
      const result = await payin();
      assert.equal(result.code, 0, JSON.stringify(result));
      assert.equal(result.data.pay_url, "https://example.test/flutter");
      assert.equal(await flutter.exited, 0);
    } finally {
      if (flutter.exitCode === null) flutter.kill();
      await flutter.exited;
    }
    await drainNotifications();
    assert.equal(flutterNotifications.length, 1);
    const [paidRow] = await sql`select * from orders where merchant_no='FLUTTER'`;
    assert.equal(paidRow!.pay_status, "paid");
    assert.equal(paidRow!.notify_count, 1);
    assert.equal(upstream.db.getUserById(uid)?.balance, 0);
    assert.equal(upstream.db.funds.list(paidRow!.gateway_request_no, "charge", 10, 0).total, 1);
    await sql`update orders set updated_at=now()-interval '5 minutes' where merchant_no='FLUTTER'`;
    const { default: schedules } = await import("../schedules.json");
    const dates =
      await sql`select distinct to_char(coalesce(paid_at,failed_at,created_at) at time zone 'Asia/Shanghai','YYYYMMDD') as day from orders`;
    async function job(name: string, day?: string) {
      const task = Bun.spawn(["bun", "--no-env-file", "src/commands/execute.ts", name], {
        env: {
          ...process.env,
          LOG_LEVEL: "info",
          SETTLEMENT_DRY_RUN: "false",
          STAT_DATE: day,
          TZ: "Asia/Shanghai",
        },
        stdout: "inherit",
        stderr: "inherit",
      });
      assert.equal(await task.exited, 0, name);
    }
    for (const name of [...Object.keys(schedules), "notify-retry", "settlement", "stats-daily"]) {
      if (name === "stats-daily") {
        for (const row of dates) await job(name, row.day);
      } else await job(name);
    }
    const totals = await sql`
      select sum(order_count)::int orders, sum(success_count)::int paid, sum(failed_count)::int failed,
        sum(success_amount)::int amount,sum(success_fee_amount)::int fees
      from merchant_daily_stats where main_channel_id is null
      union all
      select sum(order_count)::int,sum(success_count)::int,sum(failed_count)::int,
        sum(success_amount)::int,sum(success_fee_amount)::int from gateway_daily_stats`;
    const expected = { orders: 5, paid: 3, failed: 2, amount: 3000, fees: 30 };
    assert.deepEqual([...totals], [expected, expected]);
    assert.deepEqual(flutterNotifications, [paidRow!.order_no + ":paid", paidRow!.order_no + ":paid"]);
    assert.equal(
      (await sql`select notify_status from orders where merchant_no='FLUTTER'`)[0]?.notify_status,
      "success",
    );
    assert.equal((await sql`select balance from merchants where id=1`)[0]?.balance, 2970);
    assert.equal((await sql`select count(*)::int as n from merchant_ledgers`)[0]?.n, 3);
    console.log("PASS Flutter / signed payment / merchant retry / jobs / settlement replay");
  }
  await client.end();
} finally {
  platform.stop(true);
  merchant.stop(true);
  upstream.server.stop(true);
  upstream.db.close();
  await sql.end();
}
