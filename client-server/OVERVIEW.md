# 核销服务系统标准

[部署与运维](README.md) · [开发约定](AGENTS.md) · [支付平台](../boss-server/OVERVIEW.md) · [客户端](../client-app/OVERVIEW.md)

为 `GRUPAY 核销客户端` 提供 WebSocket 长连接调度、SQLite 统一持久化（单一数据源）、完整后台管理 HTTP 接口与内置 API/WS 调试台（`GET /debug`）。

技术栈：**Bun + Hono + `bun:sqlite`（WAL 模式 + `PRAGMA foreign_keys = ON`）**。

---

## 一、SQLite 数据表（统一自增主键 `id` + `ON DELETE CASCADE` 级联删除）

建表、旧列补齐、级联外键重建和索引统一由 `src/migrations.ts` 在启动时按顺序执行，包含 `user_ledgers`。资金模块只处理业务读写。

文件位置：`data/client-server.db`（可通过环境变量 `DB_PATH` 覆盖）。

级联关系：`users (id)` ──cascade──▶ `devices (device_id)` ──cascade──▶ `accounts (account_key)` ──cascade──▶ `orders`。删除任意上级记录时，SQLite 外键约束自动级联删除全部下属数据。

1. **`users`**
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `username TEXT NOT NULL UNIQUE`
   - `password_hash TEXT NOT NULL`（PBKDF2-SHA256）
   - `product_name TEXT NOT NULL DEFAULT 'douyin'`（**创建后不可修改**；登录时匹配产品配置键）
   - `balance INTEGER NOT NULL DEFAULT 0`（分）
   - `status TEXT NOT NULL DEFAULT 'active'`（`active` | `disabled`）
   - `dispatch_enabled INTEGER NOT NULL DEFAULT 1`（核销派单开关，`0` 表示该用户名下设备不参与平台派单）
   - `created_at INTEGER NOT NULL`
2. **`devices`**（`ping_ms` 仅在 `WsHub` 内存中维护，避免心跳高频写盘）
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `device_id TEXT NOT NULL UNIQUE`
   - `user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`
   - `product_name TEXT NOT NULL DEFAULT 'douyin'`
   - `name TEXT NOT NULL`、`model TEXT`、`app_version TEXT`
   - `online INTEGER`、`ready INTEGER`、`account_count INTEGER`、`ready_account_count INTEGER`、`free_slots INTEGER`、`pool_count INTEGER`
   - `last_seen_at INTEGER`、`created_at INTEGER NOT NULL`
3. **`accounts`**（核销账号单一数据源，**不存任何 Cookie**）
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `account_key TEXT NOT NULL UNIQUE`
   - `device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE`
   - `user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`
   - `product_name TEXT NOT NULL DEFAULT 'douyin'`
   - `external_id TEXT NOT NULL`、`nickname TEXT NOT NULL`、`avatar_url TEXT`
   - 模拟设备快照：`device_profile_id`、`device_profile_name`、`screen_width`、`screen_height`、`dpr`、`platform`、`max_touch_points`、`user_agent`
   - 调度与限额：`recharge_target`、`weight`（默认 `100`）、`balance`、`daily_limit`、`total_limit`
   - 累计与双状态：`total_amount`、`active_unpaid_count`、`accept_status`（`ready` | `paused`）、`account_status`（`normal` | `abnormal`）、`abnormal_type`、`abnormal_reason`、`recover_at`、`last_order_at`、`created_at`
4. **`orders`**（客户端码池预建单 + 上游正式订单统一表）
   - `id INTEGER PRIMARY KEY AUTOINCREMENT`
   - `order_key TEXT NOT NULL UNIQUE`
   - `order_no TEXT NOT NULL DEFAULT ''`（未分配码池单为空，非空时部分唯一索引约束）
   - `trade_no TEXT NOT NULL DEFAULT ''`
   - `product_name TEXT NOT NULL DEFAULT 'douyin'`
   - `device_id TEXT NOT NULL REFERENCES devices(device_id) ON DELETE CASCADE`
   - `user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE`
   - `account_key TEXT REFERENCES accounts(account_key) ON DELETE CASCADE`（允许 `NULL`，非空时关联账号级联删除）
   - `account_nickname TEXT`、`account_uid TEXT`
   - `amount INTEGER NOT NULL`（分）、`ptcode TEXT NOT NULL`（网关支付方式代码）
   - `is_test INTEGER`、`extract_schema INTEGER`、`from_pool INTEGER`
   - `pay_url TEXT`、`schema_url TEXT`
   - `status TEXT NOT NULL DEFAULT 'pending'`（`pending` | `paid` | `expired`）
   - `notify_url TEXT`、`notify_status TEXT`（`none` | `pending` | `success` | `failed`）、`notify_count INTEGER`
   - `expires_at INTEGER NOT NULL`、`paid_at INTEGER`、`created_at INTEGER NOT NULL`

---

### 日统计与订单保留

- 用户、设备、账号列表分别按 `orders.user_id`、`device_id`、`account_key` 对当前页批量汇总，账号同步下发同一口径。北京时间自然日，左闭右开。按创建时间计 `today_order_count`、`yesterday_order_count`，按已支付订单的支付时间计 `today_paid_count`、`yesterday_paid_count` 和 `today_amount`、`yesterday_amount`（分）。包括测试和码池单，同一订单只计一次。无数据返回 0。
- 订单金额必须为正的安全整数分，客户端同步同一订单不得变更金额。
- 三张表都不存六个日统计字段。忽略客户端上报的日统计和累计金额。迁移时保留原累计金额和历史已付合计中的较大值，随后首次确认支付时在同一事务增加 `accounts.total_amount`。日限额按当日支付记录计算，累计限额按累计金额计算，均计入有效占用。
- 服务启动补清，之后每天北京时间零点直接删除创建已满 7 天的全部订单，包含未结、待回调、回调失败和近期迟付订单。删除后不再查单或补发回调，日统计仅含保留的订单。订单清理保留资金流水、原订单号和累计用量，解除流水的订单外键并释放未结占用。过期缓存不能通过 `order.upsert` 重新写入。在线设备收到 `order.remove`，离线设备重连时按缓存键核对。

## 二、产品脚本目录与认证签名

1. **产品配置**在 `src/config.ts`，只登记注入脚本。启动时读取脚本并计算 SHA-256。修改后重启服务即可：客户端在 `client.hello` 上报当前脚本摘要，服务端发现不一致时随 `server.welcome` 下发 `scripts` 与 `script_sha256`，客户端校验后热更新并持久化，重连即生效、无需重新登录。仅在认证成功后下发绑定产品的脚本，不提供公开下载。登录页、账号识别首页、充值页等页面入口与 `product`/`scheme`/`timeout` 默认参数由脚本内的 `config` 提供给客户端。
2. **客户端可逆加密 Token**：使用 `password_hash` 作为密钥（AES-256-GCM，Key = `SHA256(password_hash)`）加密 `{ id, username }`；客户端修改密码或服务端重置密码后旧 Token 自动失效。
3. **支付成功通知签名**：`HMAC-SHA256("${order_no}:${trade_no}", secret)`。

---

## 三、HTTP 接口（单数命名）

列表接口统一返回 `{ code: 0, message: "ok", data: [...], total: number }`，支持 `limit` 与 `offset` 分页。

### 1. 公共与客户端接口

| 方法 & 路径 | 鉴权 | 说明 |
| --- | --- | --- |
| `GET /health` | 无 | 健康检查（在线设备数、总槽位、总码池） |
| `GET /debug` | 无 | 内置 API & WS 实时调试台，管理密钥手动输入 |
| `POST /api/client/login` | 账号密码 | 客户端登录（自动匹配 `users.product_name`） |
| `POST /api/client/password` | 客户端 Token | **客户端修改密码** `{ old_password, new_password, device_id? }`，返回新加密 `token` |

### 2. 用户管理（`/api/user`，`API_KEY` 鉴权）

| 方法 & 路径 | 说明 |
| --- | --- |
| `GET /api/user` | 用户列表（支持 `status`、`product_name`、`keyword`、`limit`、`offset`） |
| `POST /api/user` | 创建用户 `{ username, password, product_name, balance? }`（**`product_name` 创建后不可修改**） |
| `PUT /api/user/:id` | 修改用户状态与核销派单开关 `{ status?: 'active' \| 'disabled', dispatch_enabled?: boolean }`（传入 `product_name` 变更将拒绝；禁用时自动踢下线其在线设备；关闭派单后该用户名下设备不再参与平台派单） |
| `POST /api/user/:id/reset-password` | **服务端重置密码为 `123456`**（旧 Token 立即失效，自动踢下线该用户在线设备） |
| `POST /api/user/:id/balance` | 设置用户余额并实时 WS 推送 `server.balance.sync` |
| `DELETE /api/user/:id` | 删除用户（踢下线在线设备，`ON DELETE CASCADE` 级联删除名下 `devices`、`accounts`、`orders`） |

### 3. 设备管理（`/api/device`，`API_KEY` 鉴权）

| 方法 & 路径 | 说明 |
| --- | --- |
| `GET /api/device` | 设备列表（支持 `user_id`、`product_name`、`online`、`limit`、`offset`，返回关联用户 `username` 并实时拼装内存 `ping_ms`） |
| `PUT /api/device/:deviceId` | 修改设备 `{ name?, ready? }` 并向在线设备实时推送 `device.sync` |
| `POST /api/device/:deviceId/kick` | 强制踢设备下线 |
| `POST /api/device/:deviceId/send` | 向在线设备发送调试 WS 消息 `{ type, data }` |
| `DELETE /api/device/:deviceId` | 删除设备（在线先踢下线，`ON DELETE CASCADE` 级联删除该设备的 `accounts`、`orders`） |

### 4. 账号管理（`/api/account`，`API_KEY` 鉴权）

| 方法 & 路径 | 说明 |
| --- | --- |
| `GET /api/account` | 核销账号列表（支持 `device_id`、`product_name`、`accept_status`、`account_status`、`keyword`、`limit`、`offset`，返回关联用户 `username` 与设备名称 `device_name`） |
| `PUT /api/account/:accountKey` | 修改 `{ weight?, daily_limit?, total_limit?, accept_status?, recharge_target? }` 并推送 `account.sync` |
| `POST /api/account/:accountKey/test` | 远程触发所属在线客户端对该账号执行无头测试建单（成功自动入码池并恢复账号就绪） |
| `DELETE /api/account/:accountKey` | 删除账号（`ON DELETE CASCADE` 级联删除关联 `orders`，并向在线客户端推送 `account.remove`） |

### 5. 订单管理（`/api/order`，`API_KEY` 鉴权）

| 方法 & 路径 | 说明 |
| --- | --- |
| `POST /api/order` | 发起建单：`{ order_no, product_name?, amount, ptcode?, extract_schema?, notify_url?, timeout_ms?, device_id? }` |
| `GET /api/order` | 订单列表（支持 `status`、`device_id`、`product_name`、`account_key`、`order_no`、`limit`、`offset`） |
| `GET /api/order/:orderNo` | 上游按平台订单号查单（只读数据库状态） |
| `POST /api/order/:keyOrNo/query` | 远程触发所属在线客户端立即向站点查单（已支付则更新 `paid` 并回调上游） |
| `POST /api/order/:keyOrNo/mark-paid` | 后台手动补单（强制标记 `paid`，推送 `order.sync` 并触发上游回调） |
| `POST /api/order/:keyOrNo/notify` | 手动重推上游 `notify_url` 回调 |
| `DELETE /api/order/:keyOrNo` | 删除订单并向在线客户端推送 `order.remove` |
| `GET /api/ws-log` | 查看最近 200 条 WS 收发日志 |

---

## 四、WSS 协议

连接地址：`ws(s)://<host>/ws/client?device_id=<device_id>`，使用 `Authorization: Bearer <token>`（也支持 token 查询参数），统一信封 `{ id, type, ts, data }`。

- **上行（客户端 → 服务端）**：`client.hello`、`client.heartbeat`、`account.upsert`、`account.delete`、`account.test.ack`、`order.upsert`、`order.create.ack`、`order.query.ack`、`order.paid.notify`
- **下行（服务端 → 客户端）**：`server.welcome`、`app.update`、`server.pong`、`server.balance.sync`、`device.sync`、`stats.sync`、`account.sync`、`account.remove`、`account.test.req`、`order.create.req`、`order.query.req`、`order.saved`、`order.sync`、`order.remove`、`order.paid.ack`、`client.kick`

### 管理同步约定

`server.welcome.device_stats` 提供设备日统计。订单或账号列表变化时按设备合并下发 `stats.sync`，包含 `device_stats` 和 `accounts`。每个账号仅包含 `account_key`、六项日统计和 `total_amount`。跨北京时间零点后，若连接尚未同步当天快照，在首次派单或预拉前先发送最新快照。昨日无空位的在线设备也能收到跨日快照，待容量回报后参与预拉。无定时刷新，心跳不触发统计。客户端仅缓存快照。

新增账号入库后下发 `account.saved`（`account_key`）。`server.welcome.accounts_total` 为该设备和产品的账号总数。客户端只在账号列表完整时对比已确认的本机会话，补清理离线期间删除的账号。

- 客户端发起 `account.delete` 后，服务端校验账号归属并完成级联删除，通过 `account.remove` 确认移除。
- 设备 ID 绑定所属用户，其他用户不能复用。重连时以 `server.welcome` 的 `name`、`ready` 为准，客户端回报实际容量。暂停设备不参与自动或指定设备建单。
- 客户端在 `client.hello` 上报 `app_platform`、`app_version` 和 `script_sha256`，服务端在握手和发布成功时按平台推送 `app.update`，包含 latest_version、min_version、update_url、notes、sha256。客户端比较版本与构建号后提示更新，低于 min_version 时禁止开启全局接单。未上报平台的旧版需手动升级一次。
- `account.test.req` 携带 `account_key`，`order.query.req` 携带 `order_key` 和订单快照 `order`。回执原样返回 `req_id`、`ok`，查单另返回 `paid`，失败可附 `message`。
- 上游订单以签名通知、远程查单或补单首次确认支付。重复确认不重复回调，重推使用 `/notify`。订单表的 `notify_status`、`notify_count` 仅记录上游回调，客户端到服务端的通知状态仅在本机维护。

### boss-server 对接
管理与订单接口统一使用一把 API_KEY（Bearer），回调签名同样由该密钥派生 HMAC。重复建单保留 409，调用方使用原订单号查单，并发中的同号请求也返回 409。

建单未选中可用设备时，HTTP 502 响应额外返回 `accepted: false`，表示请求尚未下发。其他 502、连接中断或冲突均应按原订单号查询，避免重复派单。

## 核销资金和回调

新版本使用 SQLite user_ledgers，按分记账。历史订单没有占用流水，不追扣；未绑定平台订单的本地预建和测试不扣款。已绑定的码池订单与实时单规则相同。

- 启动及每天北京时间零点分批删除 `user_ledgers` 中创建已满 30 天的占用、扣款及调账流水。按每笔流水自身的创建时间判断，不回退用户账面余额或账号累计用量。订单和占用流水清理后不另存历史订单号，上游应避免复用。
- 管理调账仍按目标余额执行，不能低于未释放占用。GET /api/ledger 支持 keyword（用户名或订单号）、kind、limit、offset，仅管理凭证可访问。流水按用户、关联账号、关联订单外键级联清理，删除前需导出需要保留的历史。
- 派单前在写事务内校验用户余额、账号状态、当日（上海时间）及累计已付与占用。order.create.req 指定 account_key，设备只能在该账号匹配或新建。占用默认五分钟，绑定后跟随订单到期时间。未确认的超时派单不立即重派，查单 404 可用 reservation_expired 标明未绑定占用已到期。平台过期和关单独立按平台时间推进。
- 首次确认支付在同一事务更新状态、核销余额、流水和账号统计。超时释放后发生的真实迟付仍按原金额扣款，可能形成负余额，补足前不再派单。server.balance.sync 返回可用余额。已过期订单的迟付确认同样回推上游，平台在关单前按有效回调通知商户，关单后需人工核验冲正。
- POST /api/notify/retry 仅限管理凭证。每分钟检查失败或未完成的支付通知，最多自动投递五次，手动重推不受次数限制。回调接收端按订单号幂等。
- 核销用户在后台关闭派单（`users.dispatch_enabled = 0`）后，其名下设备不进入派单候选；即使建单请求指定该设备也按无可用设备拒绝。

## 渠道与脚本契约

HTTP 建单、WS 及支付通知的 ptcode 使用网关代码 bank、wechat、alipay、cashier、card、unionpay、transfer、crypto、other、wallet、ecny。省略时默认 wechat，显式传入其他值会被拒绝。历史 SQLite 中的 wx 按 wechat 读取，不改写历史数据。cashier 忽略 extract_schema，PC 上返回聚合码二维码的编码内容，H5 返回收银台链接。

抖音账号识别、建单和查单按 `douyin.com` 主域名识别，收银台按 `snssdk.com` 主域名识别。允许 HTTPS 子域名，页面路径、查询参数和锚点不作为准入条件。收银台仍需读取交易参数 `papi_id`：PC 先转聚合码再按渠道确认，H5 直接按渠道确认。

脚本 createOrder 接收正整数分 price 和 ptcode。站点建单失败时由脚本将站点错误码和提示映射为 abnormalType（authExpired、needsVerify、frequent 或 risk），原始错误码保留在 code。建单成功码接受数字 0 和字符串 "0"，仍需校验订单号与支付链接。无明确站点拒绝信息的网络或结果解析异常不返回 abnormalType。产品脚本在站点建单前判断渠道支持情况。不支持时返回 ok=false、code=UNSUPPORTED_PTCODE 和 reason。客户端原样回传错误码，服务端核对请求和订单号后仅释放未绑定占用，返回 HTTP 400，不换账号重派。cashier 在 PC 上确认后返回聚合码二维码编码内容，H5 直接返回收银台链接；微信与支付宝按渠道提取链接。wx、qrcode 仅用于站点内部协议。queryOrder 核对订单号、金额与支付状态，异常不确认支付。

## 派单拒绝及恢复

- 客户端回复 `order.create.ack` 未建单成功（`ok !== true` 且非 `UNSUPPORTED_PTCODE`），或单次派单请求超时/断线时，只要该订单占用尚未绑定（`order_id IS NULL`），服务端释放本次占用并在总超时预算内排除该账号继续轮询下一个可用账号/设备/用户。换账号时原占用保留释放记录并解除订单号关联。建单总超时默认和上限均为 60 秒。单设备累计最多 30 秒，单账号每次最多 15 秒，均受剩余总时间限制。单次等待中预留最多 500 毫秒传输回执，客户端至少获分配 1 秒。远程账号测试建单默认等待 25 秒。没有可选账号或总超时耗尽时返回 `accepted=false`。已绑定订单不重派。
- 服务端每 60 秒统计近 24 小时正式订单的金额与支付方式组合，通过 `pool.prepull`（`{ product_name, targets: [{ amount, ptcode, order_count, target_count }] }`）定期下发给在线就绪设备；开启自动预拉开关的客户端按缺口主动向本地码池预建单。
- server.welcome.orders 返回最近 200 笔以及未支付、迟付窗口内订单。client.hello 可携带 cached_order_keys，服务端返回该设备仍存在的缓存记录和已移除的 removed_order_keys。订单号以已绑定的记录为准。查单回执只有 ok=true 且 paid 为布尔值才是确定结果。

- 服务端接受 order.upsert 后发送 order.saved（order_key）。客户端只补发未确认的本地记录，已确认且明确删除的订单不再上传。

## 客户端版本托管

- `PUT /releases/:platform/:version` 使用 Bearer 发布密钥，正文为原始安装包（最多 256 MiB），请求头 X-SHA256 为文件十六进制摘要，X-Release-Notes 可选，按 UTF-8 百分号编码。平台限定 android-arm64、windows-x64、macos-arm64，版本形如 1.2.3+4。成功返回 data.update_url 等版本信息。
- 每个平台按版本号和构建号递增发布。校验通过后安装包和元数据一起原子落盘，启动和上传后扫描目录。相同版本与摘要重试幂等，冲突或回退返回 409。历史链接 `GET /downloads/:name` 公开下载，使用版本化文件名，目录和元数据不对外开放。
