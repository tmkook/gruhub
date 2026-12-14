import { z } from "zod";
import { env } from "#env";

const envelope = z.object({
  reservation_expired: z.boolean().optional(),
  accepted: z.boolean().optional(),
  code: z.number(),
  message: z.string(),
  data: z.unknown(),
  total: z.int().nonnegative().optional(),
});

export class ClientServerError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly accepted?: boolean,
    readonly reservationExpired?: boolean,
  ) {
    super(message);
  }
}

export function segment(value: string) {
  if (!value || value === "." || value === "..") throw new Error("无效资源标识");
  return encodeURIComponent(value);
}

export function clientServer(key: string | undefined) {
  return async (path: string, method = "GET", body?: unknown, timeout = 10000) => {
    if (!key) throw new Error("未配置核销服务凭证");
    const response = await fetch(env.CLIENT_SERVER_URL.replace(/\/$/, "") + path, {
      method,
      signal: AbortSignal.timeout(timeout),
      redirect: "error",
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const result = envelope.parse(await response.json());
    if (!response.ok || result.code !== 0)
      throw new ClientServerError(
        response.status,
        result.message,
        result.accepted,
        result.reservation_expired,
      );
    return result;
  };
}

export function matchingPayTypes(type: string) {
  if (type === "wechat" || type === "wx") return ["wechat", "wx"];
  if (type === "cashier" || type === "qrcode") return ["cashier", "qrcode"];
  return [type];
}

export const ptcode = z.enum(["cashier", "wechat", "alipay"]);
const order = z.object({
  order_no: z.string().min(1),
  trade_no: z.string().min(1),
  amount: z.int().positive(),
  product_name: z.string(),
  ptcode,
  pay_url: z.string().nullish(),
  schema_url: z.string().nullish(),
  status: z.enum(["pending", "paid", "expired"]),
  paid_at: z.int().positive().nullish(),
});

const request = clientServer(env.CLIENT_SERVER_API_KEY);

export async function readOrder(no: string, remote = false) {
  const path = "/api/order/" + segment(no);
  const result = remote ? await request(path + "/query", "POST", {}, 25000) : await request(path);
  const row = remote ? z.object({ order }).parse(result.data).order : order.parse(result.data);
  if (row.order_no !== no) throw new Error("核销订单号不匹配");
  return row;
}

export async function createOrder(input: {
  order_no: string;
  product_name: string;
  amount: number;
  ptcode: z.infer<typeof ptcode>;
  timeout_ms: number;
  extract_schema: boolean;
  notify_url: string;
}) {
  try {
    return order.parse((await request("/api/order", "POST", input, input.timeout_ms + 5000)).data);
  } catch (err) {
    if (
      err instanceof ClientServerError &&
      (err.accepted === false || (err.status !== 409 && err.status < 500))
    )
      throw err;
    // 超时与重复受理只能按原请求号恢复，不能再次发起支付。
    return readOrder(input.order_no).catch((cause) => {
      throw new Error("建单结果待确认", { cause });
    });
  }
}
