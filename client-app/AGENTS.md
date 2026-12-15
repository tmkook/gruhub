# Flutter 客户端开发约定

继承[仓库约定](../AGENTS.md)。先读[系统标准](OVERVIEW.md)，构建、签名与发布见 [README](README.md)。

- lib/ui 负责展示。lib/services 下 local_client_controller 管理任务和状态，ws_client_service 处理协议，local_prefs_store 管理本地缓存，webview_order_executor 执行站点操作。UI 不直接改缓存或发派单回执。
- 保持用户、设备、服务、产品及账号间会话隔离。手动浏览与后台无头视图并行，同账号后台任务串行。不得上传 Cookie 或写入日志。修改原生适配时检查 WebSessions.swift、web_sessions.rb 和 Android 桥接，禁止修改全局插件缓存。
- 按 order_key 增量合并，保留未完成任务和本地已付未确认记录。查单异常不能判未付，恢复不能重放建单。WS 变更同时检查 [服务端协议](../client-server/OVERVIEW.md)。
- 版本只改 pubspec.yaml。macOS 只发布 arm64。密钥、密码和本地配置不提交，不允许正式构建回退调试签名。
- 运行 `flutter analyze` 和 `flutter test`。涉及原生桥接或签名时验证对应平台构建与会话隔离。跨端流程在 boss-server 运行 `bun run test:local`。
