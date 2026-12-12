# GruPay

四方支付网关与上游核销系统（Bun + Hono + PostgreSQL + Flutter 客户端）。

---

## 目录结构

```text
.
├── payment/                # 支付网关与管理/商户后台服务端（Bun + Hono + Drizzle）
├── client/                 # 核销客户端（Flutter：Android / iOS / macOS / Windows）
├── docs/
│   ├── payment-standard/   # 支付系统架构、对接与运营规范
│   ├── douyin-standard/    # 抖音统一网关（douyin）适配器规范
│   └── hono-best-practices/# Hono 开发规范
└── .github/workflows/      # 客户端多端构建 workflow（build-client.yml）
```

---

## 线上部署指南（`payment/`）

### 1. 运行环境要求

- **Bun** `>= 1.4`
- **PostgreSQL** `>= 16`
- **反向代理**（Nginx / Caddy，负责 HTTPS 终结与 WebSocket `/ws/client` 转发）
- **systemd**（托管常驻服务进程）

### 2. 首次部署

```bash
# 1. 服务器准备目录并同步代码
mkdir -p /opt/grupay/payment /var/log/grupay

# 2. 配置环境变量（参考 payment/.env.example，切勿提交到仓库）
cp /opt/grupay/payment/.env.example /opt/grupay/payment/.env
chmod 600 /opt/grupay/payment/.env
# 编辑 .env：设置 NODE_ENV=production、真实 APP_URL、随机强 APP_KEY、生产 DATABASE_URL

# 3. 安装依赖与构建静态样式
cd /opt/grupay/payment
bun install --frozen-lockfile
bun run css:build

# 4. 执行数据库迁移与系统初始化（菜单、角色、默认系统设置）
bun run db:migrate
bun run seed:system
```

### 3. systemd 服务配置

创建 `/etc/systemd/system/grupay-payment.service`：

```ini
[Unit]
Description=GruPay Payment Server
After=network.target postgresql.service
Requires=postgresql.service

[Service]
Type=simple
WorkingDirectory=/opt/grupay/payment
EnvironmentFile=/opt/grupay/payment/.env
ExecStart=/usr/local/bin/bun src/index.ts
Restart=always
RestartSec=3
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
```

启用并启动服务：

```bash
systemctl daemon-reload
systemctl enable --now grupay-payment.service
systemctl status grupay-payment.service
```

### 4. Crontab 定时任务配置

服务端采用「**单常驻 HTTP/WSS 进程 + 外部短生命周期命令**」架构，在服务器 `crontab -e` 中配置以下 4 个纯 DB/HTTP 任务（内部均带 PostgreSQL 咨询锁，防并发重入）：

```cron
SHELL=/bin/bash
PATH=/usr/local/bin:/usr/bin:/bin

# 每分钟重试失败的商户异步通知
* * * * * cd /opt/grupay/payment && /usr/local/bin/bun src/commands/notify-retry.ts >> /var/log/grupay/notify-retry.log 2>&1
# 每小时执行批量结算
0 * * * * cd /opt/grupay/payment && /usr/local/bin/bun src/commands/settlement.ts >> /var/log/grupay/settlement.log 2>&1
# 每日 00:05 汇总前一日商户与网关日统计
5 0 * * * cd /opt/grupay/payment && /usr/local/bin/bun src/commands/stats-daily.ts >> /var/log/grupay/stats-daily.log 2>&1
# 每日 03:30 归档清理超过保留期的历史数据
30 3 * * * cd /opt/grupay/payment && /usr/local/bin/bun src/commands/cleanup.ts >> /var/log/grupay/cleanup.log 2>&1
```

> **重要**：上游订单查单与超时/关单（`upstream-poll.service.ts` + `expiryService.expireOverdue`）**已内置在常驻进程中每 20 秒执行**，不要把 `expire-orders.ts` 放进外部 crontab 跑抖音订单，因为独立 CLI 进程内没有 WSS 设备连接池。

### 5. 日常发版更新

```bash
# 1. 本地验收（类型检查 + 单元测试 + 若改了视图样式则重新构建 CSS）
cd payment
bunx tsc --noEmit
bun test
bun run css:build

# 2. 增量同步代码与静态资源到线上（严禁覆盖线上 .env 和 node_modules）
rsync -avz --delete --exclude='.DS_Store' \
  -e "ssh -i ~/.ssh/<YOUR_KEY>" \
  ./src/ root@<SERVER_IP>:/opt/grupay/payment/src/

rsync -avz --delete --exclude='.DS_Store' \
  -e "ssh -i ~/.ssh/<YOUR_KEY>" \
  ./public/ root@<SERVER_IP>:/opt/grupay/payment/public/

# 若 package.json / bun.lock 有变更，同步后在服务器执行 bun install --frozen-lockfile
# 若 drizzle/ 有新迁移，同步后在服务器执行 bun run db:migrate

# 3. 重启服务并检查状态
ssh -i ~/.ssh/<YOUR_KEY> root@<SERVER_IP> \
  "systemctl restart grupay-payment.service && sleep 2 && systemctl status grupay-payment.service --no-pager -n 15"
```

---

## 客户端打包（`client/`）

推送至 `main` 或在 GitHub Actions 手动触发 `.github/workflows/build-client.yml` 即可构建各平台安装包（本地调试可在 `client/` 下使用标准 Flutter 命令运行）。

---

## 重点注意事项

1. **严禁随意更换线上 `APP_KEY`**：
   - `APP_KEY` 同时用于 Better Auth 会话签名和上游核销账号 Cookie 的 AES-256-GCM（HKDF 派生）加密。修改 `APP_KEY` 会导致**所有已保存的核销账号 Cookie 无法解密**，需要全部重新扫码授权。
2. **保持单实例运行（不要盲目多进程/多机横向扩容）**：
   - 核销设备的 WSS 长连接池保存在常驻进程内存中（`modules/client/socket.ts`）。多实例部署会导致 HTTP 建单/查单落到没有对应设备连接的实例上，报「没有可用的在线核销设备」。
3. **反向代理必须正确配置 WebSocket 与真实 IP 透传**：
   - `/ws/client` 路径必须配置 `Upgrade` / `Connection: upgrade` 及较长读写超时（建议 `>= 3600s`），避免设备频繁断线重连。
   - 必须透传 `X-Forwarded-For` / `X-Real-IP`，否则商户开放接口的 IP 白名单校验会全部读到 `127.0.0.1`。
4. **同步代码切勿覆盖生产 `.env` 和 `node_modules`**：
   - 线上 `.env` 与 `node_modules`（Linux 架构原生依赖）与本地 macOS 不同，使用 `rsync` 时只同步 `src/`、`public/`、`drizzle/` 等目录，或在同步根目录时显式 `--exclude='.env' --exclude='node_modules'`。
5. **视图样式变更必须重新编译 CSS**：
   - 修改 `payment/src/views/` 中用到的 Tailwind 类名后，必须在发版前执行 `bun run css:build` 并同步 `payment/public/static/themes/`，否则线上新增样式不会生效。
6. **抖音网关配置要点**：
   - 统一使用 `adapter_uri = "douyin"`，渠道（`wx` / `alipay` / `qrcode`）由网关自身的 `pay_type` 决定，内部自动轮询 `h5` / `pc` 入口并在非登录失效异常时自动切换备用入口；同一账号全入口均失败会自动暂停分配（`ready_status = false`）。
   - `adapter_config` 仅需填写 `{"authorizationUrl": "https://www.douyin.com/pay"}`。
7. **订单两阶段超时与关单配置**：
   - 系统设置中 `order_expiry_minutes`（默认 `5` 分钟）控制 `processing → expired`（到期停止 20 秒高频轮询，仍保留人工查单/延迟回调补单窗口）；
   - `order_close_minutes`（默认 `1440` 分钟 / 1 天）控制兜底查单后彻底 `closed`（绝对终态，不可再操作并通知商户）。
8. **日志与磁盘维护**：
   - `/var/log/grupay/*.log` 建议配合 `logrotate` 定期轮转截断，避免长期累积占满磁盘。
