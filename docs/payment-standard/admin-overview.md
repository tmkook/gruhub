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
| upstream | 核销客户、设备、账号和码池 |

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


## 上游管理权限

四个页面分别使用 `upstream.client`、`upstream.device`、`upstream.account`、`upstream.pool` 前缀。`.view` 允许查询，`.write` 允许执行该页面的管理操作。余额调整单独校验 `upstream.client.balance`。内置管理员拥有全部权限，其余角色通过角色管理授权。

批量预建单使用适配器的 `createPreorder` 能力，单次最多 1000 笔。后台仅列出已就绪设备，每次调用前复核客户额度和授权账号状态。每日支付统计按 UTC+8 自然日计算，金额按网关币种最小单位展示。

核销成功通知的接收地址读取网关配置 `upstreamNotifyUrl`，签名密钥读取服务端环境变量 `UPSTREAM_NOTIFY_KEY_<网关ID>`。发送端以换行连接 POST、路径及查询串、毫秒时间戳、随机数、原始 JSON 请求体，使用 HMAC-SHA256 小写十六进制签名。请求头为 `X-Timestamp`、`X-Nonce`、`X-Signature`。接收方按网关验签、防重放，并按核销记录 ID 幂等入账。后台可重发已绑定且已支付的异常通知，自动重试复用 `notify-retry` 命令。

每日归档任务清理已确认过期未支付且超过 30 天的核销记录，已支付和结果未知的记录保留。
