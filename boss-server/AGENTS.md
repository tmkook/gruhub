# 支付平台开发约定

继承[仓库约定](../AGENTS.md)。先读[系统标准](OVERVIEW.md)，部署和验收见 [README](README.md)。

## 代码边界

- src/index.ts 启动服务，src/app.ts 组装 Hono。routes 处理认证、参数和响应，views 负责 JSX，modules 维护业务规则和事务。登录和个人资料由两套后台共用，保留员工、商户身份和数据范围校验。
- 路由校验输入格式，中间件检查身份和准入，业务模块处理领域规则与事务。业务方法不依赖 Hono Context。商户 API 通过响应体 code 表达业务结果，错误码见[商户接口契约](merchant-docking.md)。
- adapters/registry.ts 注册协议。adapters/client-server 负责网关映射，clients/client-server 负责 HTTP 传输。禁止跨系统直接读库。核销管理走 modules/verification，浏览器不得拿到服务端凭证。
- database/schema 和 drizzle 维护 PostgreSQL 结构。任务入口在 src/commands，周期集中在 schedules.json。修改权限和菜单时兼顾存量种子同步，不覆盖自定义菜单。

## 改动检查

- 支付以有效回调驱动。保持网关请求号稳定、金额按分、重复通知幂等。过期和关单不查核销端。冲正、流水和审计同事务，人工回调只在回调管理操作。
- 修改商户签名、字段或错误码时先更新[商户对接文档](merchant-docking.md)。下载文件按角色限定，内部规范与配置不得作为附件公开。
- 运行 `bun run typecheck && bun test`。涉及模板样式运行 `bun run build`，跨系统或账务改动运行 `bun run test:local`。不要用生产库、生产任务验证。
