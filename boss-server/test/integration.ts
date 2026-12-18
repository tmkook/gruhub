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
const apiKey = crypto.randomUUID();
process.env.DEFAULT_USER_PASSWORD = crypto.randomUUID();
const upstream = startServer({ port: 0, dbPath: ":memory:", apiKey });
const base = "http://127.0.0.1:" + upstream.server.port;
const flutterNotifications: string[] = [];
let received = 0;
let closedReceived = 0;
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
    const signed = [data.order_no, data.pay_status, data.amount, data.currency, data.notify_time].join(
      "\n",
    );
    assert.equal(req.headers.get("x-notify-signature"), hmacSha256Hex(merchantKey, signed));
    if (data.pay_status === "closed") {
      closedReceived++;
      assert.equal(req.headers.get("x-notify-id"), data.order_no + ":closed");
      return new Response("OK");
    }
    assert.equal(data.pay_status, "paid");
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
  CLIENT_SERVER_API_KEY: apiKey,
  CLIENT_SERVER_URL: base,
});
try {
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const { db } = await import("../src/database");
  await migrate(db, { migrationsFolder: "./drizzle" });
  const removed = await sql`select column_name from information_schema.columns
    where table_schema='public' and table_name in ('merchant_daily_stats','gateway_daily_stats')
    and column_name in ('failed_amount','failed_fee_amount','failed_cost_amount')`;
  assert.equal(removed.length, 0);

  const proc = Bun.spawn(["bun", "--no-env-file", "src/database/seed.ts", "demo"], {
    env: { ...process.env, DATABASE_URL: url.href },
    stdout: "inherit",
    stderr: "inherit",
  });
  assert.equal(await proc.exited, 0);
  await sql`update admin_menu_items set label='定制菜单' where href='/admin/verification/device'`;
  await sql`delete from admin_menu_items where href='/admin/verification/ledger'`;
  await sql`update admin_menu_items set parent_id=(select id from admin_menu_items where label='商户管理')
    where href='/admin/stats'`;
  await sql`delete from admin_menu_items where href='/admin/stats/gateways'`;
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
  handler = (req) => app.fetch(req, platform);
  const { client } = await import("../src/database");
  const { settlementService } = await import("../src/modules/settlement");
  const [appRow] = await sql`select * from merchant_apps limit 1`;
  merchantKey = appRow!.app_key;
  await sql`with gw as (insert into gateways(name,currency,pay_type,adapter_uri,adapter_config)
    values ('local','CNY','wechat','client-server','{}') returning id)
    insert into sub_channel_gateways(sub_channel_id,gateway_id) select 1,id from gw`;
  const apiHeaders = { authorization: "Bearer " + apiKey };
  assert.equal(
    (await fetch(base + "/api/order/missing/mark-paid", { method: "POST", headers: { authorization: "Bearer wrong" } }))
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
  const gatewayPage = await (await fetch(origin + "/admin/gateways", { headers: { cookie } })).text();
  assert(/<input[^>]*name="adapter_uri"[^>]*type="text"/.test(gatewayPage));
  assert(/<textarea[^>]*name="adapter_config"/.test(gatewayPage));
  assert(!gatewayPage.includes('name="scheme"') && !gatewayPage.includes('name="timeout"'));
  const options = gatewayPage.match(/<select[^>]*name="pay_type"[^>]*>(.*?)<\/select>/s)?.[1] ?? "";
  assert.deepEqual([...options.matchAll(/<option value="([^"]+)"[^>]*>/g)].map((match) => match[1]), [
    "bank", "wechat", "alipay", "cashier", "card", "unionpay", "transfer", "crypto", "other", "wallet", "ecny",
  ]);
  for (const label of ["网银", "微信", "支付宝", "收银台", "银行卡", "云闪付", "转账汇款", "数字货币", "其他方式", "电子钱包", "数字人民币"]) {
    assert(options.includes(label));
  }
  assert(gatewayPage.includes("0.60% 填 60") && gatewayPage.includes("0.00%"));
  const localGateway = (await sql`select id from gateways where name='local'`)[0]!;
  async function saveGateway(timeout: number, scheme: boolean, payType = "wechat") {
    const response = await fetch(origin + "/admin/gateways/" + localGateway.id + "/update", {
      method: "POST", headers: { cookie }, redirect: "manual",
      body: new URLSearchParams({
        name: "local", currency: "CNY", direction: "payin", pay_type: payType,
        fee_rate: "0", fee_fixed: "0", enabled: "true", adapter_uri: "client-server",
        icon_url: "https://example.test/icon.png",
        adapter_config: JSON.stringify({ product: "douyin", timeout, scheme }),
      }),
    });
    assert.equal(response.status, 303);
    const location = new URL(response.headers.get("location")!, origin);
    assert(location.searchParams.has("notice"));
    return (await sql`select adapter_config from gateways where id=${localGateway.id}`)[0]!.adapter_config;
  }
  assert.deepEqual(await saveGateway(15000, true), { timeout: 15000, scheme: true });
  const editedPage = await (await fetch(origin + "/admin/gateways", { headers: { cookie } })).text();
  assert(/<img[^>]*src="https:\/\/example\.test\/icon\.png"/.test(editedPage));
  assert(editedPage.includes("建单超时 60 秒"));
  assert.deepEqual(await saveGateway(25000, false), { timeout: 25000 });
  const additionalTypes = ["bank", "card", "unionpay", "transfer", "crypto", "other", "wallet", "ecny"];
  for (const type of additionalTypes) {
    assert.deepEqual(await saveGateway(60000, false, type), {});
  }
  assert.deepEqual(await saveGateway(60000, false), {});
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
  const [rate] = await sql`select fee_rate from merchant_main_channels where merchant_id=${appRow!.merchant_id} limit 1`;
  const displayRate = (rate!.fee_rate / 100).toFixed(2) + "%";
  for (const [path, session] of [
    ["/admin/merchants/" + appRow!.merchant_id, cookie],
    ["/merchant/products", merchantCookie],
  ] as const) {
    const html = await (await fetch(origin + path, { headers: { cookie: session } })).text();
    assert(html.includes(displayRate) && !/费率[（(]bp[）)]<\/th>/i.test(html));
    if (session === cookie) assert(html.includes("0.60% 填 60"));
  }
  for (const [scope, session] of [["admin", cookie], ["merchant", merchantCookie]] as const) {
    const profile = origin + "/" + scope + "/profile";
    const options = { headers: { cookie: session }, redirect: "manual" as const };
    const page = await (await fetch(profile, options)).text();
    for (const name of ["MERCHANT_API.md", "MERCHANT.md", "ADMIN.md", "AGENTS.md"]) {
      const path = "/docs/" + name;
      const allowed = name !== "AGENTS.md" && (scope === "admin" || name !== "ADMIN.md");
      assert.equal(page.includes("/profile" + path), allowed);
      const res = await fetch(profile + path, options);
      assert.equal(res.status, allowed ? 200 : 404);
      if (allowed) {
        assert.equal(res.headers.get("content-disposition"), `attachment; filename="${name}"`);
        assert.equal(await res.text(), await Bun.file(name).text());
      }
    }
  }
  for (const session of ["", merchantCookie]) {
    const res = await fetch(origin + "/admin/profile/docs/ADMIN.md", {
      headers: { cookie: session }, redirect: "manual",
    });
    assert.notEqual(res.status, 200);
  }
  assert.notEqual((await fetch(origin + "/merchant/profile/docs/MERCHANT.md", { redirect: "manual" })).status, 200);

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
        assert.equal(data.timeout_ms, creates === 3 ? 1000 : 14500);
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
  async function payin(payType?: string) {
    const request = payType ? { ...body, pay_type: payType } : body;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await fetch(origin + "/api/payin", {
      method: "POST",
      body: JSON.stringify(request),
      headers: {
        "content-type": "application/json",
        "x-app-id": appRow!.app_id,
        "x-timestamp": timestamp,
        "x-signature": hmacSha256Hex(
          appRow!.app_key,
          buildSignString("POST", "/api/payin", { ...request, timestamp }),
        ),
      },
    });
    return (await res.json()) as { code: number; data: { pay_url: string } };
  }
  // 仍需精确匹配，未知代码不能进入核销路由。
  assert.equal((await payin("bank")).code, 50001);
  await sql`update gateways set pay_type='invalid' where id=${localGateway.id}`;
  assert.equal((await payin()).code, 50001);
  assert.equal(creates, 0);
  assert.equal((await sql`select id from orders where merchant_no='M1'`).length, 0);
  await sql`update gateways set pay_type='wechat' where id=${localGateway.id}`;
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
    sign: hmacSha256Hex(apiKey, order.order_no + ":" + order.trade_no),
  };
  const callback = (payload: object) =>
    fetch(origin + "/api/callback", { method: "POST", body: JSON.stringify(payload) });
  assert.equal((await callback({ ...event, sign: "0".repeat(64) })).status, 400);
  assert.equal((await callback(event)).status, 400);
  for (const [kind, label] of Object.entries({ user: "tester", device: "DEVICE", order: "DY1" })) {
    const page = await fetch(origin + "/admin/verification/" + kind, { headers: { cookie } });
    assert((await page.text()).includes(label), kind);
  }
  // 管理端不再提供补单：直接模拟上游已支付，回调校验通过后由回调确认。
  upstream.db.markOrderPaid(order, order.trade_no, Date.now());
  for (const kind of ["user", "device", "account"]) {
    const page = await fetch(origin + "/admin/verification/" + kind, { headers: { cookie } });
    const html = await page.text();
    assert.equal(page.status, 200);
    assert(html.includes("今日支付金额") && html.includes("昨日支付金额"), kind);
    assert(html.includes("¥10.00") && html.includes("¥0.00"), kind);
    assert(html.includes("建单数") && html.includes("支付笔数"), kind);
    assert(html.includes('id="stats-0"') && !html.includes(apiKey), kind);
  }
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
  // 支付确认只走网关回调，管理端不再提供查单/补单。
  const { expiryService } = await import("../src/modules/order/expiry");
  const { routingService } = await import("../src/modules/routing");
  const { drainNotifications } = await import("../src/modules/order/transition");
  const queryGateway = routingService.queryGateway;
  const m2 = (await sql`select id from orders where merchant_no='M2'`)[0]!;
  // 回调读到 processing 后，模拟核验期间平台刚好执行过期任务。
  routingService.queryGateway = async (gateway, no) => {
    await sql`update orders set expires_at=now()-interval '1 minute' where id=${m2.id}`;
    assert.equal((await expiryService.expireOverdue()).expired, 1);
    return queryGateway(gateway, no);
  };
  try {
    assert.equal((await callback({
      order_no: second.order_no,
      trade_no: second.trade_no,
      status: "paid",
      amount: 1000,
      ptcode: "wechat",
      sign: hmacSha256Hex(apiKey, second.order_no + ":" + second.trade_no),
    })).status, 200);
  } finally {
    routingService.queryGateway = queryGateway;
  }
  await drainNotifications();
  const late = (await sql`select pay_status,notify_status,notify_count from orders where id=${m2.id}`)[0]!;
  assert.deepEqual(late, { pay_status: "paid", notify_status: "success", notify_count: 1 });
  assert.equal(received, 2);
  assert.deepEqual(await saveGateway(1000, false), { timeout: 1000 });
  body.merchant_no = "TIMEOUT";
  const inflight = payin();
  for (let i = 0; i < 100 && creates < 3; i++) await Bun.sleep(5);
  assert.equal(upstream.db.funds.available(uid), 0);
  const blocked = await fetch(base + "/api/order", {
    method: "POST",
    headers: apiHeaders,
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
  // 平台保留超时请求号，核销端在派单超时后释放未绑定占用。
  for (let i = 0; i < 100 && upstream.db.funds.available(uid) === 0; i++) await Bun.sleep(5);
  assert.equal(upstream.db.funds.available(uid), 1000);
  assert.equal(upstream.db.getUserById(uid)!.balance, 1000);
  const ledger = await fetch(origin + "/admin/verification/ledger?kind=charge", { headers: { cookie } });
  assert((await ledger.text()).includes("tester"));
  const missing = (await sql`select id,order_no,gateway_request_no from orders where merchant_no='TIMEOUT'`)[0]!;
  const { expire, close } = await import("../src/modules/order/query");
  let queries = 0;
  routingService.queryGateway = async () => {
    queries++;
    throw new Error("过期或关单不得查询核销端");
  };
  try {
    await assert.rejects(expire(missing.id));
    await assert.rejects(close(missing.id));
    await sql`update orders set expires_at=now()-interval '1 minute' where id=${missing.id}`;
    const expired = await expiryService.expireOverdue();
    assert.equal(expired.expired, 1);
    assert.equal(expired.closed, 0);
    assert.equal((await sql`select pay_status from orders where id=${missing.id}`)[0]?.pay_status, "expired");
    await sql`update orders set created_at=now()-interval '25 hours' where id=${missing.id}`;
    assert.equal((await expiryService.expireOverdue()).closed, 1);
    assert.equal((await expiryService.expireOverdue()).closed, 0);
    await assert.rejects(close(missing.id));
    // 关单后收到有效签名的支付回调，保留原关单结果，不发送支付通知。
    assert.equal((await callback({
      ...event,
      order_no: missing.gateway_request_no,
      trade_no: "VERIFIED-3",
      sign: hmacSha256Hex(apiKey, missing.gateway_request_no + ":VERIFIED-3"),
    })).status, 200);
    await drainNotifications();
    const closed = (await sql`select pay_status,notify_status,notify_count from orders where id=${missing.id}`)[0]!;
    assert.deepEqual(closed, { pay_status: "closed", notify_status: "success", notify_count: 1 });
    assert.equal(received, 2);
    assert.equal(queries, 0);
    assert.equal(upstream.db.funds.available(uid), 1000);
    await sql`update orders set created_at=now()-interval '6 minutes' where id=${missing.id}`;
  } finally {
    routingService.queryGateway = queryGateway;
  }
  upstream.db.sqlite.run("UPDATE user_ledgers SET expires_at=1 WHERE order_no=?", [
    missing.gateway_request_no,
  ]);
  upstream.db.funds.releaseExpired();
  assert.equal(upstream.db.funds.available(uid), 1000);
  upstream.hub.kickDevice("DEVICE");
  body.merchant_no = "M3";
  assert.notEqual((await payin()).code, 0);
  assert.equal(
    (await sql`select pay_status from orders where merchant_no='M3'`)[0]?.pay_status,
    "failed",
  );
  console.log("PASS HTTP / RBAC / WS / callback / settlement / local expiry / rejection");
  await drainNotifications();
  ws.close();
  if (Bun.argv.includes("--flutter")) {
    await sql`update gateways set adapter_config='{}'`;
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
        cwd: "../client-app",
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
  await drainNotifications();
  await settlementService.execute();
  const { notifyService } = await import("../src/modules/notify");
  const { portalService } = await import("../src/modules/merchant/portal");
  const balance = async () => (await sql`select balance from merchants where id=1`)[0]!.balance;
  const before = await balance();
  const beforeReceived = received;
  const detailUrl = origin + "/admin/orders/" + missing.id;
  const postOrder = (action: string, fields: Record<string, string>, url = detailUrl) =>
    fetch(url + "/" + action, {
      method: "POST", redirect: "manual", headers: { cookie, origin },
      body: new URLSearchParams(fields),
    });
  const confirm = {
    expected_settlement: "pending", expected_status: "closed", order_no: missing.order_no,
    amount: "1000", trade_no: "VERIFIED-3", reason: "查验对账凭据 #3",
  };
  async function manual(order_no: string, status: string, session = cookie) {
    const response = await fetch(origin + "/admin/callbacks/manual", {
      method: "POST", headers: { cookie: session, origin }, redirect: "manual",
      body: new URLSearchParams({ order_no, status }),
    });
    return response.headers.get("location") ?? "";
  }
  const callbackPage = await (await fetch(origin + "/admin/callbacks", { headers: { cookie } })).text();
  assert(callbackPage.includes('action="/admin/callbacks/manual"') && callbackPage.includes("人工回调"));
  for (const url of [detailUrl, origin + "/admin/orders?direction=payin", origin + "/merchant/callbacks"]) {
    const res = await fetch(url, { headers: { cookie: url.includes("/merchant/") ? merchantCookie : cookie } });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert(!text.includes("/admin/manual-notify") && !text.includes("/admin/callbacks/manual"));
  }
  const closedBefore = closedReceived;
  assert((await manual(missing.order_no, "paid")).includes("error="));
  assert((await manual(missing.order_no, "closed")).includes("notice="));
  assert.equal(closedReceived, closedBefore + 1);
  assert.equal(received, beforeReceived);
  const correct = (overrides = {}) => postOrder("reverse", { ...confirm, ...overrides });
  const state = async () => (await sql`select * from orders where id=${missing.id}`)[0]!;
  assert((await (await fetch(detailUrl, { headers: { cookie } })).text()).includes("冲正 · 补记支付"));
  for (const invalid of [{ amount: "1" }, { reason: " " }, { trade_no: "DY1" }, { trade_no: "" }]) {
    assert.equal((await correct(invalid)).status, 303);
    assert.equal((await state()).pay_status, "closed");
  }
  await Promise.all([correct(), correct()]);
  const corrected = await state();
  assert.equal(corrected.pay_status, "paid");
  assert.equal(corrected.gateway_no, confirm.trade_no);
  assert.equal(corrected.notify_status, "hold");
  assert.equal(corrected.notify_count, 0);
  assert.equal(corrected.settlement_amount, 990);
  assert.equal((await notifyService.notify(missing.id)).skipped, true);
  assert.equal(received, beforeReceived);
  const adminLogs = (await portalService.orderDetail(missing.id))!.logs.filter(l => l.log_type === "correction");
  assert.equal(adminLogs.length, 1);
  assert.equal(JSON.parse(adminLogs[0]!.request_body).reason, confirm.reason);
  assert(JSON.parse(adminLogs[0]!.request_body).operatorId);
  assert(!(await portalService.orderDetail(missing.id, 1))!.logs.some(l => l.log_type === "correction"));
  assert((await manual(missing.order_no, "closed")).includes("error="));
  assert((await manual(missing.order_no, "reversed")).includes("error="));
  await manual(missing.order_no, "paid", merchantCookie);
  assert.equal(received, beforeReceived);
  assert((await manual(missing.order_no, "paid")).includes("notice="));
  assert.equal((await state()).notify_status, "success");
  assert.equal(received, beforeReceived + 1);
  await Promise.all([settlementService.execute(), settlementService.execute()]);
  assert.equal(await balance(), before + 990);
  const revoke = { expected_settlement: "success", expected_status: "paid", reason: "凭据归属更正" };
  await correct({ ...revoke, expected_settlement: "processing" });
  assert.equal(await balance(), before + 990);
  assert.equal((await state()).pay_status, "paid");
  await Promise.all([correct(revoke), correct(revoke)]);
  await correct();
  assert.equal((await state()).pay_status, "reversed");
  assert.equal(await balance(), before);
  assert.equal((await sql`select count(*)::int as n from merchant_ledgers where order_id=${missing.id}`)[0]?.n, 2);
  assert.equal((await sql`select count(*)::int as n from order_request_logs where order_id=${missing.id} and log_type='correction'`)[0]?.n, 2);
  assert((await manual(missing.order_no, "paid")).includes("error="));
  assert.equal(received, beforeReceived + 1);
  const failed = (await sql`select id,order_no from orders where merchant_no='M3'`)[0]!;
  const failedUrl = origin + "/admin/orders/" + failed.id;
  const evidence = { ...confirm, order_no: failed.order_no, expected_status: "failed", trade_no: "VERIFIED-4" };
  await postOrder("reverse", evidence, failedUrl);
  assert.equal((await portalService.orderDetail(failed.id))!.order.pay_status, "paid");
  await postOrder("reverse", { ...evidence, ...revoke, expected_settlement: "processing" }, failedUrl);
  const canceled = (await portalService.orderDetail(failed.id))!.order;
  assert.equal(canceled.pay_status, "reversed");
  assert.equal(canceled.settlement_amount, 0);
  assert((await manual(failed.order_no, "paid")).includes("error="));
  await settlementService.execute();
  assert.equal(received, beforeReceived + 1);
  assert.equal(await balance(), before);
  assert.equal((await sql`select count(*)::int as n from merchant_ledgers where order_id=${failed.id}`)[0]?.n, 0);
  console.log("PASS manual correction / audit isolation / notification hold / settlement reversal");
  for (const method of ["GET", "POST"]) {
    const response = await fetch(origin + "/test/notify", { method });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "success");
  }
  // 此时模拟设备已下线，仍可检查测试表单签名建单后保存的通知地址。
  const testUrl = origin + "/admin/test-orders";
  const formPage = await (await fetch(testUrl, { headers: { cookie } })).text();
  assert(formPage.includes("手动建单") && formPage.includes('value="100"'));
  const createManual = (request_id: string) => fetch(testUrl, {
    method: "POST", headers: { cookie, origin }, redirect: "manual",
    body: new URLSearchParams({ app_id: appRow!.app_id, product_code: "888", amount: "1000", request_id }),
  });
  const testOrder = await createManual(crypto.randomUUID());
  assert.equal(testOrder.status, 200);
  const failedBody = await testOrder.text();
  assert(failedBody.includes("网关返回结果") && failedBody.includes("避免重复建单"));
  const [testRow] = await sql`select notify_url from orders where merchant_no like 'TEST-%'`;
  assert.equal(testRow?.notify_url, origin + "/test/notify");
  const requestPayin = routingService.requestPayin;
  routingService.requestPayin = async () => ({ gatewayNo: "MANUAL-OK", payUrl: "https://example.test/manual" });
  try {
    const id = crypto.randomUUID();
    const created = await createManual(id);
    assert.equal(created.status, 200);
    const html = await created.text();
    assert(html.includes("MANUAL-OK") && html.includes("https://example.test/manual") && html.includes("打开收银台"));
    assert((await (await createManual(id)).text()).includes("该请求已提交"));
    assert.equal((await sql`select count(*)::int n from orders where merchant_no=${"TEST-" + id}`)[0]?.n, 1);
  } finally {
    routingService.requestPayin = requestPayin;
  }
  console.log("PASS manual order / error details / duplicate submission / signed manual notify");
  const { analyticsService, dailyStats } = await import("../src/modules/statistics/analytics");
  const { statsService } = await import("../src/modules/statistics");
  const { formatStatDate, yesterdayStatDate, tzDayStart } = await import("../src/library/timezone");
  const yesterday = yesterdayStatDate();
  const prior = tzDayStart(-1);
  // 昨日创建、今日支付的订单只计入今日，昨日支付的计入日汇总。
  await sql`update orders set created_at=${prior} where merchant_no in ('M1','M2')`;
  await sql`update orders set paid_at=${prior} where merchant_no='M1'`;
  await statsService.rebuild(yesterday);
  const groups = await sql`select p.label, c.href from admin_menu_items c join admin_menu_items p
    on p.id=c.parent_id where c.href in ('/admin/stats','/admin/stats/gateways')`;
  assert.equal(groups.length, 2);
  assert(groups.every(r => r.label === "历史统计"));
  for (const board of ["system", "merchants", "gateways"] as const) {
    const data = await analyticsService.board({ board, days: 7, currency: "CNY" });
    assert.equal(data.series.at(-1)?.metrics.success_amount, 1000);
    assert.equal(data.series.at(-1)?.metrics.success_count, 1);
    assert.equal(data.today.success_amount, Bun.argv.includes("--flutter") ? 2000 : 1000);
    const res = await fetch(origin + "/admin/dashboard/" + board + "?days=30&metric=success_rate", { headers: { cookie } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert(html.includes("历史趋势") && html.includes("今日成功率") && html.includes("历史统计"));
  }
  for (const gateway of [false, true]) {
    const filters = { gateway, to: yesterday, from: yesterday, page: 1, limit: 10 };
    const report = await dailyStats(filters);
    assert.equal(report.rows[0]?.stat.success_amount, 1000);
    assert.equal(report.rows[0]?.settlement, 990);
    assert.equal(report.orders, report.rows.reduce((sum, row) => sum + row.stat.order_count, 0));
    assert.equal((await dailyStats({ ...filters, id: 99999 })).total, 0);
    if (!gateway) assert.equal((await dailyStats({ ...filters, direction: "payout" })).total, 0);
    assert.equal((await dailyStats({ ...filters, currency: "USD" })).total, 0);
    const path = gateway ? "/admin/stats/gateways" : "/admin/stats";
    const res = await fetch(origin + path + "?currency=CNY&date=" + yesterday, { headers: { cookie } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.equal(html.match(/<input[^>]+data-stat-date/g)?.length, 2);
    assert(html.includes("历史统计截至昨日") && html.includes("笔订单") && html.includes("查看今日"));
    assert(html.includes("结算金额") && html.includes("9.90"));
    assert(!/失败金额|失败手续费|失败成本/.test(html));
    assert(html.includes("成功手续费") && html.includes("10.00") && !html.includes("历史趋势"));
  }
  // 仅在隔离的日表中模拟代付，验证历史金额取自原交易方向。
  await sql`update merchant_daily_stats set direction='payout' where stat_date=${yesterday}`;
  for (const gateway of [false, true]) {
    const report = await dailyStats({ gateway, from: yesterday, to: yesterday, page: 1, limit: 10 });
    assert.equal(report.rows[0]?.settlement, 1010);
  }
  console.log("PASS today metrics / cross-day payment / history tables / dashboard trends");
  const { cleanupService } = await import("../src/modules/system/cleanup");
  await sql`update orders set created_at=now()-interval '7 days',deleted_at=null
    where merchant_no in ('M1','M2','M3')`;
  await sql`update orders set created_at=now()-interval '6 days' where id=${missing.id}`;
  const cleaned = await cleanupService.run(2);
  assert.equal(cleaned.soft_deleted_orders, 3);
  assert.equal(cleaned.orders, 0);
  assert.equal((await sql`select id from orders where deleted_at is not null`).length, 3);
  assert.equal((await sql`select id from orders where id=${missing.id} and deleted_at is null`).length, 1);
  await statsService.rebuild(yesterday);
  for (const gateway of [false, true]) {
    const report = await dailyStats({ gateway, from: yesterday, to: yesterday, page: 1, limit: 10 });
    assert.equal(report.rows[0]?.stat.success_amount, 1000);
  }
  const archivedDay = formatStatDate(tzDayStart(-100));
  await sql`update gateway_daily_stats set stat_date=${archivedDay} where stat_date=${yesterday}`;
  await assert.rejects(statsService.rebuild(archivedDay), /超出订单归档保留期/);
  assert.equal((await sql`select max(success_amount)::int n from gateway_daily_stats where stat_date=${archivedDay}`)[0]?.n, 1000);
  console.log("PASS rebuilding archived orders / protecting out-of-range daily stats");
  await sql`update orders set deleted_at=now()-interval '91 days',
    pay_status=case when merchant_no='M1' then 'closed' else 'paid' end,
    settlement_status='pending' where merchant_no in ('M1','M2')`;
  await sql`update orders set deleted_at=now()-interval '89 days',pay_status='closed' where merchant_no='M3'`;
  const archived = await cleanupService.run(2);
  assert.equal(archived.soft_deleted_orders, 0);
  assert.equal(archived.orders, 1);
  assert.deepEqual((await sql`select merchant_no from orders where deleted_at is not null order by merchant_no`)
    .map(row => row.merchant_no), ['M2','M3']);
  console.log("PASS 7 day soft deletion / original order retention and settlement checks");
  const { signPgpay } = await import("../src/adapters/pgpay");
  const [pg] = await sql`insert into gateways(name,currency,pay_type,adapter_uri,adapter_config)
    values ('pgpay','CNY','cashier','pgpay','{"channel":"8008","key":"test-access","secret":"test-secret"}') returning id`;
  const [pgOrder] = await sql`insert into orders(merchant_id,gateway_id,merchant_no,order_no,
    gateway_request_no,gateway_no,currency,amount,pay_status)
    select merchant_id,${pg!.id},'PG1','PG1','PG-REQ','PG-UP','CNY',1000,'processing'
    from orders where id=${missing.id} returning id`;
  const setRules = async (allowed_ips: string) => {
    const res = await fetch(origin + "/admin/gateways/" + pg!.id + "/update", {
      method: "POST", headers: { cookie }, redirect: "manual",
      body: new URLSearchParams({
        name: "pgpay", currency: "CNY", direction: "payin", pay_type: "cashier",
        fee_rate: "0", fee_fixed: "0", enabled: "true", adapter_uri: "pgpay",
        adapter_config: '{"key":"","secret":"","channel":"8008"}', allowed_ips,
      }),
    });
    return new URL(res.headers.get("location")!, origin).searchParams;
  };
  assert((await setRules("invalid-ip")).has("error"));
  assert((await setRules("192.0.2.10, 2001:db8::/32")).has("notice"));
  const pgGateways = await (await fetch(origin + "/admin/gateways", { headers: { cookie } })).text();
  assert(pgGateways.includes("192.0.2.10") && pgGateways.includes("2001:db8::/32"));
  assert(!pgGateways.includes("test-access") && !pgGateways.includes("test-secret"));
  const updateConfig = async (config: object, adapter = "pgpay") => {
    const response = await fetch(origin + "/admin/gateways/" + pg!.id + "/adapter", {
      method: "POST", headers: { cookie }, redirect: "manual",
      body: new URLSearchParams({ adapter_uri: adapter, adapter_config: JSON.stringify(config) }),
    });
    return new URL(response.headers.get("location")!, origin).searchParams;
  };
  assert((await updateConfig({ channel: "8008", key: "", secret: "" })).has("notice"));
  assert((await updateConfig({ key: "another", secret: "" })).has("error"));
  const changed = await updateConfig({ key: "new-access", secret: "new-secret" });
  assert(changed.has("notice") && !changed.toString().includes("new-secret"));
  assert.equal((await sql`select adapter_config->>'key' as key from gateways where id=${pg!.id}`)[0]?.key, "new-access");
  assert((await updateConfig({}, "client-server")).has("notice"));
  assert.equal((await sql`select adapter_uri from gateways where id=${pg!.id}`)[0]?.adapter_uri, "client-server");
  assert((await updateConfig({ key: "test-access", secret: "test-secret" })).has("notice"));
  assert(pgGateways.includes(`/admin/gateways/${pg!.id}/balance`));
  assert(!pgGateways.includes(`/admin/gateways/${localGateway.id}/balance`));
  const pgOrders = await (await fetch(origin + "/admin/orders?direction=payin&merchant_no=PG1", { headers: { cookie } })).text();
  assert(pgOrders.includes(`/admin/orders/${pgOrder!.id}/sync`));
  const pgEvent = (Status: number) => {
    const fields = { Timestamp: Math.floor(Date.now()/1000), AccessKey: "test-access", Status,
      OrderNo: "PG-REQ", Amount: 10, Comment: "private", Ext: null };
    return JSON.stringify({ ...fields, Sign: signPgpay(fields, "test-secret") });
  };
  const deliver = (raw: string) => fetch(origin + "/api/callback/pgpay", { method: "POST", body: raw });
  const denied = await fetch(origin + "/api/callback/pgpay", {
    method: "POST", body: pgEvent(4), headers: { "x-real-ip": "192.0.2.10", "x-forwarded-for": "192.0.2.10" },
  });
  assert.equal(denied.status, 403);
  assert.equal((await denied.json() as { code: number }).code, 40005);
  assert((await setRules("127.0.0.0/8")).has("notice"));
  assert.equal((await deliver(pgEvent(4).replace("private", "changed"))).status, 400);
  assert.equal((await callback({ order_no: "PG-REQ" })).status, 400);
  const originalQuery = routingService.queryGateway;
  let pgStatus: "paid" | "reversed" = "paid";
  let pgAmount = 999;
  routingService.queryGateway = async (gateway, no) => {
    assert.equal(gateway.id, pg!.id);
    assert.equal(no, "PG-REQ");
    return { status: pgStatus, amount: pgAmount };
  };
  try {
    assert.equal((await deliver(pgEvent(4))).status, 400);
    pgAmount = 1000;
    for (const status of [4, 4, 16, 16]) {
      if (status === 16) assert((await setRules("")).has("notice"));
      pgStatus = status === 4 ? "paid" : "reversed";
      const res = await deliver(pgEvent(status));
      assert.equal(await res.text(), "ok");
      const [row] = await sql`select pay_status,gateway_no from orders where id=${pgOrder!.id}`;
      assert.equal(row?.pay_status, pgStatus);
      assert.equal(row?.gateway_no, "PG-UP");
    }
    await drainNotifications();
    const logs = await sql`select log_type,request_body from order_request_logs where order_id=${pgOrder!.id}`;
    assert.equal(logs.filter(row => row.log_type === "correction").length, 1);
    assert(!JSON.stringify(logs).includes("private"));
    assert((await updateConfig({ key: "new-access", secret: "new-secret" })).has("notice"));
    console.log("PASS pgpay callback isolation / signature / verification / idempotent reversal");
  } finally {
    routingService.queryGateway = originalQuery;
  }
  await client.end();
} finally {
  platform.stop(true);
  merchant.stop(true);
  upstream.server.stop(true);
  upstream.db.close();
  await sql.end();
}
