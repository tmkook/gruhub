export interface PayinParams {
  orderId?: number;
  gatewayId?: number;
  payload?: Record<string, unknown>;
  orderNo: string;
  merchantNo: string;
  amount: number;
  currency: string;
  notifyUrl?: string | null;
  subject?: string;
}

export interface PayinResult {
  gatewayNo: string;
  payUrl: string;
  raw?: unknown;
}

export interface PayoutParams {
  orderNo: string;
  merchantNo: string;
  amount: number;
  currency: string;
  notifyUrl?: string | null;
  subject?: string;
  /** 收款方信息（如银行转账要素），由商户 payload 透传 */
  payload?: Record<string, unknown>;
}

export interface PayoutResult {
  gatewayNo: string;
  raw?: unknown;
}

/** 上游回调可驱动的订单状态 */
export type GatewayCallbackStatus =
  | "paid"
  | "failed"
  | "returned"
  | "expired"
  | "processing"
  | "unknown";

export interface CallbackEvent {
  orderNo: string;
  gatewayNo?: string;
  status: GatewayCallbackStatus;
  amount?: number;
  paidAt?: Date;
  raw?: unknown;
}

export type GatewayQueryStatus =
  | "pending"
  | "paid"
  | "failed"
  | "returned"
  | "unknown";

export interface QueryResult {
  status: GatewayQueryStatus;
  gatewayNo?: string;
  paidAt?: Date;
  raw?: unknown;
}

export interface RefundParams {
  orderNo: string;
  gatewayNo?: string | null;
  amount: number;
  currency: string;
}

export interface RefundResult {
  refundNo: string;
  raw?: unknown;
}

/** 上游网关适配器统一接口 */
export interface GatewayAdapter {
  /** 仅接收渠道正式授权凭据。明确无效返回 null，传输失败抛错。 */
  getUserInfo?(grant: string): Promise<{ externalId: string; nickname: string; balance: number } | null>;
  createPreorder?(input: { signal: AbortSignal; requestId: string; deviceId: number; accountId: number; amount: number; currency: string }):
    Promise<{ payUrl: string; expiresAt: Date; payParams?: Record<string, unknown> }>;
  readonly uri: string;
  createPayin(params: PayinParams): Promise<PayinResult>;
  createPayout(params: PayoutParams): Promise<PayoutResult>;
  query(orderNo: string): Promise<QueryResult>;
  refund(params: RefundParams): Promise<RefundResult>;
  /** 验收上游回调并解析为统一事件；验签失败抛 CallbackVerificationError */
  parseCallback(
    raw: string,
    headers: Record<string, string>,
  ): Promise<CallbackEvent>;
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
