# boss-server

Bun + Hono + Drizzle + PostgreSQL。服务只提供 HTTP。业务边界见[支付平台规范](../docs/payment-standard/boss-server.md)。

## 初始化

使用支持 Bun.cron 的 Bun（本地验证版本 1.4.5）。在本目录运行 `bun install --frozen-lockfile`，复制 `.env.example` 为 `.env`。DATABASE_URL 指向单独创建的 PostgreSQL 空库，不要对 payment 库运行迁移。APP_URL 填写核销服务能访问的平台地址。

| boss-server | client-server | 用途 |
| --- | --- | --- |
| ADMIN_API_KEY | API_KEY | 核销管理 |
| GATEWAY_API_KEY | GATEWAY_API_KEY | 建单和查单 |
| CALLBACK_SECRET | CALLBACK_SECRET | 支付回调签名 |

分别生成三个独立密钥，另设至少 32 字符的 APP_KEY。开发时留空 APP_KEY 会在重启后使会话失效。生产设置 NODE_ENV=production，并对商户通知配置出口访问限制。

1. 执行 `bun run db:migrate`。
2. 设置 SEED_ADMIN_EMAIL 和 SEED_ADMIN_PASSWORD，执行 `bun run seed:system` 后移除初始化凭证。仅本地演示可用 `bun run seed:demo`。
3. 执行 `bun run build && bun run start`。开发模式用 `bun run dev`。入口为 /admin/login、/merchant/login，探活为 /healthz。
4. 在后台新增 CNY 代收网关，适配器选 client-server，配置 `{"product_name":"douyin"}`。将网关绑定到通道，并配置产品与商户授权。演示产品 888 已绑定演示通道，仍需关联网关和在线设备。回调地址由平台生成。仅该适配器可用，代付需要另接支持代付的适配器。

## 计划任务

周期集中在 schedules.json。主进程不启动任务。先用 `bun run jobs` 预览并核对主机时区，或用 `bun run job order-reconcile` 单独执行。确认部署路径、配置文件和系统 cron 可用后，在任务主机执行 `bun run jobs --install`。调整周期或迁移路径后重新注册，移除任务时同步清理系统 crontab。执行失败检查 Pino 日志。持续无法确认的订单保留原请求号，需人工核实，切勿重复派单。

## 测试

运行 `bun run typecheck && bun test`。联测还需在 ../client-server 安装依赖，创建本机独立空库，库名形如 boss_test_01。将连接串传入 BOSS_TEST_DATABASE_URL 后执行 `bun run test:integration`。联测会写入迁移和演示记录，使用内存 SQLite 和模拟设备，保留测试库供检查。

## 升级核销资金功能

先备份 SQLite，按 [client-server 升级说明](../client-server/README.md#核销资金和回调) 部署设备和核销服务。已有 boss-server 库在更新后运行 `bun run seed:system` 补齐菜单和权限。按需给非管理员授予 verification.ledger.view。核销服务需单独注册 `bun run retry:install`，平台的 notify-retry 仅负责商户通知。

## 本地三端验收

在已安装三个项目依赖的 macOS 或 Linux 环境运行 `bun run test:local`。需要 PATH 中可用的 Bun、Flutter 3.50+（Dart 3.14+）、initdb、pg_ctl、createdb 和 openssl。以普通用户运行。无需配置数据库、账号、密钥或 .env。测试只使用临时库与回环端口，执行一次性任务，不安装系统任务。WebView 建单与支付结果是测试数据，不访问抖音。
