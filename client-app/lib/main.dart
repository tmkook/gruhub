import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:tray_manager/tray_manager.dart' hide Image;
import 'package:window_manager/window_manager.dart';

import 'services/local_client_controller.dart';
import 'services/android_web_worker.dart';
import 'services/browser_task_manager.dart';
import 'services/webview_order_executor.dart';
import 'services/ws_client_service.dart';
import 'ui/app_shell.dart';
import 'ui/login_page.dart';
import 'ui/theme.dart';

bool get _isDesktop =>
    !kIsWeb && (Platform.isMacOS || Platform.isWindows || Platform.isLinux);

Window? _mainWindow;
TrayIcon? _trayIcon;
Menu? _trayMenu;
final List<MenuItem> _trayMenuItems = [];
bool _quitting = false;
bool _desktopInitialized = false;

@pragma('vm:entry-point')
Future<void> webSessionWorker() => runWebWorker();

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  final info = await PackageInfo.fromPlatform();
  LocalClientController.appVersion = info.buildNumber.isEmpty
      ? info.version
      : '${info.version}+${info.buildNumber}';
  runApp(const GruPayApp());
}

void _initDesktopWindowAndTray() {
  if (!_isDesktop || _desktopInitialized) return;
  _desktopInitialized = true;

  try {
    final window = WindowManager.instance.getCurrent();
    if (window != null) {
      _mainWindow = window;
      window.title = 'GRUPAY 核销客户端';
      window.setSize(const Size(760, 700).toNative(), false);
      window.minimumSize = const Size(340, 480).toNative();
      window.center();
      window.show();
      window.addListener((event) {
        if (event is WindowCloseRequestedEvent && !_quitting) {
          event.request.cancel();
          window.hide();
        }
      });
    }
  } catch (_) {}

  try {
    final trayIcon = TrayIcon.create();
    if (trayIcon != null) {
      _trayIcon = trayIcon;
      final iconPath = Platform.isWindows
          ? 'assets/icon.ico'
          : 'assets/icon.png';
      final iconImg = ImageAsset.fromAsset(iconPath);
      if (iconImg != null) {
        trayIcon.iconSize = const Size.square(18).toNative();
        trayIcon.icon = iconImg;
      }
      trayIcon.setTooltip('GRUPAY 核销客户端');

      final menu = Menu.create();
      if (menu != null) {
        _trayMenu = menu;
        _trayMenuItems.clear();

        final showItem = MenuItem.createWithLabelAndType(
          '打开客户端',
          MenuItemType.normal,
        );
        if (showItem != null) {
          showItem.addListener((event) {
            if (event is MenuItemClickedEvent) {
              _showMainWindow();
            }
          });
          _trayMenuItems.add(showItem);
          menu.addItem(showItem);
        }

        menu.addSeparator();

        final quitItem = MenuItem.createWithLabelAndType(
          '退出',
          MenuItemType.normal,
        );
        if (quitItem != null) {
          quitItem.addListener((event) {
            if (event is MenuItemClickedEvent) {
              _quitApp();
            }
          });
          _trayMenuItems.add(quitItem);
          menu.addItem(quitItem);
        }

        trayIcon.setContextMenu(menu);
      }

      trayIcon.setContextMenuTrigger(ContextMenuTrigger.none);
      trayIcon.addListener((event) {
        if (event is TrayIconClickedEvent) {
          if (Platform.isMacOS) {
            trayIcon.openContextMenu();
          } else {
            _showMainWindow();
          }
        } else if (event is TrayIconRightClickedEvent) {
          trayIcon.openContextMenu();
        } else if (event is TrayIconDoubleClickedEvent) {
          _showMainWindow();
        }
      });
      trayIcon.setVisible(true);
    }
  } catch (_) {
    // Tray may not be available in headless environments.
  }
}

void _showMainWindow() {
  final window = _mainWindow ?? WindowManager.instance.getCurrent();
  window?.show();
  window?.focus();
}

void _quitApp() {
  _quitting = true;
  try {
    _trayIcon?.setVisible(false);
    _trayIcon?.dispose();
    _trayMenu?.dispose();
  } catch (_) {}
  final window = _mainWindow ?? WindowManager.instance.getCurrent();
  if (Platform.isWindows && window != null) {
    try {
      window.close();
      Timer(const Duration(seconds: 2), () => exit(0));
      return;
    } catch (_) {}
  }
  exit(0);
}

class GruPayApp extends StatefulWidget {
  const GruPayApp({super.key, this.controller});

  final LocalClientController? controller;

  @override
  State<GruPayApp> createState() => _GruPayAppState();
}

class _GruPayAppState extends State<GruPayApp> with WidgetsBindingObserver {
  late final LocalClientController _controller;
  late final BrowserTaskManager _taskManager;
  late final bool _ownsController;
  WsClientService? _wsService;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _ownsController = widget.controller == null;
    _controller = widget.controller ?? LocalClientController();
    _taskManager = BrowserTaskManager(_controller);
    if (_ownsController) {
      WebViewOrderExecutor(_controller, taskManager: _taskManager).attach();
      _wsService = WsClientService(_controller)..attach();
      if (_isDesktop) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          _initDesktopWindowAndTray();
        });
      }
    }
    unawaited(_controller.init());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _wsService?.dispose();
    _taskManager.dispose();
    if (_ownsController) {
      _controller.dispose();
    }
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _controller.handleAppResumed();
    }
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return MaterialApp(
          title: 'GRUPAY 核销客户端',
          debugShowCheckedModeBanner: false,
          theme: buildGruPayTheme(),
          home: _controller.loggedIn
              ? AppShell(controller: _controller, taskManager: _taskManager)
              : LoginPage(controller: _controller),
        );
      },
    );
  }
}
