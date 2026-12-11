DROP TABLE IF EXISTS "payment_interfaces" CASCADE;--> statement-breakpoint
DELETE FROM "admin_menu_items" WHERE href = '/admin/interfaces';--> statement-breakpoint
DELETE FROM "role_permissions" WHERE permission_id IN (
  SELECT id FROM "permissions" WHERE code IN ('interface.manage.view', 'interface.manage.write')
);--> statement-breakpoint
DELETE FROM "permissions" WHERE code IN ('interface.manage.view', 'interface.manage.write');
