# client-server · 核销服务

[系统标准与接口](OVERVIEW.md) · [开发约定](AGENTS.md) · [客户端部署](../client-app/README.md)

## 数据保留

首次升级前请备份 SQLite 数据库。启动迁移会移除账号的六个日统计列，用户、设备和账号的今日昨日统计按订单实时计算。服务启动和每天北京时间零点按创建时间直接删除满 7 天的全部订单，包括未结和待回调订单，同一任务按流水自身创建时间删除满 30 天的全部资金流水。清理不回退账面余额和累计用量。详见[日统计与订单保留](OVERVIEW.md#日统计与订单保留)。

## 初始化与启动

在本目录使用支持 Bun.cron 的 Bun。SQLite 随 Bun 提供，无需单独启动数据库。

```sh
bun install --frozen-lockfile
cp -n .env.example .env
```

编辑 [环境配置](.env.example) 后再启动。

| 配置 | 要点 |
| --- | --- |
| HOST、PORT、DB_PATH | 同机反代设置 HOST=127.0.0.1，未设置时沿用 Bun 默认监听地址。端口和库路径默认 8787、data/client-server.db。部署时持久化数据库目录 |
| API_KEY | 与支付平台 CLIENT_SERVER_API_KEY 一致，管理请求、核销回调和重试任务共用 |
| DEFAULT_USER_PASSWORD、DEFAULT_PRODUCT | 首次建库初始化 admin 和产品，启动前设置独立强密码。已有账号不受改动影响 |

开发运行 `bun run dev`，生产运行 `bun run start`。检查 `curl -fsS http://127.0.0.1:8787/health`。代理需支持 `/ws/client` 的 WebSocket 升级，外网使用 HTTPS 和 WSS。限制调试台 `/debug` 的访问范围。

## 核销资金和回调

- SQLite 在启动时自动迁移。升级前做一致性备份，避免运行中仅复制 WAL 模式的主库文件。涉及资金功能时先升级客户端，再升级本服务，最后启用平台网关。删除用户、设备或账号可能级联删除订单和流水，先导出需保留的记录。
- 生产在本目录设置 PORT 和 API_KEY 后执行 `bun run retry:install` 注册每分钟的系统任务。单次重试用 `bun run retry`，会实际发送回调。服务启动不自动安装。检查输出 sent、failed，以及平台 APP_URL 是否可达。
- 无可用设备时检查健康接口、设备开关、产品、账号限额、可用余额与占用。结果未知时保留原订单号，避免重复派单。
- 更新 scripts/douyin.js 后重启服务即可：客户端重连时在 `client.hello` 上报脚本摘要，服务端随 `server.welcome` 下发新脚本并热更新。修改协议后运行 `bun run typecheck && bun test`，联测见 [支付平台](../boss-server/README.md#验证)。

## 客户端版本托管

- 配置 `RELEASE_BASE_URL` 为客户端可访问的 HTTPS 服务根地址，`RELEASE_UPLOAD_TOKEN` 为独立随机密钥，缺少任一项时禁用上传。将 `RELEASE_DIR`（默认数据库同级的 releases）挂载到持久卷并备份。单实例运行，反向代理需放行上传大小与超时。
- GitHub Actions 的同名变量与密钥保持一致，上传凭证独立于 API_KEY。启动及上传后扫描历史包。检查推送时核对平台、版本和构建号。上传限制与重试规则见[接口标准](OVERVIEW.md#客户端版本托管)。
