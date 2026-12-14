# boss-server 支付平台

本规范适用于新目录 boss-server。原 payment 继续使用原规范和数据库。新服务使用独立 PostgreSQL 空库和新的 Drizzle 基线，不执行旧库升级或历史迁移。商户签名、订单号及 /api/payin、/api/payout、/api/order 保持 merchant-docking.md 契约。

## 目录与依赖
- src/index.ts 只启动 HTTP。app.ts 挂载 Hono 路由。routes/{admin,merchant,order,callback} 负责鉴权、参数、响应，views 负责 JSX。
- modules 按 order、routing、notify、settlement、wallet、merchant、catalog、statistics、system、rbac、verification 分组。产品、通道与网关共用 catalog。订单的创建、分发、状态推进、回调与补查独立维护。
- adapters/registry.ts 注册支付协议。clients/client-server 提供共享 HTTP 传输和响应校验。前者不读数据库，后者不依赖路由。library 放通用能力，middlewares 放 Hono 中间件。
- database/schema 只含平台业务。核销用户、资金、设备、账号、码池和 WS 由 client-server 独立管理。后台 /admin/verification 通过受权限控制的服务端 HTTP 访问，不向浏览器返回凭证。
- commands 为一次性命令，使用操作系统 crontab 统一部署，调度声明独立于应用代码。按分钟补查、过期、通知重试，按小时结算，按日统计、清理。支付状态和通知投递状态持久化于 orders。Pino 记录运行日志，订单审计保存在 order_request_logs。

## 对接
网关 adapter_uri 为 client-server，adapter_config 指定 product_name、extract_schema、timeout_ms。地址与凭证仅由部署配置提供。请求以分为单位，gateway_request_no 对应 order_no，trade_no 对应 gateway_no。新网关支付方式与核销 ptcode 统一为 cashier、wechat、alipay。旧网关的 wx、qrcode 只在读取配置时映射为 wechat、cashier，商户既有 pay_type 仍可路由。回调为 APP_URL/api/callback。验证 HMAC-SHA256(order_no:trade_no) 后通过只读查单核对交易号、金额和状态。平台向商户独立签名通知。只有明确未受理才允许切换网关，超时或冲突使用原请求号补查。查单与回调共享条件更新，已过期订单保留延迟支付窗口。

登录及个人资料路由由 routes/login.tsx、routes/profile.tsx 共享，管理端校验员工角色，商户端校验商户绑定与启用状态。modules/gateway 负责网关配置校验与管理，modules/routing 只做路由与适配器调用。test/integration.ts 在独立空测试库验证跨服务调用，生产进程不引入 client-server 源码。

建单参数校验失败或核销服务明确返回 accepted=false 时可切换网关。其他异常按结果未知处理。生产环境分别配置 APP_KEY、ADMIN_API_KEY、GATEWAY_API_KEY、CALLBACK_SECRET。商户通知按订单所属商户和应用查找密钥，禁止跨应用回退。

后台登录和账号维护通过服务端 Better Auth API 完成。不开放直接注册入口。系统初始化使用 seed:system，本地演示使用 seed:demo。商户通知只接受 HTTP(S) 地址，不跟随重定向。

## 核销资金升级

新服务采用 client-server/README.md 的预占、扣款和释放规则，替代旧 payment 不冻结的约定。核销资金仍由 client-server 独立持有。/admin/verification/ledger 展示只读核销流水，设备管理允许具有设备写权限的管理员发送自定义 JSON 消息。无交易号的建单超时仅在核销端明确确认占用到期后进入过期流程，普通 404 和网络异常继续保留待核实状态。

升级时用 seed:system 补齐内置菜单和权限，保留管理员已有菜单的名称、排序和启用状态。已有自定义角色按需授权 verification.ledger.view。

## 本地三端验收

在 boss-server 内执行 `bun run test:local`。测试自行创建随机端口、随机凭证的临时 PostgreSQL，使用内存 SQLite、仅监听回环地址的两个服务和 Flutter 测试进程。Flutter 复用 client-v2 的登录、接单、查单和签名支付通知逻辑，以本地测试实现代替站点 WebView。模拟商户对首个 Flutter 订单通知返回 503，校验重试签名、幂等标识和结算金额。一次性执行任务，不注册系统计划。退出时停止并清理专用临时库。
