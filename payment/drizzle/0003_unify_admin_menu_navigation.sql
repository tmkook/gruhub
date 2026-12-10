WITH system_menu AS (
  SELECT id FROM admin_menu_items
  WHERE label = '系统' AND parent_id IS NULL AND deleted_at IS NULL
  ORDER BY sort_order, id LIMIT 1
)
UPDATE admin_menu_items AS menu
SET parent_id = system_menu.id, updated_at = now()
FROM system_menu
WHERE menu.href = '/admin/menus'
  AND menu.deleted_at IS NULL
  AND menu.parent_id IS DISTINCT FROM system_menu.id;
