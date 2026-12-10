ALTER TABLE "admin_menu_items" ALTER COLUMN "href" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_menu_items" ADD COLUMN "parent_id" integer;--> statement-breakpoint
ALTER TABLE "admin_menu_items" ADD COLUMN "icon" varchar(32) DEFAULT 'grid' NOT NULL;--> statement-breakpoint
ALTER TABLE "admin_menu_items" ADD CONSTRAINT "admin_menu_items_parent_id_admin_menu_items_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."admin_menu_items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_menu_items_parent_idx" ON "admin_menu_items" USING btree ("parent_id");
--> statement-breakpoint
WITH parent AS (
  INSERT INTO admin_menu_items (label, icon, sort_order) VALUES ('系统', 'settings', 1) RETURNING id
)
INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT parent.id, defaults.href, defaults.label, defaults.icon, defaults.position
FROM parent CROSS JOIN (VALUES
  ('/admin', '主页', 'home', 0),
  ('/admin/users', '账号管理', 'users', 1),
  ('/admin/roles', '角色管理', 'shield', 2),
  ('/admin/permissions', '权限管理', 'key', 3),
  ('/admin/menus', '菜单管理', 'menu', 4),
  ('/admin/settings', '配置管理', 'settings', 5)
) AS defaults(href, label, icon, position)
ON CONFLICT (href) DO UPDATE SET parent_id = excluded.parent_id, icon = excluded.icon;
--> statement-breakpoint
WITH parent AS (
  INSERT INTO admin_menu_items (label, icon, sort_order) VALUES ('看板', 'grid', 2) RETURNING id
)
INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT parent.id, defaults.href, defaults.label, defaults.icon, defaults.position
FROM parent CROSS JOIN (VALUES
  ('/admin/dashboard/gateways', '网关看板', 'gateways', 1),
  ('/admin/dashboard/merchants', '商户看板', 'merchants', 2),
  ('/admin/dashboard/system', '系统统计', 'stats', 3)
) AS defaults(href, label, icon, position)
ON CONFLICT (href) DO UPDATE SET parent_id = excluded.parent_id, icon = excluded.icon;
--> statement-breakpoint
WITH parent AS (
  INSERT INTO admin_menu_items (label, icon, sort_order) VALUES ('商户', 'merchants', 3) RETURNING id
)
INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT parent.id, defaults.href, defaults.label, defaults.icon, defaults.position
FROM parent CROSS JOIN (VALUES
  ('/admin/merchants', '商户管理', 'merchants', 1),
  ('/admin/apps', '商户应用', 'grid', 2),
  ('/admin/stats', '商户统计', 'stats', 3),
  ('/admin/bills', '商户账单', 'receipt', 5)
) AS defaults(href, label, icon, position)
ON CONFLICT (href) DO UPDATE SET parent_id = excluded.parent_id, icon = excluded.icon;
--> statement-breakpoint
WITH parent AS (
  INSERT INTO admin_menu_items (label, icon, sort_order) VALUES ('产品', 'package', 4) RETURNING id
)
INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT parent.id, defaults.href, defaults.label, defaults.icon, defaults.position
FROM parent CROSS JOIN (VALUES
  ('/admin/products', '主通道管理', 'package', 1),
  ('/admin/channels', '子通道管理', 'route', 2),
  ('/admin/gateways', '网关管理', 'gateways', 3),
  ('/admin/interfaces', '支付接口', 'code', 4)
) AS defaults(href, label, icon, position)
ON CONFLICT (href) DO UPDATE SET parent_id = excluded.parent_id, icon = excluded.icon;
--> statement-breakpoint
WITH parent AS (
  INSERT INTO admin_menu_items (label, icon, sort_order) VALUES ('上游管理', 'gateways', 5) RETURNING id
)
INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT parent.id, defaults.href, defaults.label, defaults.icon, defaults.position
FROM parent CROSS JOIN (VALUES
  ('/admin/upstream/clients', '核销客户', 'users', 1),
  ('/admin/upstream/devices', '核销设备', 'grid', 2),
  ('/admin/upstream/accounts', '核销账号', 'key', 3),
  ('/admin/upstream/pool', '核销码池', 'orders', 4)
) AS defaults(href, label, icon, position)
ON CONFLICT (href) DO UPDATE SET parent_id = excluded.parent_id, icon = excluded.icon;
--> statement-breakpoint
WITH parent AS (
  INSERT INTO admin_menu_items (label, icon, sort_order) VALUES ('订单', 'orders', 6) RETURNING id
)
INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT parent.id, defaults.href, defaults.label, defaults.icon, defaults.position
FROM parent CROSS JOIN (VALUES
  ('/admin/orders?direction=payin', '代收订单', 'orders', 1),
  ('/admin/orders?direction=payout', '代付订单', 'orders', 2),
  ('/admin/settlements', '结算管理', 'check', 3),
  ('/admin/callbacks', '回调管理', 'webhook', 4),
  ('/admin/test-orders', '测试订单', 'receipt', 5)
) AS defaults(href, label, icon, position)
ON CONFLICT (href) DO UPDATE SET parent_id = excluded.parent_id, icon = excluded.icon;
--> statement-breakpoint
UPDATE admin_menu_items SET enabled = false, deleted_at = coalesce(deleted_at, now()) WHERE href = '/admin/wallets';
--> statement-breakpoint
INSERT INTO permissions (code, name, group_name, description, builtin)
VALUES ('order.test.create', '测试订单', '订单', '通过 Mock 通道创建测试代收订单', true)
ON CONFLICT (code) DO NOTHING;
