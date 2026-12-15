# client-app · 核销客户端

[系统标准](OVERVIEW.md) · [开发约定](AGENTS.md) · [核销服务](../client-server/README.md)

## 环境与运行

在本目录使用 Flutter 3.50+、Dart 3.14+。Android 准备 SDK 和 JDK 17，macOS 准备 Xcode 与 CocoaPods，Windows 准备 Visual Studio 的 C++ 桌面开发工具和 WebView2。

```sh
flutter doctor
flutter pub get --enforce-lockfile
flutter devices
flutter run -d macos
```

上例使用 macOS。其他平台将最后一行的 macos 换成 flutter devices 列出的设备 ID。登录时填写设备可达的核销服务根地址、核销账号、密码和设备名称。真机上的 localhost 指向设备自身。添加站点账号并完成登录，确认测试建单、设备和账号开关、余额与限额后再接单。

站点登录页、账号识别首页和充值页由 [client-server 产品配置](../client-server/src/config.ts) 提供。可在「设置 → 浏览器」修改本机地址，重新输入账号密码登录时会用服务端下发的地址覆盖。服务端根地址则填写在客户端登录界面。

## 本地验证与构建

先在相邻 client-server 安装 Bun 依赖，再执行 `flutter analyze` 和 `flutter test`。三端联测见 [支付平台验收](../boss-server/README.md#验证)。

| 平台 | 在对应系统中运行 |
| --- | --- |
| Android arm64 | 先加载签名环境，再运行 `flutter build apk --release --target-platform android-arm64` |
| macOS arm64 | `flutter build macos --release`，使用 macOS 14+ 验证账号隔离 |
| Windows x64 | `flutter build windows --release`，完整分发 Release 目录，单文件打包见工作流 |

Windows 使用 Visual Studio 2026 构建时，项目 CMake 仅对 flutter_inappwebview_windows 0.6.0 启用实验性协程兼容宏，避免 MSVC STL1011。升级插件后复查是否仍需此设置。

本地已配置签名时可在当前终端执行 `source android/.env.local`。签名文件和密码需另行备份，不能提交。工作流见 [Build Client App](../.github/workflows/build-client-app.yml)。

## GitHub Actions 打包

在仓库 Actions 选择 **Build Client App**，点击 Run workflow。默认 all 同时构建三端，也可单选 android、windows 或 macos。工作流位于 `.github/workflows/build-client-app.yml`，固定 Flutter 3.50.3，使用已提交的 pubspec.lock。

| 目标 | 下载产物 |
| --- | --- |
| Android arm64 | grupay-client-app-android-arm64.apk |
| Windows x64 | grupay-client-app-windows-x64.exe（NSIS 自解压到用户目录，需 WebView2 Runtime） |
| macOS arm64 | grupay-client-app-macos-arm64.zip（仅 Apple Silicon，解压保留 .app 目录） |

macOS 的 Release 和 Profile 构建由 pubspec.yaml 限定为 arm64。工作流打包前检查主程序和 Dart 代码架构。

在对应运行的 Artifacts 下载。混淆符号单独保存，排查崩溃时使用同一次构建的 symbols。Windows 未配置发行签名，macOS 未配置 Developer ID 签名和公证。

Android release 必须使用固定密钥。将密钥库文件的 Base64 配为 GitHub Secret `ANDROID_KEYSTORE_BASE64`，同时配置 `ANDROID_STORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`，妥善离线备份。本地构建用绝对路径环境变量 `ANDROID_KEYSTORE_PATH` 代替 Base64，其余三个同名环境变量保持一致。旧调试签名安装可能需要先备份数据再卸载。

发布前递增 pubspec.yaml 的 version（如 1.0.1+2，构建号也必须递增）。客户端读取安装包版本。配置 GitHub 变量 `RELEASE_BASE_URL` 和 Secret `RELEASE_UPLOAD_TOKEN` 与 client-server 一致。勾选 publish 可附带 notes，所选平台全部打包成功后依次上传安装包，运行摘要展示下载链接。各平台独立生效，部分上传失败可重跑发布任务。首次安装支持平台上报的版本后，在线或重连时可收到该平台更新提示，手动下载安装。

## 运行排障

- 离线时先检查服务端 /health、代理的 WebSocket 升级和设备绑定。脚本校验失败时重新登录。
- 桌面端关闭窗口后检查托盘，Android 检查前台服务通知。手动浏览与后台任务可并行。
- 重启后等待账号和订单同步。待确认的支付会补查或重发，不要通过清空本地缓存、删除账号或再次建单处理超时。
