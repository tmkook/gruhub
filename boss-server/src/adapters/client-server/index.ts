import { z } from "zod";
import { adapterConfig, compactConfig } from "./config";
import { env } from "#env";
import { verifySignature } from "#library/signature";
import { ClientServerError, createOrder, readOrder, ptcode } from "../../clients/client-server";
import {
  AdapterUnsupportedError,
  CallbackVerificationError,
  GatewayRejectedError,
  type AdapterDefinition,
  type PaymentAdapter,
  type PayinParams,
  type QueryResult,
} from "../types";

const callback = z.object({
  order_no: z.string().min(1),
  trade_no: z.string().min(1),
  sign: z.string().length(64),
  amount: z.int().positive(),
  status: z.literal("paid"),
  ptcode,
});

export const clientServer: AdapterDefinition = {
  uri: "client-server",
  create: (payType, input) => new ClientServerAdapter(payType, input),
  supports: g => g.direction === "payin" && g.currency === "CNY" && ptcode.safeParse(g.pay_type).success,
  callback: {
    inspect(raw) {
      const { order_no, trade_no, amount, status, ptcode } = JSON.parse(raw);
      return { orderNo: order_no, log: { order_no, trade_no, amount, status, ptcode } };
    },
    acknowledge: duplicate => ({ code: 0, message: "ok", data: { duplicate } }),
  },
};

export class ClientServerAdapter implements PaymentAdapter {
  readonly uri = "client-server";
  private readonly options;

  constructor(payType: string, input: Record<string, unknown>) {
    const channel = ptcode.safeParse(payType);
    if (!channel.success)
      throw new Error(`无效的支付方式 ${payType}`);
    const parsed = adapterConfig.safeParse(input);
    if (!parsed.success)
      throw new Error("核销配置无效，仅支持 product（产品名）、scheme（布尔值）、timeout（1000–60000 毫秒）");
    this.options = { ...parsed.data, channel: channel.data, scheme: channel.data !== "cashier" && parsed.data.scheme };
  }

  get config() {
    return compactConfig(this.options);
  }

  private check(row: Awaited<ReturnType<typeof readOrder>>) {
    if (row.product_name !== this.options.product || row.ptcode !== this.options.channel)
      throw new Error("核销产品或支付方式不匹配");
  }

  async createPayin({ orderNo, amount, currency }: PayinParams) {
    if (currency !== "CNY") throw new GatewayRejectedError("核销服务仅支持人民币分");
    const { product, timeout, scheme, channel } = this.options;
    try {
      const row = await createOrder({
        product_name: product,
        extract_schema: scheme,
        timeout_ms: timeout,
        order_no: orderNo,
        amount,
        ptcode: channel,
        notify_url: new URL("/api/callback", env.APP_URL).href,
      });
      this.check(row);
      const payUrl = (scheme && row.schema_url) || row.pay_url;
      if (row.order_no !== orderNo || row.amount !== amount || row.status === "expired" || !payUrl)
        throw new Error("核销建单响应不匹配");
      return { gatewayNo: row.trade_no, payUrl };
    } catch (error) {
      if (error instanceof ClientServerError && (error.accepted === false || error.status === 400))
        throw new GatewayRejectedError(error.message);
      throw error;
    }
  }

  async query(orderNo: string): Promise<QueryResult> {
    const row = await readOrder(orderNo);
    this.check(row);
    return {
      status: row.status === "paid" ? "paid" : "pending",
      gatewayNo: row.trade_no,
      amount: row.amount,
      paidAt: row.paid_at ? new Date(row.paid_at) : undefined,
      payUrl: (this.options.scheme && row.schema_url) || row.pay_url || undefined,
    };
  }

  async parseCallback(raw: string) {
    const result = callback.safeParse(JSON.parse(raw));
    const secret = env.CLIENT_SERVER_API_KEY;
    if (!result.success || !secret) throw new CallbackVerificationError("无效回调");
    const row = result.data;
    if (
      row.ptcode !== this.options.channel ||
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
