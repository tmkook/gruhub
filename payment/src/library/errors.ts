/**
 * 错误体系
 *
 * - AppError：可映射为对外业务错误码，HTTP 状态码统一 200（见 naming-conventions.md）
 * - 领域错误（modules / services 内部）：继承 Error，由 Handler 映射为 AppError
 */
export class AppError extends Error {
  constructor(
    /** 业务错误码，见 merchant-docking.md 错误码表 */
    public readonly code: number,
    /** 机器可读的错误标识，如 PARAM_ERROR */
    public readonly message: string,
    /** 可选：字段级明细 */
    public readonly detail?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** 200 40010 */
export class ValidationError extends AppError {
  constructor(detail?: unknown, message = "PARAM_ERROR") {
    super(40010, message, detail);
  }
}

/** 200 40001 */
export class InvalidSignatureError extends AppError {
  constructor(detail?: unknown) {
    super(40001, "INVALID_SIGNATURE", detail);
  }
}

/** 200 40002 */
export class InvalidTimestampError extends AppError {
  constructor() {
    super(40002, "INVALID_TIMESTAMP");
  }
}

/** 200 40004 */
export class UnauthorizedError extends AppError {
  constructor(message = "INVALID_APP") {
    super(40004, message);
  }
}

/** 200 40005 */
export class IpNotAllowedError extends AppError {
  constructor() {
    super(40005, "IP_NOT_ALLOWED");
  }
}

/** 200 40201 */
export class ProductNotAvailableError extends AppError {
  constructor(detail?: unknown) {
    super(40201, "PRODUCT_NOT_AVAILABLE", detail);
  }
}

/** 200 40202 */
export class InsufficientBalanceError extends AppError {
  constructor(detail?: unknown) {
    super(40202, "INSUFFICIENT_BALANCE", detail);
  }
}

/** 200 40101 */
export class OrderNotFoundError extends AppError {
  constructor() {
    super(40101, "ORDER_NOT_FOUND");
  }
}

/** 200 50001 */
export class GatewayUnavailableError extends AppError {
  constructor(detail?: unknown) {
    super(50001, "GATEWAY_UNAVAILABLE", detail);
  }
}
