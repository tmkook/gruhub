/** 支付方向 */
export const DIRECTION = {
  PAYIN: "payin",
  PAYOUT: "payout",
} as const;
export type Direction = (typeof DIRECTION)[keyof typeof DIRECTION];

/** 订单支付状态（详见 docs/system-standard/system-overview.md 订单生命周期） */
export const PAY_STATUS = {
  PENDING: "pending",
  PROCESSING: "processing",
  EXPIRED: "expired",
  PAID: "paid",
  FAILED: "failed",
  RETURNED: "returned",
  REVERSED: "reversed",
  CLOSED: "closed",
} as const;
export type PayStatus = (typeof PAY_STATUS)[keyof typeof PAY_STATUS];

/** 结算状态 */
export const SETTLEMENT_STATUS = {
  PENDING: "pending",
  PROCESSING: "processing",
  SUCCESS: "success",
  FAILED: "failed",
} as const;
export type SettlementStatus =
  (typeof SETTLEMENT_STATUS)[keyof typeof SETTLEMENT_STATUS];

/** 商户通知状态 */
export const NOTIFY_STATUS = {
  PENDING: "pending",
  SUCCESS: "success",
  FAILED: "failed",
} as const;
export type NotifyStatus = (typeof NOTIFY_STATUS)[keyof typeof NOTIFY_STATUS];

/** 网关排序策略 */
export const ROUTING_STRATEGY = {
  QUALITY: "quality",
  SPEED: "speed",
  FEE: "fee",
  IDLE: "idle",
  EVEN: "even",
} as const;
export type RoutingStrategy =
  (typeof ROUTING_STRATEGY)[keyof typeof ROUTING_STRATEGY];

/** 商户主体类型 */
export const LEGAL_ENTITY_TYPE = {
  COMPANY: "company",
  PERSONAL: "personal",
  INDIVIDUAL: "individual",
} as const;
export type LegalEntityType =
  (typeof LEGAL_ENTITY_TYPE)[keyof typeof LEGAL_ENTITY_TYPE];

/** 钱包流水事件类型 */
export const WALLET_EVENT_TYPE = {
  DEPOSIT: "deposit",
  SETTLEMENT: "settlement",
  REVERSAL: "reversal",
  ADJUSTMENT: "adjustment",
} as const;
export type WalletEventType =
  (typeof WALLET_EVENT_TYPE)[keyof typeof WALLET_EVENT_TYPE];

/** 订单请求日志类型 */
export const LOG_TYPE = {
  CALLBACK: "callback",
  NOTIFY: "notify",
} as const;
export type LogType = (typeof LOG_TYPE)[keyof typeof LOG_TYPE];

/** 订单请求日志结果 */
export const LOG_RESULT = {
  SUCCESS: "success",
  FAILED: "failed",
  DUPLICATE: "duplicate",
} as const;
export type LogResult = (typeof LOG_RESULT)[keyof typeof LOG_RESULT];
