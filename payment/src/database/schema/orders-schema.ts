import { merchants } from "./core-schema";
import { agent_accounts, agent_proxies, agents, channels, gateways, products } from "./routing-schema";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import {
  DIRECTION,
  NOTIFY_STATUS,
  PAY_STATUS,
  SETTLEMENT_STATUS,
  type LogResult,
  type LogType,
} from "./shared-enums";

/** 订单：代收 / 代付 */
export const orders = pgTable(
  "orders",
  {
    id: serial("id").primaryKey(),
    merchant_id: integer("merchant_id").notNull().references(() => merchants.id, { onDelete: "cascade" }),
    /** 下单应用：通知签名与回调地址按应用定位 */
    app_id: varchar("app_id", { length: 32 }),
    product_id: integer("main_channel_id").references(() => products.id, { onDelete: "cascade" }),
    channel_id: integer("sub_channel_id").references(() => channels.id, { onDelete: "cascade" }),
    gateway_id: integer("gateway_id").references(() => gateways.id, { onDelete: "cascade" }),
    /** 商户订单号，同一商户下唯一 */
    merchant_no: varchar("merchant_no", { length: 64 }).notNull(),
    /** 上游网关订单号 */
    gateway_request_no: varchar("gateway_request_no", { length: 64 }),
    gateway_no: varchar("gateway_no", { length: 128 }),
    /** 系统订单号，全局唯一 */
    order_no: varchar("order_no", { length: 64 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    /** 订单金额，分 */
    amount: integer("amount").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    extra: jsonb("extra").$type<Record<string, unknown>>(),
    notify_url: text("notify_url"),
    notify_count: integer("notify_count").notNull().default(0),
    notify_status: varchar("notify_status", { length: 24 })
      .notNull()
      .default(NOTIFY_STATUS.PENDING),
    pay_url: text("pay_url"),
    pay_type: varchar("pay_type", { length: 32 }).notNull().default("other"),
    pay_status: varchar("pay_status", { length: 24 })
      .notNull()
      .default(PAY_STATUS.PENDING),
    direction: varchar("direction", { length: 24 }).notNull().default(DIRECTION.PAYIN),
    /** 商户费率快照，bp */
    fee_rate: integer("fee_rate").notNull().default(0),
    fee_fixed: integer("fee_fixed").notNull().default(0),
    /** 商户手续费，分 */
    fee_amount: integer("fee_amount").notNull().default(0),
    /** 上游成本费率快照，bp */
    cost_rate: integer("cost_rate").notNull().default(0),
    cost_fixed: integer("cost_fixed").notNull().default(0),
    /** 上游成本，分 */
    cost_amount: integer("cost_amount").notNull().default(0),
    /** 平台利润 = fee_amount - cost_amount */
    profit_amount: integer("profit_amount").notNull().default(0),
    /** 结算金额：代收 amount - fee；代付 amount + fee */
    settlement_amount: integer("settlement_amount").notNull().default(0),
    settlement_status: varchar("settlement_status", { length: 24 })
      .notNull()
      .default(SETTLEMENT_STATUS.PENDING),
    paid_at: timestamp("paid_at", { withTimezone: true }),
    failed_at: timestamp("failed_at", { withTimezone: true }),
    settlement_at: timestamp("settlement_at", { withTimezone: true }),
    expires_at: timestamp("expires_at", { withTimezone: true }),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("orders_gateway_request_no_uq").on(t.gateway_request_no),
    uniqueIndex("orders_order_no_uq").on(t.order_no),
    uniqueIndex("orders_merchant_no_uq").on(t.merchant_id, t.merchant_no),
  ],
);

export type Order = typeof orders.$inferSelect;
export type NewOrder = typeof orders.$inferInsert;
export type OrderColumn = AnyPgColumn;

/** 上游回调与商户通知的请求/响应日志：append-only */
export const order_request_logs = pgTable(
  "order_request_logs",
  {
    id: serial("id").primaryKey(),
    order_id: integer("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
    order_no: varchar("order_no", { length: 64 }).notNull(),
    log_type: varchar("log_type", { length: 24 }).notNull().$type<LogType>(),
    request_url: text("request_url").notNull(),
    request_body: text("request_body").notNull(),
    response_code: integer("response_code"),
    response_body: text("response_body"),
    duration_ms: integer("duration_ms"),
    result: varchar("result", { length: 24 }).notNull().$type<LogResult>(),
    error: varchar("error", { length: 255 }),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("request_logs_order_id_idx").on(t.order_id),
    index("request_logs_order_no_idx").on(t.order_no),
  ],
);

export const agent_pay_codes = pgTable("agent_pay_codes", {
  id: serial("id").primaryKey(),
  gateway_id: integer("gateway_id").notNull().references(() => gateways.id, { onDelete: "cascade" }),
  account_id: integer("account_id").notNull().references(() => agent_accounts.id, { onDelete: "cascade" }),
  agent_id: integer("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  proxy_id: integer("proxy_id").notNull().references(() => agent_proxies.id, { onDelete: "cascade" }),
  order_id: integer("order_id").unique().references(() => orders.id, { onDelete: "cascade" }),
  pay_url: text("pay_url").notNull(),
  pay_params: text("pay_params").notNull(),
  pay_query: text("pay_query").notNull(),
  pay_amount: integer("pay_amount").notNull(),
  pay_expires: integer("pay_expires").notNull(),
  pay_status: boolean("pay_status").notNull().default(false),
  enabled: boolean("enabled").notNull().default(true),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deleted_at: timestamp("deleted_at", { withTimezone: true }),
});
