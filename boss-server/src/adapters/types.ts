const payTypeLabels = {
  bank: "网银",
  wechat: "微信",
  alipay: "支付宝",
  cashier: "收银台",
  card: "银行卡",
  unionpay: "云闪付",
  transfer: "转账汇款",
  crypto: "数字货币",
  other: "其他方式",
  wallet: "电子钱包",
  ecny: "数字人民币",
};

type PayType = keyof typeof payTypeLabels;
export const gatewayPayTypes = Object.keys(payTypeLabels) as PayType[];

export function payTypeLabel(type: string) {
  return Object.hasOwn(payTypeLabels, type) ? payTypeLabels[type as PayType] : type;
}

export interface PayinParams {
  orderNo: string;
  amount: number;
  currency: string;
}

export interface PayinResult {
  gatewayNo: string;
  payUrl: string;
}

export interface PayoutParams {
  orderNo: string;
  merchantNo: string;
  amount: number;
  currency: string;
  /** 收款方下单参数（如银行转账要素） */
  payload?: Record<string, unknown>;
}

export interface PayoutResult {
  gatewayNo: string;
}

/** 上游回调可驱动的订单状态 */
export type GatewayCallbackStatus =
  "paid" | "failed" | "returned" | "reversed" | "expired" | "processing" | "unknown";

export interface CallbackEvent {
  orderNo: string;
  gatewayNo?: string;
  status: GatewayCallbackStatus;
  amount?: number;
  paidAt?: Date;
}

export type GatewayQueryStatus = "pending" | "paid" | "failed" | "returned" | "reversed" | "unknown";

export interface QueryResult {
  amount?: number;
  payUrl?: string;
  status: GatewayQueryStatus;
  gatewayNo?: string;
  paidAt?: Date;
}

export interface RefundParams {
  orderNo: string;
  gatewayNo?: string | null;
  amount: number;
  currency: string;
}

export interface RefundResult {
  refundNo: string;
}

export interface AdapterDefinition {
  uri: string;
  create(payType: string, config: Record<string, unknown>): PaymentAdapter;
  supports(gateway: { currency: string; direction: string; pay_type: string }): boolean;
  balance?(config: Record<string, unknown>): Promise<number>;
  manualSync?: boolean;
  credentialFields?: readonly string[];
  callback: {
    inspect(raw: string): { orderNo: unknown; log: Record<string, unknown> };
    acknowledge(duplicate: boolean): string | Record<string, unknown>;
  };
}

/** 上游网关适配器统一接口 */
export interface PaymentAdapter {
  readonly uri: string;
  readonly config: Record<string, unknown>;
  createPayin(params: PayinParams): Promise<PayinResult>;
  createPayout(params: PayoutParams): Promise<PayoutResult>;
  query(orderNo: string): Promise<QueryResult>;
  refund(params: RefundParams): Promise<RefundResult>;
  /** 验收上游回调并解析为统一事件；验签失败抛 CallbackVerificationError */
  parseCallback(raw: string, headers: Record<string, string>): Promise<CallbackEvent>;
}

/** 上游回调验签/报文解析失败 */
export class CallbackVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallbackVerificationError";
  }
}

/** 适配器不支持的操作 */
export class AdapterUnsupportedError extends Error {
  constructor(operation: string) {
    super(`Adapter does not support: ${operation}`);
    this.name = "AdapterUnsupportedError";
  }
}

/** 上游明确拒绝，确认没有受理该请求。 */
export class GatewayRejectedError extends Error {}
