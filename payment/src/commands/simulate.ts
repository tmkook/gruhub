import { timingSafeEqual } from "node:crypto";
import { client } from "#database";
import { env, upstreamNotifyKey } from "#env";
import { buildSignString, hmacSha256Hex } from "#library/signature";
import { mockOutcome } from "../gateways/mock";
import { expiryService } from "../services/expiry.service";
import { notifyService } from "../services/notify.service";
import { settlementService } from "../services/settlement.service";
import { statsService } from "../services/stats.service";
import { retryUpstreamNotifications } from "../services/upstream-notify.service";

const database = new URL(env.DATABASE_URL);
const base = new URL(env.APP_URL);
if (
  env.NODE_ENV !== "development" ||
  database.hostname !== "127.0.0.1" ||
  database.pathname !== "/grupay_simulation" ||
  base.hostname !== "127.0.0.1"
) {
  throw new Error(
    "模拟器只允许使用本机专用 grupay_simulation 数据库和回环服务",
  );
}

const password = process.env.SIM_CLIENT_PASSWORD;
const callbackSecret = process.env.SIM_CALLBACK_SECRET;
const grant = process.env.SIM_GRANT;
const cert = process.env.SIM_TLS_CERT;
const key = process.env.SIM_TLS_KEY;
if (!password || !callbackSecret || !grant || !cert || !key)
  throw new Error("缺少模拟环境配置");
const [appRow] =
  await client`select app_id,app_key from merchant_apps where app_id='app_demo_000000000001'`;
const [gateway] =
  await client`select id from gateways where name='Mock Gateway A' and adapter_uri='mock'`;
if (!appRow || !gateway) throw new Error("请先初始化模拟数据库");
const application = appRow;
const notifyKey = upstreamNotifyKey(gateway.id);
if (!notifyKey) throw new Error("请配置模拟网关通知密钥");
const receiver = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.SIM_RECEIVER_PORT ?? 3421),
  tls: { cert: await Bun.file(cert).text(), key: await Bun.file(key).text() },
  async fetch(req) {
    try {
      const path = new URL(req.url).pathname;
      const raw = await req.text();
      const data = JSON.parse(raw);
      let expected: string;
      let received: string | null;
      if (path === "/merchant") {
        expected = hmacSha256Hex(
          application.app_key,
          [
            data.order_no,
            data.pay_status,
            String(data.amount),
            data.currency,
            data.notify_time,
          ].join("\n"),
        );
        received = req.headers.get("x-notify-signature");
      } else if (path === "/upstream") {
        expected = hmacSha256Hex(
          notifyKey,
          [
            "POST",
            path,
            req.headers.get("x-timestamp"),
            req.headers.get("x-nonce"),
            raw,
          ].join("\n"),
        );
        received = req.headers.get("x-signature");
      } else return new Response(null, { status: 404 });
      if (
        !received ||
        received.length !== expected.length ||
        !timingSafeEqual(
          Buffer.from(received, "ascii"),
          Buffer.from(expected, "ascii"),
        )
      )
        return new Response(null, { status: 401 });
      if (path === "/merchant" && mockOutcome(data.order_no) === "failed") {
        const [order] =
          await client`select notify_count from orders where order_no=${data.order_no}`;
        if (order?.notify_count === 0)
          return new Response("模拟通知端暂时不可用", { status: 503 });
      }
      return new Response("ok");
    } catch {
      return new Response(null, { status: 400 });
    }
  },
});
const receiverUrl = "https://127.0.0.1:" + receiver.port;
const config = JSON.stringify({
  simulatePool: true,
  simulateOutcomes: true,
  demoAuthorization: grant,
  demoExternalId: "mock-device-account",
  callbackSecret,
  upstreamNotifyUrl: receiverUrl + "/upstream",
  latencyMs: 100,
});
await client`update gateways set adapter_config=${config}::jsonb where id=${gateway.id}`;
await client`update gateways set adapter_config=${JSON.stringify({ simulateOutcomes: true, callbackSecret, latencyMs: 100 })}::jsonb
  where name='Mock Gateway Payout' and adapter_uri='mock'`;
await client`update gateways set enabled=false where name='Mock Gateway B' and adapter_uri='mock'`;
await client`update merchant_apps set notify_url=${receiverUrl + "/merchant"} where app_id=${application.app_id}`;
const startingBalance = 500_000_000;
await client`insert into clients(gateway_id,username,password_hash,nickname,currency,balance)
  values (${gateway.id},'sim-client',${await Bun.password.hash(password)},'模拟核销客户','USD',${startingBalance})
  on conflict(username) do nothing`;
const [customer] =
  await client`select id from clients where username='sim-client' and gateway_id=${gateway.id}`;
if (!customer) throw new Error("模拟客户网关不匹配");
const customerId = customer.id;

let device: WebSocket | undefined;
let state:
  | { accounts: { id: number; login_status: boolean; ready_status: boolean }[] }
  | undefined;
async function rpc(type: string, payload: Record<string, unknown> = {}) {
  const ws = device!;
  const request_id = crypto.randomUUID();
  const { promise, resolve, reject } =
    Promise.withResolvers<NonNullable<typeof state>>();
  function receive(event: MessageEvent) {
    const result = JSON.parse(event.data);
    if (result.request_id !== request_id) return;
    if (result.ok) resolve(result.data);
    else reject(new Error(result.error));
  }
  const close = () => reject(new Error("模拟设备连接已关闭"));
  ws.addEventListener("message", receive);
  ws.addEventListener("close", close);
  const timer = setTimeout(() => reject(new Error("模拟设备响应超时")), 5000);
  try {
    ws.send(JSON.stringify({ type, request_id, ...payload }));
    return await promise;
  } finally {
    clearTimeout(timer);
    ws.removeEventListener("message", receive);
    ws.removeEventListener("close", close);
  }
}
async function maintainDevice() {
  if (device?.readyState !== WebSocket.OPEN || !state) {
    device?.close();
    device = new WebSocket(
      new URL("/ws/client", base).href.replace(/^http/, "ws"),
    );
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("连接超时")), 5000);
      device!.onopen = () => {
        clearTimeout(timeout);
        resolve();
      };
      device!.onerror = () => {
        clearTimeout(timeout);
        reject(new Error("连接失败"));
      };
    });
    state = await rpc("auth", {
      username: "sim-client",
      password,
      device_uid: "simulation-1",
      device_name: "模拟核销设备",
      device_model: "WSS 联调客户端",
      ready: true,
    });
  }
  state = await rpc("heartbeat", { ping_ms: 1 });
  // After initialization the operator can pause or revoke this account in the GUI.
  if (!state?.accounts.length) {
    state = await rpc("account.authorize", { grant });
    await rpc("account.ready", { id: state!.accounts[0]!.id, ready: true });
  }
}
async function signed(path: string, body: Record<string, unknown>) {
  const time = String(Date.now());
  const res = await fetch(new URL(path, base), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-app-id": application.app_id,
      "x-timestamp": time,
      "x-signature": hmacSha256Hex(
        application.app_key,
        buildSignString("POST", path, { ...body, timestamp: time }),
      ),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  const result = (await res.json()) as { code: number; message: string };
  if (!res.ok || result.code !== 0)
    throw new Error("建单失败 " + result.message);
}
async function callback(order: {
  gateway_request_no: string;
  gateway_no: string;
  amount: number;
}) {
  const body = JSON.stringify({
    order_no: order.gateway_request_no,
    gateway_no: order.gateway_no,
    amount: order.amount,
    status: mockOutcome(order.gateway_request_no),
  });
  const res = await fetch(new URL("/api/gateway/orders", base), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-gateway-signature": hmacSha256Hex(callbackSecret!, body),
    },
    body,
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error("网关回调失败 HTTP " + res.status);
}
function loop(seconds: number, label: string, fn: () => Promise<void>) {
  void (async () => {
    while (true) {
      try {
        await fn();
      } catch (error) {
        console.error(new Date().toISOString(), label, String(error));
      }
      await Bun.sleep(seconds * 1000);
    }
  })();
}
await maintainDevice();
loop(10, "设备心跳", maintainDevice);
loop(6, "商户建单", async () => {
  await signed("/api/payment/orders", {
    product_code: "888",
    merchant_no: "SIM-" + crypto.randomUUID(),
    amount: [500, 1000, 1500, 2000][Math.floor(Math.random() * 4)]!,
    currency: "USD",
  });
});
loop(24, "商户代付", async () => {
  const [funds] =
    await client`select m.balance from merchants m join merchant_apps a on a.merchant_id=m.id where a.app_id=${application.app_id}`;
  if ((funds?.balance ?? 0) < 500) return;
  await signed("/api/payment/payouts", {
    product_code: "999",
    merchant_no: "SIM-PAYOUT-" + crypto.randomUUID(),
    amount: 300,
    currency: "USD",
    payload: {
      bank_code: "MOCK",
      bank_account: "00001234",
      account_name: "模拟收款人",
    },
  });
});
loop(4, "渠道回调", async () => {
  const rows = await client<
    { gateway_request_no: string; gateway_no: string; amount: number }[]
  >`select gateway_request_no,gateway_no,amount from orders
    where orders.merchant_no like 'SIM-%' and pay_status='processing' and gateway_no is not null
      and exists(select 1 from gateways g where g.id=orders.gateway_id and g.adapter_uri='mock'
        and g.adapter_config->>'simulateOutcomes'='true')
      and updated_at < now()-interval '8 seconds' order by id limit 50`;
  for (const row of rows) {
    await callback(row);
    if (Math.random() < 0.15) await callback(row);
  }
});
loop(10, "通知重试", async () => {
  await notifyService.retryPending(50);
  await retryUpstreamNotifications(50);
});
loop(30, "批量结算与统计", async () => {
  await expiryService.expireOverdue();
  const result = await settlementService.execute();
  await statsService.rebuild(Number(new Date().toISOString().slice(0, 10).replaceAll("-", "")));
  const [counts] =
    await client`select count(*) filter(where pay_status='paid')::int paid,
    count(*) filter(where pay_status='failed')::int failed,
    count(*) filter(where pay_status='processing')::int processing,
    count(*) filter(where settlement_status='success')::int settled
    from orders where gateway_id=${gateway.id}`;
  const [check] =
    await client`select c.balance,coalesce(sum(p.pay_amount) filter(where p.pay_status=1),0)::int as spent
    from clients c left join agent_pay_codes p on p.client_id=c.id where c.id=${customerId} group by c.id`;
  console.log(new Date().toISOString(), counts, {
    newlySettled: result.processed_orders,
    balance: check?.balance,
    spent: check?.spent,
  });
  if (check && check.balance + check.spent !== startingBalance)
    console.error("核销余额与已支付记录差额");
});
