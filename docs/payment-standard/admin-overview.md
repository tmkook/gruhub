# 管理后台

角色、权限与鉴权模型。

---

## 鉴权方式

后台使用 Better Auth 进行用户认证。路由通过 `requirePermission()` 进行权限校验，`user.role` 与 `roles.code` 对应。`admin` 为内置超级角色，始终拥有全部权限。

## 权限点

权限按 `group_name` 分组展示；`code` 与路由校验码一致。

| 分组 group_name | 说明 |
| --- | --- |
| system | 系统配置 |
| dashboard | 看板/统计 |
| merchant | 商户管理 |
| main_channel | 主通道管理 |
| order | 订单查询/操作 |

---

## 数据库表结构模型

公共字段（`id` / `created_at` / `updated_at` / `deleted_at`）见 `system-overview.md`「全表公共字段」章节。

## `roles` 角色

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `code` | VARCHAR(32) | 否 | — | 角色编码（唯一） |
| `name` | VARCHAR(64) | 否 | — | 角色名称 |
| `description` | VARCHAR(255) | 否 | — | 角色说明 |
| `builtin` | BOOLEAN | 否 | false | 是否内置角色（不可删除） |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `permissions` 权限点

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `code` | VARCHAR(64) | 否 | — | 权限编码（唯一） |
| `name` | VARCHAR(64) | 否 | — | 权限名称 |
| `group_name` | VARCHAR(32) | 否 | — | 分组名称 |
| `description` | VARCHAR(255) | 否 | — | 权限说明 |
| `builtin` | BOOLEAN | 否 | false | 是否内置权限（编码不可修改） |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `role_permissions` 角色权限关联

角色与权限点的多对多关联，删除角色时级联删除。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `role_id` | INTEGER | 否 | — | 角色ID |
| `permission_id` | INTEGER | 否 | — | 权限ID |

## 菜单管理

「系统 → 菜单管理」可以调整内置侧栏项的名称、组内顺序和可见性。访问和修改分别需要 `system.menu.view`、`system.menu.write`。主页和菜单管理入口固定显示给有权访问的用户。路由和访问权限沿用代码定义。

### `admin_menu_items` 菜单配置

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `href` | VARCHAR(128) | 否 | — | 内置菜单路由，唯一 |
| `label` | VARCHAR(64) | 否 | — | 菜单名称 |
| `sort_order` | INTEGER | 否 | 0 | 组内顺序，小值优先 |
| `enabled` | BOOLEAN | 否 | true | 是否显示 |

结算重试需要 `order.settlement.operate`，只允许已支付且入账失败的订单重新排队。
