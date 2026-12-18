import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "#env";
import {
  AdapterUnsupportedError, CallbackVerificationError, GatewayRejectedError,
  type AdapterDefinition, type PaymentAdapter, type PayinParams, type QueryResult, type CallbackEvent,
} from "../types";

const config = z.strictObject({
  key: z.string().trim().min(1),
  secret: z.string().trim().min(1),
  channel: z.string().trim().min(1).max(128).default("8008"),
});
type Config = z.infer<typeof config>;

function parseConfig(input: Record<string, unknown>) {
  const parsed = config.safeParse(input);
  if (!parsed.success) throw new Error("pgpay 配置需填写 key、secret，可选 channel（默认 8008）");
  return parsed.data;
}
const response = z.object({ Code: z.int(), Data: z.unknown() });
const created = z.object({
  OrderNo: z.string().min(1).max(128),
  MerchantOrderNo: z.string(),
  PayeeInfo: z.object({ Type: z.literal("DirectUrl"), CashUrl: z.url({ protocol: /^https?$/ }) }),
});

export function signPgpay(fields: Record<string, unknown>, secret: string) {
  const text = Object.keys(fields).sort()
    .filter(k => k !== "Sign" && fields[k] != null && fields[k] !== "")
    .map(k => k + "=" + fields[k]).join("&");
  return createHash("md5").update(text + "&SecretKey=" + secret).digest("hex");
}

function cents(value: unknown) {
  if (typeof value !== "string" || !/^\d+(?:\.\d{1,2})?$/.test(value))
    throw new Error("pgpay 金额格式错误");
  const [whole, fraction = ""] = value.split(".");
  const amount = Number(whole + fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(amount)) throw new Error("pgpay 金额超限");
  return amount;
}

async function post({ key, secret }: Config, path: "submit" | "queryorder" | "querybalance", params: Record<string, string>) {
  const fields = { ...params, AccessKey: key, Timestamp: Math.floor(Date.now() / 1000) };
  const res = await fetch("https://merchant.shunfengzhifu.xyz/api/payv2/" + path, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(path === "submit" ? 15000 : 4500),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...fields, Sign: signPgpay(fields, secret) }),
  });
  if (!res.ok) throw new Error("pgpay HTTP " + res.status);
  const result = response.safeParse(await res.json());
  if (!result.success) throw new Error("pgpay 响应格式错误");
  const { Code, Data } = result.data;
  if (Code !== 0) {
    const message = "pgpay " + path + " 返回 " + Code;
    // -2 也可能是订单号冲突，不能当作未受理后切换网关。
    if (path === "submit" && [-3, -4, -5, -6, -9, -51].includes(Code))
      throw new GatewayRejectedError(message);
    throw new Error(message);
  }
  return Data;
}

export const pgpay: AdapterDefinition = {
  uri: "pgpay",
  create: (_, config) => new PgpayAdapter(config),
  supports: g => g.direction === "payin" && g.currency === "CNY",
  manualSync: true,
  credentialFields: ["key", "secret"],
  async balance(input) {
    const data = await post(parseConfig(input), "querybalance", {});
    return cents(z.object({ Balance: z.string() }).parse(data).Balance);
  },
  callback: {
    inspect(raw) {
      const { OrderNo, Amount, Status } = JSON.parse(raw);
      return { orderNo: OrderNo, log: { OrderNo, Amount, Status } };
    },
    acknowledge: () => "ok",
  },
};

class PgpayAdapter implements PaymentAdapter {
  readonly uri = "pgpay";
  readonly config: Config;

  constructor(input: Record<string, unknown>) {
    this.config = parseConfig(input);
  }

  async createPayin({ orderNo, amount, currency }: PayinParams) {
    if (currency !== "CNY" || !Number.isSafeInteger(amount) || amount <= 0 || !/^[\w-]+$/.test(orderNo))
      throw new GatewayRejectedError("pgpay 仅支持合法订单号和人民币正整数分");
    const result = created.safeParse(await post(this.config, "submit", {
      OrderNo: orderNo, PayChannelId: this.config.channel,
      Amount: Math.trunc(amount / 100) + "." + String(amount % 100).padStart(2, "0"),
      CallbackUrl: new URL("/api/callback/pgpay", env.APP_URL).href,
    }));
    if (!result.success || result.data.MerchantOrderNo !== orderNo) throw new Error("pgpay 下单响应无效");
    return { gatewayNo: result.data.OrderNo, payUrl: result.data.PayeeInfo.CashUrl };
  }

  async query(orderNo: string): Promise<QueryResult> {
    const result = z.object({ Status: z.union([z.string(), z.int()]), Amount: z.string() })
      .safeParse(await post(this.config, "queryorder", { OrderNo: orderNo }));
    if (!result.success) throw new Error("pgpay 查单响应无效");
    const statuses: Record<string, QueryResult["status"]> = {
      "1": "pending", "2": "pending", "4": "paid", "8": "failed", "16": "reversed",
    };
    const code = String(result.data.Status);
    return { status: Object.hasOwn(statuses, code) ? statuses[code]! : "unknown", amount: cents(result.data.Amount) };
  }

  async parseCallback(raw: string): Promise<CallbackEvent> {
    const { key, secret } = this.config;
    try {
      // 保留数字原文，避免 100.00 在验签前变成 100。
      const fields = JSON.parse(raw, (_key: string, value: unknown, ctx?: { source?: string }) =>
        typeof value === "number" ? ctx?.source : value);
      const body = z.object({
        AccessKey: z.literal(key), Timestamp: z.string().regex(/^\d{10}$/),
        OrderNo: z.string().regex(/^[\w-]+$/), Status: z.enum(["4", "16"]),
        Amount: z.string(), Sign: z.string().regex(/^[a-f0-9]{32}$/),
      }).catchall(z.union([z.string(), z.boolean(), z.null()])).parse(fields);
      if (!timingSafeEqual(Buffer.from(body.Sign), Buffer.from(signPgpay(body, secret)))) throw new Error();
      return { orderNo: body.OrderNo, amount: cents(body.Amount), status: body.Status === "4" ? "paid" : "reversed" };
    } catch {
      throw new CallbackVerificationError("pgpay 回调格式或签名无效");
    }
  }

  async createPayout(): Promise<never> { throw new AdapterUnsupportedError("payout"); }
  async refund(): Promise<never> { throw new AdapterUnsupportedError("refund"); }
}
