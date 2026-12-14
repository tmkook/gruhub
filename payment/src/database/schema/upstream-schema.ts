import { sql } from "drizzle-orm";
import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  unique,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";
import { gateways } from "./routing-schema";
import { orders } from "./orders-schema";

const time = (name: string) => timestamp(name, { withTimezone: true });
const common = () => ({
  id: serial("id").primaryKey(),
  gateway_id: integer("gateway_id")
    .notNull()
    .references(() => gateways.id),
  enabled: boolean("enabled").notNull().default(true),
  created_at: time("created_at").notNull().defaultNow(),
  updated_at: time("updated_at").notNull().defaultNow(),
  deleted_at: time("deleted_at"),
});

export const clients = pgTable(
  "clients",
  {
    ...common(),
    username: text("username").unique().notNull(),
    password_hash: text("password_hash").notNull(),
    balance: integer("balance").notNull().default(0),
    currency: varchar("currency", { length: 3 }).notNull(),
    nickname: text("nickname").notNull(),
    min_amount: integer("min_amount").notNull().default(0),
    max_amount: integer("max_amount").notNull().default(0),
    daily_limit: integer("daily_limit").notNull().default(0),
    today_amount: integer("today_amount").notNull().default(0),
    yesterday_amount: integer("yesterday_amount").notNull().default(0),
    stat_date: integer("stat_date"),
  },
  (t) => [unique().on(t.gateway_id, t.id)],
);

export const client_devices = pgTable(
  "client_devices",
  {
    ...common(),
    client_id: integer("client_id").notNull(),
    device_uid: text("device_uid").notNull(),
    device_name: text("device_name").notNull(),
    device_model: text("device_model").notNull(),
    priority: integer("priority").notNull().default(0),
    region: text("region"),
    city: text("city"),
    online_status: boolean("online_status").notNull().default(false),
    ready_status: boolean("ready_status").notNull().default(false),
  },
  (t) => [
    unique().on(t.client_id, t.device_uid),
    unique().on(t.gateway_id, t.client_id, t.id),
    foreignKey({
      columns: [t.gateway_id, t.client_id],
      foreignColumns: [clients.gateway_id, clients.id],
    }),
  ],
);

export const client_device_accounts = pgTable(
  "client_device_accounts",
  {
    ...common(),
    client_id: integer("client_id").notNull(),
    device_id: integer("device_id").notNull(),
    external_id: text("external_id").notNull(),
    nickname: text("nickname").notNull(),
    avatar: text("avatar"),
    balance: integer("balance").notNull().default(0),
    today_amount: integer("today_amount").notNull().default(0),
    today_date: integer("today_date"),
    cookie: text("cookie"),
    user_agent: text("user_agent"),
    extra: jsonb("extra"),
    priority: integer("priority").notNull().default(0),
    ready_status: boolean("ready_status").notNull().default(false),
    login_status: boolean("login_status").notNull().default(false),
    last_check_at: time("last_check_at"),
  },
  (t) => [
    uniqueIndex("client_device_accounts_gateway_external_active_uq")
      .on(t.gateway_id, t.external_id)
      .where(sql`${t.deleted_at} is null`),
    unique().on(t.gateway_id, t.client_id, t.device_id, t.id),
    foreignKey({
      columns: [t.gateway_id, t.client_id, t.device_id],
      foreignColumns: [
        client_devices.gateway_id,
        client_devices.client_id,
        client_devices.id,
      ],
    }),
  ],
);

export const agent_pay_codes = pgTable(
  "agent_pay_codes",
  {
    ...common(),
    client_id: integer("client_id").notNull(),
    device_id: integer("device_id").notNull(),
    account_id: integer("account_id").notNull(),
    order_id: integer("order_id")
      .unique()
      .references(() => orders.id),
    pay_url: text("pay_url"),
    pay_params: jsonb("pay_params"),
    pay_query: jsonb("pay_query"),
    pay_amount: integer("pay_amount").notNull(),
    pay_expires: time("pay_expires").notNull(),
    pay_status: integer("pay_status").notNull().default(0),
    paid_at: time("paid_at"),
  },
  (t) => [
    index().on(t.client_id, t.paid_at),
    index().on(t.device_id, t.paid_at),
    index().on(t.account_id, t.paid_at),
    foreignKey({
      name: "pool_account_owner_fk",
      columns: [t.gateway_id, t.client_id, t.device_id, t.account_id],
      foreignColumns: [
        client_device_accounts.gateway_id,
        client_device_accounts.client_id,
        client_device_accounts.device_id,
        client_device_accounts.id,
      ],
    }),
  ],
);
