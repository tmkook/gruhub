# GRUPAY

商户通过 boss-server 建单，client-server 调度设备，client-app 在本机执行站点操作。支付确认经核销服务回传平台，由平台负责通知商户和结算。

| 系统 | 安装与运维 | 智能体约定 | 系统标准 |
| --- | --- | --- | --- |
| boss-server | [README](boss-server/README.md) | [AGENTS](boss-server/AGENTS.md) | [OVERVIEW](boss-server/OVERVIEW.md) |
| client-server | [README](client-server/README.md) | [AGENTS](client-server/AGENTS.md) | [OVERVIEW](client-server/OVERVIEW.md) |
| client-app | [README](client-app/README.md) | [AGENTS](client-app/AGENTS.md) | [OVERVIEW](client-app/OVERVIEW.md) |

## 本地联调

1. 从 client-server 开始，准备 SQLite 持久化目录和 API_KEY，启动后检查 `/health`。
2. 初始化 boss-server 的 PostgreSQL 库，配置 CLIENT_SERVER_URL 和相同的 CLIENT_SERVER_API_KEY。核销服务必须能访问 APP_URL。启动后检查 `/healthz`。
3. client-app 登录核销服务，添加站点账号并启用接单。平台绑定网关和通道，确认商户已授权，再使用手动建单。该操作会产生真实订单。
4. 仅验证流程时，安装三端依赖后在 boss-server 执行 `bun run test:local`，使用临时库与模拟站点。

生产环境分别配置支付平台计划任务和核销回调重试。商户资料在登录后的右上角账号菜单下载。
