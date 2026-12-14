import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  pgTable,
  serial,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/pg-core";

/** 后台角色：code 与 Better Auth user.role 对应 */
export const roles = pgTable(
  "roles",
  {
    id: serial("id").primaryKey(),
    code: varchar("code", { length: 32 }).notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    description: varchar("description", { length: 255 }).notNull().default(""),
    /** 内置角色不可删除 */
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
  (t) => [uniqueIndex("roles_code_uq").on(t.code)],
);

/** 权限点：code 与路由 requirePermission() 校验码一致 */
export const permissions = pgTable(
  "permissions",
  {
    id: serial("id").primaryKey(),
    code: varchar("code", { length: 64 }).notNull(),
    name: varchar("name", { length: 64 }).notNull(),
    group_name: varchar("group_name", { length: 32 }).notNull(),
    description: varchar("description", { length: 255 }).notNull().default(""),
    /** 内置权限编码不可修改 */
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
  (t) => [
    uniqueIndex("permissions_code_uq").on(t.code),
    index("permissions_group_idx").on(t.group_name),
  ],
);

/** 角色权限关联：删除角色/权限时级联删除 */
export const role_permissions = pgTable(
  "role_permissions",
  {
    id: serial("id").primaryKey(),
    role_id: integer("role_id").notNull().references(() => roles.id, { onDelete: "cascade" }),
    permission_id: integer("permission_id").notNull().references(() => permissions.id, { onDelete: "cascade" }),
    created_at: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updated_at: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deleted_at: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("role_permissions_uq").on(t.role_id, t.permission_id),
    index("role_permissions_role_idx").on(t.role_id),
  ],
);

export const admin_menu_items = pgTable("admin_menu_items", {
  id: serial("id").primaryKey(),
  parent_id: integer("parent_id").references((): AnyPgColumn => admin_menu_items.id),
  href: varchar("href", { length: 128 }).unique(),
  label: varchar("label", { length: 64 }).notNull(),
  icon: varchar("icon", { length: 32 }).notNull().default("grid"),
  sort_order: integer("sort_order").notNull().default(0),
  enabled: boolean("enabled").notNull().default(true),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updated_at: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deleted_at: timestamp("deleted_at", { withTimezone: true }),
}, (t) => [index("admin_menu_items_parent_idx").on(t.parent_id)]);
