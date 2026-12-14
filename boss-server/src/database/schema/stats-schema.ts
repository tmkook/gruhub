import {
  index,
  integer,
  pgTable,
  serial,
  smallint,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";
import { DIRECTION, type Direction } from "./shared-enums";

/**
 * 商户日统计
 * 维度：商户 → 产品 → 通道 → 网关；NULL 表示不含该维度（上级汇总）
 */
export const merchant_daily_stats = pgTable(
  "merchant_daily_stats",
  {
    id: serial("id").primaryKey(),
    merchant_id: integer("merchant_id").notNull(),
    product_id: integer("main_channel_id"),
    channel_id: integer("sub_channel_id"),
    gateway_id: integer("gateway_id"),
    currency: varchar("currency", { length: 3 }).notNull(),
    direction: varchar("direction", { length: 24 })
      .notNull()
      .default(DIRECTION.PAYIN)
      .$type<Direction>(),
    order_count: integer("order_count").notNull().default(0),
    success_count: integer("success_count").notNull().default(0),
    /** 含退回 */
    failed_count: integer("failed_count").notNull().default(0),
    success_amount: integer("success_amount").notNull().default(0),
    failed_amount: integer("failed_amount").notNull().default(0),
    success_fee_amount: integer("success_fee_amount").notNull().default(0),
    failed_fee_amount: integer("failed_fee_amount").notNull().default(0),
    success_cost_amount: integer("success_cost_amount").notNull().default(0),
    failed_cost_amount: integer("failed_cost_amount").notNull().default(0),
    /** 成功率，bp（0-10000） */
    success_rate: smallint("success_rate").notNull().default(0),
    /** YYYYMMDD */
    stat_date: integer("stat_date").notNull(),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("merchant_stats_date_idx").on(t.merchant_id, t.stat_date),
    index("merchant_stats_dimensions_idx").on(
      t.product_id,
      t.channel_id,
      t.gateway_id,
    ),
  ],
);

/** 网关日统计 */
export const gateway_daily_stats = pgTable(
  "gateway_daily_stats",
  {
    id: serial("id").primaryKey(),
    gateway_id: integer("gateway_id").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    order_count: integer("order_count").notNull().default(0),
    success_count: integer("success_count").notNull().default(0),
    failed_count: integer("failed_count").notNull().default(0),
    success_amount: integer("success_amount").notNull().default(0),
    failed_amount: integer("failed_amount").notNull().default(0),
    success_fee_amount: integer("success_fee_amount").notNull().default(0),
    failed_fee_amount: integer("failed_fee_amount").notNull().default(0),
    success_cost_amount: integer("success_cost_amount").notNull().default(0),
    failed_cost_amount: integer("failed_cost_amount").notNull().default(0),
    success_rate: smallint("success_rate").notNull().default(0),
    stat_date: integer("stat_date").notNull(),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [index("gateway_stats_gateway_date_idx").on(t.gateway_id, t.stat_date)],
);
