import { z } from "zod";
import { env } from "#env";
import { verifySignature } from "#library/signature";
import { ClientServerError, createOrder, readOrder, ptcode } from "../../clients/client-server";
import {
  AdapterUnsupportedError,
  CallbackVerificationError,
  GatewayRejectedError,
  type PaymentAdapter,
  type PayinParams,
  type QueryResult,
} from "../types";

const config = z.strictObject({
  product_name: z.string().regex(/^[\w-]+$/),
  gatewayPayType: ptcode,
  extract_schema: z.boolean().default(false),
  timeout_ms: z.int().min(1000).max(60000).default(25000),
});
const callback = z.object({
  order_no: z.string().min(1),
  trade_no: z.string().min(1),
  sign: z.string().length(64),
  amount: z.int().positive(),
  status: z.literal("paid"),
  ptcode,
});

export class ClientServerAdapter implements PaymentAdapter {
  readonly uri = "client-server";
  private readonly options;

  constructor(input: Record<string, unknown>) {
    const options = config.parse(input);
    this.options = {
      ...options,
      extract_schema: options.gatewayPayType !== "cashier" && options.extract_schema,
    };
  }

  private check(row: Awaited<ReturnType<typeof readOrder>>) {
    if (row.product_name !== this.options.product_name || row.ptcode !== this.options.gatewayPayType)
      throw new Error("核销产品或支付方式不匹配");
  }

  async createPayin({ orderNo, amount, currency }: PayinParams) {
    if (currency !== "CNY") throw new GatewayRejectedError("核销服务仅支持人民币分");
    const { product_name, timeout_ms, extract_schema } = this.options;
    try {
      const row = await createOrder({
        product_name,
        extract_schema,
        timeout_ms,
        order_no: orderNo,
        amount,
        ptcode: this.options.gatewayPayType,
        notify_url: new URL("/api/callback", env.APP_URL).href,
      });
      this.check(row);
      const payUrl = (extract_schema && row.schema_url) || row.pay_url;
      if (row.order_no !== orderNo || row.amount !== amount || row.status === "expired" || !payUrl)
        throw new Error("核销建单响应不匹配");
      return { gatewayNo: row.trade_no, payUrl };
    } catch (error) {
      if (error instanceof ClientServerError && (error.accepted === false || error.status === 400))
        throw new GatewayRejectedError(error.message);
      throw error;
    }
  }

  async query(orderNo: string, remote = false): Promise<QueryResult> {
    const row = await readOrder(orderNo, remote).catch((err) => {
      if (!remote && err instanceof ClientServerError && err.status === 404 && err.reservationExpired)
        return null;
      throw err;
    });
    if (!row) return { status: "pending", reservationExpired: true };
    this.check(row);
    return {
      status: row.status === "paid" ? "paid" : "pending",
      gatewayNo: row.trade_no,
      amount: row.amount,
      paidAt: row.paid_at ? new Date(row.paid_at) : undefined,
      payUrl: (this.options.extract_schema && row.schema_url) || row.pay_url || undefined,
    };
  }

  async parseCallback(raw: string) {
    const result = callback.safeParse(JSON.parse(raw));
    const secret = env.CLIENT_SERVER_API_KEY;
    if (!result.success || !secret) throw new CallbackVerificationError("无效回调");
    const row = result.data;
    if (
      row.ptcode !== this.options.gatewayPayType ||
      !verifySignature(secret, row.order_no + ":" + row.trade_no, row.sign)
    )
      throw new CallbackVerificationError("回调验签失败");
    return { orderNo: row.order_no, gatewayNo: row.trade_no, amount: row.amount, status: row.status };
  }

  async createPayout(): Promise<never> {
    throw new AdapterUnsupportedError("payout");
  }
  async refund(): Promise<never> {
    throw new AdapterUnsupportedError("refund");
  }
}
