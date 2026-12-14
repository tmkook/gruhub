export class OrderDuplicateError extends Error {
  constructor(merchantNo: string) {
    super(`Order ${merchantNo} already exists`);
    this.name = "OrderDuplicateError";
  }
}

export class GatewayCallFailedError extends Error {
  constructor(orderNo: string, cause: unknown) {
    super(`Gateway call failed for ${orderNo}: ${String(cause)}`);
    this.name = "GatewayCallFailedError";
  }
}

/** 回调报文无法定位订单 */
export class CallbackPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallbackPayloadError";
  }
}

/** 回调指向的订单不存在 */
export class CallbackOrderNotFoundError extends Error {
  constructor(orderNo: string) {
    super(`Order ${orderNo} not found for callback`);
    this.name = "CallbackOrderNotFoundError";
  }
}

/** 订单状态不允许当前操作 */
export class OrderStateError extends Error {
  constructor(orderId: number, reason: string) {
    super(`Order ${orderId}: ${reason}`);
    this.name = "OrderStateError";
  }
}

/** 代付可用额度不足 */
export class InsufficientPayoutBalanceError extends Error {
  constructor(
    public readonly available: number,
    public readonly required: number,
  ) {
    super(`Payout balance ${available} < required ${required}`);
    this.name = "InsufficientPayoutBalanceError";
  }
}
