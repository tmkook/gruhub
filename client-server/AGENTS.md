# 核销服务开发约定

继承[仓库约定](../AGENTS.md)。先读[系统和接口标准](OVERVIEW.md)，部署见 [README](README.md)。

- src/index.ts 处理启动与 WS 升级，app.ts 处理 HTTP，ws-hub.ts 维护连接、派单和回执。db.ts 管理 SQLite 读写，migrations.ts 负责启动迁移，funds.ts 维护资金。不要在 HTTP 或 WS 层重复记账。
- 管理 API_KEY、设备 Token、发布密钥分别使用。账号和订单须核对用户、设备、产品归属。Cookie、商户密钥和上游通知地址不下发给无关设备。
- 同一平台订单号不得重复派单。APP 未建单成功（非 UNSUPPORTED_PTCODE）且占用未绑定时，释放占用并在总超时预算内排除该账号继续轮询下一个可用账号/设备/用户。首次确认支付需原子更新状态、余额、流水与统计，迟付和重复回调都要测试。
- 脚本变更同步检查 scripts/douyin.js、src/config.ts 和客户端脚本摘要校验。修改 WS 信封或缓存恢复时检查相邻 client-app，修改回调或建单时检查 boss-server 适配器。
- 运行 `bun run typecheck && bun test`。测试使用临时目录和隔离数据库，避免向真实设备推送版本或重试通知。跨系统验收在 boss-server 运行 `bun run test:local`。
