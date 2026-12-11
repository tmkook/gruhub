import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:launch_at_startup/launch_at_startup.dart';
import 'package:tray_manager/tray_manager.dart' hide Image;
import 'package:window_manager/window_manager.dart';

import 'models/client_models.dart';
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

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  if (_isDesktop) {
    try {
      launchAtStartup.setup(
        appName: 'GruPay Client',
        appPath: Platform.resolvedExecutable,
      );
    } catch (_) {}
  }

  runApp(const GruPayApp());
}

void _initDesktopWindowAndTray() {
  if (!_isDesktop || _desktopInitialized) return;
  _desktopInitialized = true;

  try {
    final window = WindowManager.instance.getCurrent();
    if (window != null) {
      _mainWindow = window;
      window.title = 'GRUPAY 客户端';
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
      final iconPath =
          Platform.isWindows ? 'assets/icon.ico' : 'assets/icon.png';
      final iconImg = ImageAsset.fromAsset(iconPath);
      if (iconImg != null) {
        trayIcon.iconSize = const Size.square(18).toNative();
        trayIcon.icon = iconImg;
      }
      trayIcon.setTooltip('GRUPAY 客户端');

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
  exit(0);
}

class GruPayApp extends StatefulWidget {
  const GruPayApp({super.key});

  @override
  State<GruPayApp> createState() => _GruPayAppState();
}

class _GruPayAppState extends State<GruPayApp> with WidgetsBindingObserver {
  final _navigatorKey = GlobalKey<NavigatorState>();
  final WsClientService _client = WsClientService();
  StreamSubscription<ClientNoticeEvent>? _noticeSub;
  LoginCredentials? _initialCredentials;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (_isDesktop) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _initDesktopWindowAndTray();
      });
    }
    _noticeSub = _client.notices.listen((event) {
      final overlay = _navigatorKey.currentState?.overlay;
      if (overlay != null && overlay.mounted) {
        showAppToastInOverlay(
          overlay,
          event.message,
          tone: event.isError ? ToastTone.error : ToastTone.info,
        );
      }
    });
    unawaited(_boot());
  }

  Future<void> _boot() async {
    final saved = await _client.boot();
    if (mounted && saved != null) {
      setState(() => _initialCredentials = saved);
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_noticeSub?.cancel());
    _client.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed &&
        _client.login != null &&
        !_client.online) {
      _client.connect();
    }
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      navigatorKey: _navigatorKey,
      title: 'GRUPAY 客户端',
      debugShowCheckedModeBanner: false,
      theme: buildGruPayTheme(),
      home: AnimatedBuilder(
        animation: _client,
        builder: (context, _) {
          if (_client.isLoggedIn) {
            return AppShell(client: _client);
          }
          return LoginPage(
            client: _client,
            initialCredentials: _initialCredentials,
          );
        },
      ),
    );
  }
}
