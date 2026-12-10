import { merchants } from "./core-schema";
import {
  boolean,
  text,
  integer,
  jsonb,
  pgTable,
  serial,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { DIRECTION, ROUTING_STRATEGY } from "./shared-enums";

/** 支付接口（网关适配器注册表）：uri 与 gateways.adapter_uri 对应 */
export const payment_interfaces = pgTable(
  "payment_interfaces",
  {
    id: serial("id").primaryKey(),
    uri: varchar("uri", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    description: varchar("description", { length: 255 }).notNull().default(""),
    /** 随代码内置的适配器 */
    builtin: boolean("builtin").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("payment_interfaces_uri_uq").on(t.uri)],
);

/** 产品：面向商户的业务入口 */
export const products = pgTable(
  "main_channels",
  {
    id: serial("id").primaryKey(),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 128 }).notNull(),
    remark: varchar("remark", { length: 255 }),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("products_code_uq").on(t.code)],
);

/** 通道：聚合一类网关 */
export const channels = pgTable("sub_channels", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),
  remark: varchar("remark", { length: 255 }),
  enabled: boolean("enabled").notNull().default(true),
  created_at: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  deleted_at: timestamp("deleted_at", { withTimezone: true }),
});

/** 网关：对接上游渠道的执行单元，一个网关只服务一个方向 */
export const gateways = pgTable("gateways", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 128 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  direction: varchar("direction", { length: 24 })
    .notNull()
    .default(DIRECTION.PAYIN),
  pay_type: varchar("pay_type", { length: 32 }).notNull().default("other"),
  /** 上游成本费率，bp（1bp = 0.01%） */
  fee_rate: integer("fee_rate").notNull().default(0),
  /** 上游固定成本，分 */
  fee_fixed: integer("fee_fixed").notNull().default(0),
  icon_url: varchar("icon_url", { length: 128 }),
  adapter_uri: varchar("adapter_uri", { length: 256 }).notNull(),
  adapter_config: jsonb("adapter_config")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  remark: varchar("remark", { length: 255 }),
  enabled: boolean("enabled").notNull().default(true),
  created_at: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  deleted_at: timestamp("deleted_at", { withTimezone: true }),
});

/** 商户产品：授权 + 商户费率 */
export const merchant_products = pgTable(
  "merchant_main_channels",
  {
    id: serial("id").primaryKey(),
    merchant_id: integer("merchant_id").notNull().references(() => merchants.id, { onDelete: "cascade" }),
    product_id: integer("main_channel_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    /** 商户费率，bp */
    fee_rate: integer("fee_rate").notNull().default(0),
    /** 商户固定费，分 */
    fee_fixed: integer("fee_fixed").notNull().default(0),
    direction: varchar("direction", { length: 24 })
      .notNull()
      .default(DIRECTION.PAYIN),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("merchant_products_uq").on(
      t.merchant_id,
      t.product_id,
      t.direction,
    ),
  ],
);

/** 产品通道：通道优先级、权重、网关排序策略 */
export const product_channels = pgTable(
  "main_sub_channels",
  {
    id: serial("id").primaryKey(),
    product_id: integer("main_channel_id").notNull().references(() => products.id, { onDelete: "cascade" }),
    channel_id: integer("sub_channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
    strategy: varchar("strategy", { length: 24 })
      .notNull()
      .default(ROUTING_STRATEGY.QUALITY)
      .$type<(typeof ROUTING_STRATEGY)[keyof typeof ROUTING_STRATEGY]>(),
    priority: integer("priority").notNull().default(1),
    weight: integer("weight").notNull().default(1),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("product_channels_uq").on(t.product_id, t.channel_id)],
);

/** 通道网关：金额过滤、优先级、权重 */
export const channel_gateways = pgTable(
  "sub_channel_gateways",
  {
    id: serial("id").primaryKey(),
    channel_id: integer("sub_channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
    gateway_id: integer("gateway_id").notNull().references(() => gateways.id, { onDelete: "cascade" }),
    min_amount: integer("min_amount").notNull().default(0),
    /** 0 表示不限 */
    max_amount: integer("max_amount").notNull().default(0),
    /** 非空时优先于 min/max */
    allowed_amount: integer("allowed_amount").array(),
    priority: integer("priority").notNull().default(1),
    weight: integer("weight").notNull().default(1),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("channel_gateways_uq").on(t.channel_id, t.gateway_id)],
);

function agentFields() {
  return {
    id: serial("id").primaryKey(),
    gateway_id: integer("gateway_id").notNull().references(() => gateways.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  };
}

export const agents = pgTable("agents", {
  ...agentFields(),
  nickname: varchar("nickname", { length: 64 }).notNull(),
  balance: integer("balance").notNull().default(0),
  currency: varchar("currency", { length: 3 }).notNull(),
  min_amount: integer("min_amount").notNull().default(0),
  max_amount: integer("max_amount").notNull().default(0),
  daily_limit: integer("daily_limit").notNull().default(0),
});

export const agent_proxies = pgTable("agent_proxies", {
  ...agentFields(),
  agent_id: integer("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  device_name: varchar("device_name", { length: 64 }).notNull(),
  device_model: varchar("device_model", { length: 64 }).notNull(),
  ping_ms: integer("ping_ms").notNull().default(0),
  priority: integer("priority").notNull().default(0),
  weight: integer("weight").notNull().default(0),
  region: varchar("region", { length: 3 }).notNull(),
  city: varchar("city", { length: 64 }).notNull(),
  online_status: boolean("online_status").notNull().default(false),
  ready_status: boolean("ready_status").notNull().default(false),
});

export const agent_accounts = pgTable("agent_accounts", {
  ...agentFields(),
  agent_id: integer("agent_id").notNull().references(() => agents.id, { onDelete: "cascade" }),
  proxy_id: integer("proxy_id").notNull().references(() => agent_proxies.id, { onDelete: "cascade" }),
  nickname: varchar("nickname", { length: 64 }).notNull(),
  avatar: integer("avatar").notNull().default(0),
  balance: integer("balance").notNull().default(0),
  cookie: text("cookie").notNull(),
  extra: text("extra").notNull(),
  priority: integer("priority").notNull().default(0),
  weight: integer("weight").notNull().default(0),
});
