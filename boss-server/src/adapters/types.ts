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
  "paid" | "failed" | "returned" | "expired" | "processing" | "unknown";

export interface CallbackEvent {
  orderNo: string;
  gatewayNo?: string;
  status: GatewayCallbackStatus;
  amount?: number;
  paidAt?: Date;
}

export type GatewayQueryStatus = "pending" | "paid" | "failed" | "returned" | "unknown";

export interface QueryResult {
  reservationExpired?: boolean;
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

/** 上游网关适配器统一接口 */
export interface PaymentAdapter {
  readonly uri: string;
  createPayin(params: PayinParams): Promise<PayinResult>;
  createPayout(params: PayoutParams): Promise<PayoutResult>;
  query(orderNo: string, remote?: boolean): Promise<QueryResult>;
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
