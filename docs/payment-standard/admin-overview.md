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

「菜单管理」支持新增分组和页面入口、编辑名称、调整父级、排序、启停和删除。一级菜单的 `parent_id` 为空，子菜单可挂在任意层级的分组下。隐藏分组会隐藏其子树，删除分组前需移走或删除子菜单。页面入口从后台路由目录选择，按原路由权限显示。主页和菜单管理是固定入口。访问和修改分别需要 `system.menu.view`、`system.menu.write`。

`admin_menu_items` 以 `id` 为主键，`parent_id` 自关联，`href` 为空表示分组，`label`、`sort_order`、`enabled` 分别保存名称、同级排序和显示状态。迁移会保留已有菜单配置。商户余额、充值和调账统一在商户详情办理。商户后台的钱包入口供商户查看自己的余额和资金流水。

## 测试订单与收银台

管理后台和商户后台提供真实建单入口。选择商户 APP、已授权主通道并填写金额后，入口通过标准签名下单 API 创建真实订单，并打开路由网关返回的收银台。支付结果通过真实网关回调或查单确认，之后按正常通知与结算流程处理。管理后台需 `order.test.create` 权限，商户后台只能使用当前商户的应用。此操作可能触发真实资金交易。

## 种子数据

- `bun run seed:system` 初始化默认系统配置、角色和权限。建库先执行 `bun run db:migrate` 安装菜单默认配置。可用 `SEED_ADMIN_EMAIL` 与 `SEED_ADMIN_PASSWORD` 创建首位管理员。
- `bun run seed:business` 登记内置适配器。生产商户、APP 和支付路由由后台配置。
- `bun run seed:demo` 初始化系统及业务基础数据，并追加本地演示商户、APP、产品、通道、Mock 网关和演示账号。生产环境拒绝执行。产品编码 `886` 用于收银台演示。

结算重试需要 `order.settlement.operate`，只允许已支付且入账失败的订单重新排队。


## 上游管理权限

四个页面分别使用 `upstream.client`、`upstream.device`、`upstream.account`、`upstream.pool` 前缀。`.view` 允许查询，`.write` 允许执行该页面的管理操作。余额调整单独校验 `upstream.client.balance`。内置管理员拥有全部权限，其余角色通过角色管理授权。

批量预建单使用适配器的 `createPreorder` 能力，单次最多 1000 笔。后台仅列出已就绪设备，每次调用前复核客户额度和授权账号状态。每日支付统计按 UTC+8 自然日计算，金额按网关币种最小单位展示。

核销成功通知的接收地址读取网关配置 `upstreamNotifyUrl`，签名密钥读取服务端环境变量 `UPSTREAM_NOTIFY_KEY_<网关ID>`。发送端以换行连接 POST、路径及查询串、毫秒时间戳、随机数、原始 JSON 请求体，使用 HMAC-SHA256 小写十六进制签名。请求头为 `X-Timestamp`、`X-Nonce`、`X-Signature`。接收方按网关验签、防重放，并按核销记录 ID 幂等入账。后台可重发已绑定且已支付的异常通知，自动重试复用 `notify-retry` 命令。

每日归档任务清理已确认过期未支付且超过 30 天的核销记录，已支付和结果未知的记录保留。

## 列表与表格展示规范

- **字段归属**：表格只能展示本表自有字段，或通过本表外键直接向外关联出的可读信息（如通过 `merchant_id` 关联展示商户简称，通过 `order_id` 关联展示订单号）。
- **禁止越界字段**：禁止在表格中展示本表自身不存在且无直接外键归属的跨表字段（例如日志表本身无 `merchant_id` 时，列表不应再挂出商户列）。
- **禁止裸露外键 ID**：表格与详情页禁止直接显示 `merchant_id`、`gateway_id` 等原始外键数字 ID，必须关联展示名称并提供对应详情页链接。
- **统一时间列**：数据表格统一在末尾（操作列之前）展示 `创建时间 / 更新时间`。
