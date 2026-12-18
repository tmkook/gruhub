# boss-server · 支付平台

[系统标准](OVERVIEW.md) · [开发约定](AGENTS.md) · [核销服务](../client-server/README.md)

## 初始化与启动

从本目录运行。准备支持 Bun.cron 的 Bun（已验证 1.4.5）和独立 PostgreSQL 数据库。首次部署先启动核销服务。

```sh
bun install --frozen-lockfile
cp -n .env.example .env
```

按 [环境模板](.env.example) 修改配置，已有环境保留原密钥。

| 配置 | 用途 |
| --- | --- |
| DATABASE_URL | 新部署指向独立空库，升级前备份 |
| APP_URL | 核销服务能回连的支付平台地址，供 /api/callback 使用 |
| CLIENT_SERVER_URL、CLIENT_SERVER_API_KEY | 核销地址和对应 API_KEY |
| APP_KEY | 独立、固定、至少 32 字符，开发时留空会导致重启后会话失效 |
| HOST、PORT、TZ | 默认 127.0.0.1、3333、Asia/Shanghai |

1. 运行 `bun run db:migrate`。首次设置 SEED_ADMIN_EMAIL、SEED_ADMIN_PASSWORD，运行 `bun run seed:system` 后移除初始化凭证。仅本地演示使用 `bun run seed:demo`。
2. 开发用 `bun run dev`。生产设 `NODE_ENV=production`，限制商户通知出口访问，运行 `bun run build && bun run start`，另行安装计划任务。
3. 探活 `GET /healthz`，后台入口 `/admin/login`、`/merchant/login`。配置 CNY 代收网关，手填适配器 `client-server` 和 JSON 配置 `{}`，使用默认抖音产品和 60 秒建单超时，按需开启拉起支付 App。绑定通道、产品和商户授权。演示产品 888 仍需关联网关和在线设备。
4. 两端「手动建单」默认 100 分，会真实结算。通知发往 `APP_URL/test/notify`，该测试地址对 GET 和 POST 固定返回 `success`，不验签、不修改订单。测试商户实际接收端请走商户 API。

## 网关回调 IP 白名单

升级先运行 `bun run db:migrate`。存量网关默认不限制来源。直接连接按对端 IP 判断。使用反向代理时，将 `CALLBACK_PROXY_IP` 设置为直连 Boss 的代理 IP，代理必须用真实来源覆盖 X-Real-IP。仅信任这个代理传来的单一 IP，头缺失或无效时，配置白名单的网关拒绝回调。其他连接忽略转发头。

## pgpay

配置公网 HTTPS 的 APP_URL，在后台网关 adapter_config 中填写 key、secret 和 channel。凭证存放在网关 JSON 配置中，限制数据库及备份访问权限。将出口 IP 交运营加白，获取 PayChannelId。开放 POST /api/callback/pgpay。回调遵循网关公共白名单，按商户凭证验签后查单确认。

## 计划任务与排障

周期见 [schedules.json](schedules.json)。开发进程每秒检查一次，到点开启子进程，同任务避免重叠，启动不补跑。会真实写库和发送通知，开发环境避免再装 cron。

**生产 start 只启动 HTTP。** 在任务主机核对主机时区、部署路径、配置和 crontab，执行 `bun run jobs` 预览，执行 `bun run jobs --install` 注册。调整周期或迁移路径后重新注册，移除旧任务。查看 Pino 日志确认执行结果。

| 默认时间 | 任务 | 排查方向 |
| --- | --- | --- |
| 每分钟 | order-expire | 检查有效期和关单时限，单次执行用 `bun run job order-expire` |
| 每分钟 | notify-retry | 仅重试商户通知。核销回调另见 [核销服务](../client-server/README.md) |
| 每小时整点 | settlement | 检查订单是否已付、是否到结算时点及钱包流水 |
| 每日 00:10 | stats-daily | 汇总昨天。补算缺失日期或跨日冲正用 `STAT_DATE=YYYYMMDD bun run job stats-daily` |
| 每日 03:00 | cleanup | 创建满 7 天的订单软删除，物理删除仍按软删除时间、归档配置和订单状态执行 |

## 升级与资料下载

升级核销资金功能先备份 SQLite，依次升级客户端、核销服务、平台。存量库用 `bun run seed:system` 补齐权限，按需授予 verification.ledger.view。只同步历史统计与人工回调菜单可用 `bun run seed:menus`。

部署时随服务保留根目录的 [商户对接文档](MERCHANT_API.md)、[商户操作手册](MERCHANT.md) 和[后台操作手册](ADMIN.md)。登录后在右上角账号菜单下载，后台操作手册仅员工可见。反向代理仅转发应用请求，不开放项目目录。

## 验证

- `bun run typecheck && bun test` 检查类型与单元测试。
- `bun run test:integration` 需要安装相邻 client-server 依赖，将 BOSS_TEST_DATABASE_URL 指向独立空库（如 boss_test_01）。会写入测试记录并保留测试库。
- `bun run test:local` 在 macOS 或 Linux 普通用户下运行。先安装三个系统依赖，PATH 需有 Bun、Flutter 3.50+、Dart 3.14+、initdb、pg_ctl、createdb 和 openssl。使用临时 PostgreSQL、内存 SQLite 和回环端口，模拟站点建单与付款，验证通知重试和结算。退出清理临时库，不安装 cron。
