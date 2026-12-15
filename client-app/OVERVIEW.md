# 核销客户端系统标准

[构建与发布](README.md) · [开发约定](AGENTS.md) · [服务端协议](../client-server/OVERVIEW.md)

核心设计理念：
- **Cookie 纯本机会话隔离**：账号登录态仅保存在客户端 WebView 会话中，绝不上传服务端。
- **服务端单一数据源 + WS 双向实时同步**：客户端不依赖 `sqflite`，本机仅用轻量 JSON（`client_prefs.json`）保存 `device_id`、登录会话、模拟设备列表、本地冷却配置、脚本、账号和订单缓存及未完成任务；核销账号与码池/订单统一存储在 `client-server` SQLite 中，上线时通过 `server.welcome` 增量合并，变更时通过 WS 实时双向同步。
- **二级智能调度**：服务端按 `product_name` 与设备空闲容量选设备；客户端优先消费本地码池（同金额 + 同渠道 + 临近过期优先），未命中时按 **权重降序 → 同权重 LRU（最久未下单优先）** 选号并在真实无头 WebView 中执行原生建单。

---

## 一、重点业务流程

### 1. 登录、客户端修改密码与产品脚本自动匹配
1. 登录页输入服务端地址、用户名、密码、设备名称。
2. 服务端按 `users.product_name`（如 `douyin`，创建后不可修改）自动下发 `scripts`（源码字符串）与 `script_sha256`。登录页、账号识别首页、充值页等页面入口由脚本内 `config`（`login` / `home` / `pay`）提供，客户端不内置产品页面知识。
3. 客户端校验登录响应中的源码摘要，缓存脚本并建立 WSS 长连接，收到 `server.welcome` 后自动回填该设备下的账号与订单列表。
4. 用户可在「设置 → 服务信息 → 修改密码」中直接调用 `POST /api/client/password` 修改登录密码，客户端自动更新新加密 `token` 并无缝重连 WSS；服务端仅提供重置为默认密码 `123456`。

### 2. 账号接入与测试恢复
1. 主页点击右上角 `+` 选择模拟设备（`当前系统 / Macbook / Windows / Android / iOS` 或自定义 UA + 屏幕尺寸 + 平台 `platform` + 触点 `maxTouchPoints`），打开独立会话浏览器。浏览器先加载空白页并注入脚本，再按脚本 `config.login` 进入登录页。
2. 完成登录（或通过菜单导入 Cookie）后点击菜单「添加账号」，浏览器直接调用 `window.__GRUPAY_ADAPTER__.getUserInfo()`：当前页面可识别时立即返回 UID、昵称、头像并 `account.upsert` 同步至服务端；不在识别首页时脚本返回 `WRONG_PAGE` 与需要进入的入口地址，客户端按该入口跳转后轮询脚本直到可识别或超时，仍失败则保留页面并提示原因。识别不依赖页面「加载完成」事件，页面准入、同源同路径匹配（忽略 query 与 fragment）及安全边界全部由脚本判定，客户端不内置产品页面知识。
3. 点击账号卡片「测试」后，使用与批量建单相同的表单选择金额（默认 100 分）、支付方式（微信 wechat、支付宝 alipay、收银台 cashier）和是否提取 Schema（默认关闭，收银台禁用）。确认后仅对当前账号在后台无头 WebView 测试建单一次，成功后订单自动放入码池并恢复账号与接单状态。

### WebView 会话隔离

本机按用户、服务、产品和设备保存经服务端确认的会话 ID。收到 `account.remove` 后清理对应会话。离线期间删除的账号在重连收到完整列表时补清理。列表缺少 `accounts_total`、截断或解析不完整时跳过比对，未添加草稿不参与比对。

登录窗口、手动建单、后台建单、收银台、查单及 Cookie 工具统一使用本地会话标识。不同账号使用独立站点存储，同一账号跨页面和重启复用。新增入口按服务地址、用户、产品、本机和模拟设备保留独立草稿。无论是否登录，返回或重启都继续草稿。只有添加账号成功才解除草稿关联，已登录的存储归该账号独占，下次新增从空白开始。无头 WebView 直接使用账号的会话 ID，任务结束只销毁视图。手动浏览与独立无头视图并行，同一账号的后台任务串行。旧版 Android 在持有该账号数据目录的浏览器进程内运行无头视图。仅确认删除账号后清理对应站点存储。旧共享存储不自动导入，需要在各账号下分别登录。

macOS 14+ 与 iOS 17+ 使用 WebKit 命名数据存储，Android 优先使用支持独立清理的 MULTI_PROFILE，旧 WebView 在 Android 9+ 使用私有进程并在初始化前设置对应会话的数据目录后缀，Windows 使用独立 WebView2 数据目录，创建及释放环境时使用同一 WebView2 环境 ID。Windows 前台浏览器和后台无头浏览器均明确拒绝网页发起的 WebView2 权限请求，避免插件收到空响应。无法建立隔离时拒绝打开页面。Apple 平台由 CocoaPods 在构建目录生成插件适配代码，Android 由 Gradle 在构建目录生成。升级插件后需重新验证，禁止修改全局包缓存。旧版 Android 的前台和后台各有一个进程槽位，通过应用内连接传递浏览器操作及结果，主进程保留账号、派单及 WS 状态。无头视图在文档开始注入可见性与焦点伪装（`visibilityState=visible`、`hasFocus()` 恒真并补发 `visibilitychange`/`focus`），并按账号注入屏幕尺寸、`navigator.platform` 与 `navigator.maxTouchPoints`，使平台与触点数量同 UA 保持一致，避免站点以隐藏、失焦或设备指纹不一致判定自动化。

### 3. 建单与码池匹配流程

批量建单默认 1 笔，数量可选 1～50 笔。批量建单、手动测试和浏览器建单使用支付方式下拉框，按 Boss 网关顺序显示全部支付方式，默认微信。提交后由产品脚本校验 ptcode。脚本返回 UNSUPPORTED_PTCODE 时提示原因并停止本批次，不标记账号异常。站点错误分类由脚本通过 abnormalType 返回，客户端不解析站点专属错误码。仅脚本明确返回 authExpired 时将账号标为登录失效。充值页或适配器未就绪属于本机执行异常，保留账号状态，不自动重放建单。

```mermaid
flowchart TD
    A["服务端 WS 下发 order.create.req"] --> B{"本地码池匹配<br/>同产品 + 同金额 + 同渠道 + 未绑定 + 未过期"}
    B -- 命中 --> C["绑定平台订单号 order_no<br/>临近过期优先消费"]
    C --> H["WS 回复 order.create.ack (from_pool=true)"]
    B -- 未命中 --> D["二级调度器筛选空闲账号<br/>接单中 + 状态正常 + 冷却到期 + 未付未满 + 未超日/总限额<br/>按 weight DESC -> LRU 排序"]
    D -- 无可用账号 --> E["WS 回复 order.create.ack (ok=false)"]
    D -- 选中最优账号 --> F["无头 WebView 充值页执行 createOrder<br/>脚本要求确认时在收银台同源执行 confirmOrder<br/>(wechat/alipay，收银台 PC 仅取聚合码二维码内容)"]
    F -- 成功 --> G{"是否勾选 extract_schema?"}
    G -- 是且 wechat/alipay --> G1["无头 WebView 拦截提取 weixin:// / alipays://"]
    G -- 否 --> G2["生成订单并同步 order.upsert"]
    G1 --> G2
    G2 --> H2["WS 回复 order.create.ack (from_pool=false)"]
    F -- 失败 --> I["不入码池 · 账号标记异常与恢复时间并同步 account.upsert"]
    I --> E
```

### 4. 双状态模型、自动恢复与 20 秒查单通知
- **双状态正交**：`acceptStatus`（人工控制：接单中 / 已暂停）与 `accountStatus`（系统维护：正常 / 异常）。
- **到期自动测试恢复**：`frequent`（频繁）、`risk`（违规）到期后自动无头建单测试；成功则入码池并恢复 `accountStatus = normal`（保留人工 `acceptStatus`）。自动恢复遇到本机执行异常或脚本不支持渠道时，保留原账号状态，按已配置的恢复间隔安排下次测试。批量建单遇到本机执行异常时停止本批次，避免重复建单。
- **20 秒定时查单 + 签名通知**：本地未过期 `pending` 订单每 20 秒通过无头 WebView 调用 `queryOrder` 查单；确认已支付后立即上报 `order.paid.notify`（携带 `HMAC-SHA256("${order_no}:${trade_no}", token)` 签名）。

---

## 二、本机持久化与保活机制

- **本机配置**：`getApplicationSupportDirectory()/client_prefs.json`（原子写入 `.tmp` + `rename`），按服务和设备保存配置、会话索引、脚本、账号、订单缓存与未完成任务。
- **桌面与移动端保活**：macOS / Windows 支持系统托盘常驻、关闭窗口最小化到托盘与开机自启；Android 在开启接单时启动前台常驻通知服务（`DeviceService`）。

---

## 后台联动

设备上线后同步名称和接单开关。远程及到期自动恢复使用 100 分、wechat、不提取 Schema，远程查单将站点结果回传服务端，由服务端同步已支付订单和账号统计。删除账号时本机同时移除关联订单，单独删除订单时重新计算未付数量。

服务端下发 order.create.req 时可指定 account_key。指定后仅在该账号认领码池或实时建单，不跨账号回退。可用余额由 server.balance.sync 同步，客户端不重复扣款。

支付渠道按网关代码透传，支持范围由产品脚本决定。脚本按登录响应的 SHA-256 校验；客户端在 `client.hello` 上报当前摘要，服务端发现不一致时随 `server.welcome` 下发新脚本，客户端校验后热更新并持久化，重连即生效、无需重新登录。客户端仅在脚本校验通过后接单。

## 任务恢复与同步

- client_prefs.json 按服务、用户、设备和产品隔离缓存。client.hello 携带 cached_order_keys，按 order_key 合并 server.welcome，处理 removed_order_keys。服务端已付优先，本地已付未确认不能降级。保留最近 500 笔历史及全部未完成任务。仅账号列表完整时清理缺失账号。
- 待支付与过期后 5 分钟内每 20 秒查单。窗口外未完成最终核实的订单在恢复时继续查，只有确定未付才结束。查单失败返回 ok=false，不当作未付。恢复仅补查和通知，不重放站点建单。
- order.paid.notify 等待回执 10 秒，失败后 30 秒重试，累计最多 100 次自动尝试，支持手动重试。服务端已付快照视为确认。
- 建单回执仅发往原连接。会话切换或控制器销毁后，旧任务不得写入新会话。派单仅在未绑定码池且未启动站点建单时允许回复 NOT_STARTED，其他失败保持原请求号核实。

- 服务端接受 order.upsert 后发送 order.saved（order_key）。客户端只补发未确认的本地记录，已确认且明确删除的订单不再上传。

## 更新通知

启动读取安装包版本。握手上报 app_platform 和 app_version，服务端在连接与发布时按平台下发 app.update。依次比较主版本、次版本、修订号、构建号。新版本展示说明和下载链接，低于 min_version 时禁止开启全局接单。用户手动下载安装。
