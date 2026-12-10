INSERT INTO admin_menu_items (parent_id, href, label, icon, sort_order)
SELECT system_menu.id, '/admin', '主页', 'home', 0
FROM admin_menu_items AS system_menu
WHERE system_menu.label = '系统'
  AND system_menu.parent_id IS NULL
  AND system_menu.deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM admin_menu_items WHERE href = '/admin'
  )
ORDER BY system_menu.sort_order, system_menu.id
LIMIT 1;
