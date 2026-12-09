import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { LEGAL_ENTITY_TYPE, type WalletEventType } from "./shared-enums";

/** 系统配置与字典 */
export const settings = pgTable(
  "settings",
  {
    id: serial("id").primaryKey(),
    key: varchar("key", { length: 255 }).notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    value: varchar("value", { length: 128 }).notNull(),
    remark: varchar("remark", { length: 64 }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("settings_key_uq").on(t.key)],
);

/** 商户 */
export const merchants = pgTable(
  "merchants",
  {
    id: serial("id").primaryKey(),
    username: varchar("username", { length: 64 }).notNull(),
    password: varchar("password", { length: 255 }).notNull(),
    full_name: varchar("full_name", { length: 128 }).notNull(),
    short_name: varchar("short_name", { length: 64 }).notNull(),
    legal_name: varchar("legal_name", { length: 64 }).notNull(),
    legal_phone: varchar("legal_phone", { length: 32 }).notNull(),
    legal_email: varchar("legal_email", { length: 128 }).notNull(),
    legal_idcard: varchar("legal_idcard", { length: 255 }).notNull(),
    legal_address: varchar("legal_address", { length: 255 }).notNull(),
    legal_license: varchar("legal_license", { length: 128 }),
    legal_entity_type: varchar("legal_entity_type", { length: 24 })
      .notNull()
      .$type<(typeof LEGAL_ENTITY_TYPE)[keyof typeof LEGAL_ENTITY_TYPE]>(),
    legal_idcard_photo: varchar("legal_idcard_photo", { length: 512 }),
    legal_license_photo: varchar("legal_license_photo", { length: 512 }),
    contract_agreed: boolean("contract_agreed").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("merchants_username_uq").on(t.username)],
);

/** 商户对接应用：每个应用独立密钥 */
export const merchant_apps = pgTable(
  "merchant_apps",
  {
    id: serial("id").primaryKey(),
    merchant_id: integer("merchant_id").notNull(),
    app_id: varchar("app_id", { length: 32 }).notNull(),
    /** 明文存储，仅限受控环境；禁止写入日志或接口输出 */
    app_key: varchar("app_key", { length: 255 }).notNull(),
    app_name: varchar("app_name", { length: 64 }).notNull(),
    remark: varchar("remark", { length: 255 }),
    notify_url: varchar("notify_url", { length: 512 }),
    /** CIDR 列表字符串，如 1.2.3.0/24；为空表示不限制 */
    allowed_ips: text("allowed_ips").array(),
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
    uniqueIndex("merchant_apps_app_id_uq").on(t.app_id),
    uniqueIndex("merchant_apps_merchant_app_uq").on(t.merchant_id, t.app_name),
  ],
);

/** 商户钱包：每个商户每个币种一条 */
export const merchant_wallets = pgTable(
  "merchant_wallets",
  {
    id: serial("id").primaryKey(),
    merchant_id: integer("merchant_id").notNull(),
    currency: varchar("currency", { length: 3 }).notNull(),
    /** 可用余额，分 */
    balance: integer("balance").notNull().default(0),
    /** 乐观锁版本号 */
    version: integer("version").notNull().default(0),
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
    uniqueIndex("merchant_wallets_merchant_currency_uq").on(
      t.merchant_id,
      t.currency,
    ),
  ],
);

/** 钱包流水：append-only，不做软删除 */
export const merchant_wallet_ledgers = pgTable(
  "merchant_wallet_ledgers",
  {
    id: serial("id").primaryKey(),
    merchant_id: integer("merchant_id").notNull(),
    merchant_wallet_id: integer("merchant_wallet_id").notNull(),
    event_type: varchar("event_type", { length: 16 })
      .notNull()
      .$type<WalletEventType>(),
    /** 变动金额，分：正数增加，负数扣减 */
    event_amount: integer("event_amount").notNull().default(0),
    balance_before: integer("balance_before").notNull().default(0),
    balance_after: integer("balance_after").notNull().default(0),
    wallet_version: integer("wallet_version").notNull().default(0),
    remark: varchar("remark", { length: 255 }).notNull(),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    index("wallet_ledgers_wallet_created_idx").on(
      t.merchant_wallet_id,
      t.created_at,
    ),
    index("wallet_ledgers_merchant_created_idx").on(
      t.merchant_id,
      t.created_at,
    ),
  ],
);
