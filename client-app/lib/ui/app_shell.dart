import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import '../services/browser_fingerprint.dart';
import '../services/browser_task_manager.dart';
import '../services/local_client_controller.dart';
import '../services/web_session.dart';
import 'browser_tasks_page.dart';
import 'fingerprint_dialogs.dart';
import 'home_page.dart';
import 'orders_page.dart';
import 'settings_page.dart';
import 'theme.dart';

class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.controller, this.taskManager});

  final LocalClientController controller;
  final BrowserTaskManager? taskManager;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  static const _titles = ['首页', '订单', '任务', '设置'];

  int _tabIndex = 0;
  StreamSubscription<UiNotice>? _noticeSub;
  late final BrowserTaskManager _taskManager;
  late final bool _ownsTaskManager;

  @override
  void initState() {
    super.initState();
    _ownsTaskManager = widget.taskManager == null;
    _taskManager = widget.taskManager ?? BrowserTaskManager(widget.controller);
    _taskManager.onRequestSwitchToTasksTab = _switchToTasksTab;
    _noticeSub = widget.controller.notices.listen((event) {
      if (!mounted) return;
      final overlay = Overlay.maybeOf(context, rootOverlay: true);
      if (overlay != null) {
        showAppToast(overlay, event.message, tone: event.tone);
      }
    });
  }

  void _switchToTasksTab() {
    if (mounted && _tabIndex != 2) {
      setState(() => _tabIndex = 2);
    }
  }

  @override
  void dispose() {
    if (_taskManager.onRequestSwitchToTasksTab == _switchToTasksTab) {
      _taskManager.onRequestSwitchToTasksTab = null;
    }
    if (_ownsTaskManager) {
      _taskManager.dispose();
    }
    unawaited(_noticeSub?.cancel());
    super.dispose();
  }

  Future<void> _openNewSessionWithPicker({DeviceProfile? initialProfile}) async {
    final ctrl = widget.controller;
    final picked = await showDeviceFingerprintPicker(
      context,
      profiles: ctrl.devices,
      initialProfile: initialProfile,
    );
    if (!mounted || picked == null) return;
    await _openBrowser(
      profile: picked.device,
      fingerprint: picked.fingerprint,
    );
  }

  Future<void> _openBrowser({
    String? accountId,
    DeviceProfile? profile,
    BrowserFingerprint? fingerprint,
  }) async {
    final ctrl = widget.controller;
    final account = accountId == null
        ? null
        : ctrl.accounts.where((a) => a.id == accountId).firstOrNull;
    if (accountId != null && account == null) return;

    final device =
        profile ??
        (account != null
            ? ctrl.devices.where((d) => d.id == account.deviceId).firstOrNull
            : null) ??
        ctrl.devices.first;

    final key = accountId ?? await ctrl.draftAccountId(device.id);
    if (!mounted) return;
    final sessionId = ctrl.webSessionId(key);
    final fp =
        fingerprint ??
        ctrl.ensureFingerprint(sessionId, fallbackDevice: device);
    if (fingerprint != null) {
      ctrl.saveFingerprint(sessionId, fingerprint);
    }

    final legacy = await WebSession.legacy;
    if (!mounted) return;
    if (!legacy) {
      _taskManager.openOrFocusTab(
        accountKey: key,
        sessionId: sessionId,
        deviceProfile: device,
        fingerprint: fp,
        account: account,
        activate: true,
        switchShellTab: true,
      );
      return;
    }

    // 极老 Android（WebSession.legacy）保留独立进程回退
    try {
      await ctrl.browse(key, (id) async {
        if (!mounted) return;
        final script = ctrl.scriptManager.activeSource;
        final devices = List<DeviceProfile>.from(ctrl.devices);
        var activeDevice = device;
        var activeFp = fp;
        Future<bool> event(Map<String, dynamic> data) async {
          if (!mounted ||
              ctrl.webSessionId(key) != id ||
              !ctrl.isBrowsing(key)) {
            return false;
          }
          if (data['action'] == 'save') {
            final rawDevice = data['device'];
            final rawFp = data['fingerprint'];
            final targetFp = rawFp is Map
                ? BrowserFingerprint.fromJson(Map<String, dynamic>.from(rawFp))
                : activeFp;
            final targetDevice = rawDevice is Map
                ? DeviceProfile.fromJson(Map<String, dynamic>.from(rawDevice))
                : activeDevice;
            return ctrl.saveLoggedInAccount(
              accountId: accountId,
              newAccountId: key,
              device: targetDevice,
              fingerprint: targetFp,
              externalId: data['externalId'].toString(),
              nickname: data['nickname'].toString(),
              balance: (data['balance'] as num?)?.toInt() ?? 0,
              avatarUrl: data['avatarUrl']?.toString(),
              userAgent: data['userAgent']?.toString(),
            );
          }
          if (data['action'] == 'setDevice') {
            final rawDevice = data['device'];
            final rawFp = data['fingerprint'];
            if (rawDevice is! Map) return false;
            final next = DeviceProfile.fromJson(
              Map<String, dynamic>.from(rawDevice),
            );
            final nextFp = rawFp is Map
                ? BrowserFingerprint.fromJson(Map<String, dynamic>.from(rawFp))
                : FingerprintGenerator.generate(next);
            if (account == null) {
              activeDevice = next;
              activeFp = nextFp;
              ctrl.saveFingerprint(id, nextFp);
              return true;
            }
            return ctrl.updateAccountDevice(
              accountId: key,
              device: next,
              fingerprint: nextFp,
            );
          }
          if (account == null || data['action'] != 'record') return false;
          ctrl.recordOrderAttempt(
            accountId: key,
            amount: data['amount'],
            channel: PayChannel.values.byName(data['channel']),
            result: WebViewCreateResult.fromMap(data),
            isTest: true,
          );
          return true;
        }

        await WebSession.withBrowser(
          id,
          () => unawaited(
            WebSession.worker.invokeMethod<void>('close', {'id': id}),
          ),
          () => WebSession.isolated({
            'action': 'browser',
            'id': id,
            'script': script,
            'account': account?.toSyncMap(),
            'device': device.toJson(),
            'fingerprint': fp.toJson(),
            'devices': devices.map((d) => d.toJson()).toList(),
          }, event: event),
        );
      });
    } catch (e) {
      if (mounted) ctrl.emitNotice('浏览器已关闭：$e', tone: BadgeTone.warn);
    }
  }

  @override
  Widget build(BuildContext context) {
    final width = MediaQuery.sizeOf(context).width;
    final isMobile = width < 640;
    final ctrl = widget.controller;
    final isOnline = ctrl.online;
    final linkText = isOnline
        ? '${ctrl.pingMs}ms'
        : (ctrl.reconnecting ? '重连中' : '离线');
    final linkTone = isOnline
        ? BadgeTone.success
        : (ctrl.reconnecting ? BadgeTone.warn : BadgeTone.neutral);

    return AnimatedBuilder(
      animation: _taskManager,
      builder: (context, _) {
        final tabCount = _taskManager.tabs.length;

        final body = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: EdgeInsets.fromLTRB(
                isMobile ? 16 : 24,
                isMobile ? 14 : 20,
                isMobile ? 16 : 24,
                12,
              ),
              child: Row(
                children: [
                  Text(
                    _titles[_tabIndex],
                    style: TextStyle(
                      fontSize: isMobile ? 19 : 21,
                      fontWeight: FontWeight.w700,
                      letterSpacing: -0.3,
                    ),
                  ),
                  const Spacer(),
                  if (_tabIndex == 0) ...[
                    PillBadge(
                      text: ctrl.deviceReady ? '接单中' : '未开启',
                      tone: ctrl.deviceReady
                          ? BadgeTone.success
                          : BadgeTone.neutral,
                    ),
                    const SizedBox(width: 6),
                    PillBadge(text: linkText, tone: linkTone),
                  ],
                  if (_tabIndex == 2 && tabCount > 0)
                    PillBadge(
                      text: '$tabCount 个活跃会话',
                      tone: BadgeTone.info,
                      showDot: false,
                    ),
                ],
              ),
            ),
            Expanded(
              child: Padding(
                padding: EdgeInsets.symmetric(horizontal: isMobile ? 12 : 20),
                child: IndexedStack(
                  index: _tabIndex,
                  children: [
                    ValueListenableBuilder<DateTime>(
                      valueListenable: widget.controller.clock,
                      builder: (_, _, _) => HomePage(
                        controller: widget.controller,
                        onAddAccount: ([profile]) =>
                            _openNewSessionWithPicker(initialProfile: profile),
                        onOpenBrowser: (id) => _openBrowser(accountId: id),
                      ),
                    ),
                    ValueListenableBuilder<DateTime>(
                      valueListenable: widget.controller.clock,
                      builder: (_, _, _) =>
                          OrdersPage(controller: widget.controller),
                    ),
                    BrowserTasksPage(
                      controller: widget.controller,
                      taskManager: _taskManager,
                      onNewSession: _openNewSessionWithPicker,
                      onOpenAccount: (id) => _openBrowser(accountId: id),
                    ),
                    SettingsPage(controller: widget.controller),
                  ],
                ),
              ),
            ),
          ],
        );

        if (isMobile) {
          return Scaffold(
            body: SafeArea(bottom: false, child: body),
            bottomNavigationBar: Container(
              decoration: const BoxDecoration(
                color: GruPayColors.surface,
                border: Border(top: BorderSide(color: GruPayColors.border)),
              ),
              child: NavigationBar(
                height: 58,
                backgroundColor: GruPayColors.surface,
                indicatorColor: GruPayColors.primarySoft,
                selectedIndex: _tabIndex,
                onDestinationSelected: (i) => setState(() => _tabIndex = i),
                destinations: [
                  const NavigationDestination(
                    icon: Icon(Icons.home_outlined),
                    selectedIcon: Icon(Icons.home, color: GruPayColors.primary),
                    label: '首页',
                  ),
                  const NavigationDestination(
                    icon: Icon(Icons.receipt_long_outlined),
                    selectedIcon: Icon(
                      Icons.receipt_long,
                      color: GruPayColors.primary,
                    ),
                    label: '订单',
                  ),
                  NavigationDestination(
                    icon: Badge(
                      isLabelVisible: tabCount > 0,
                      label: Text('$tabCount'),
                      child: const Icon(Icons.public_outlined),
                    ),
                    selectedIcon: Badge(
                      isLabelVisible: tabCount > 0,
                      label: Text('$tabCount'),
                      child: const Icon(
                        Icons.public,
                        color: GruPayColors.primary,
                      ),
                    ),
                    label: '任务',
                  ),
                  const NavigationDestination(
                    icon: Icon(Icons.tune_outlined),
                    selectedIcon: Icon(Icons.tune, color: GruPayColors.primary),
                    label: '设置',
                  ),
                ],
              ),
            ),
          );
        }

        return Scaffold(
          body: Row(
            children: [
              Container(
                width: 164,
                decoration: const BoxDecoration(
                  color: GruPayColors.surface,
                  border: Border(right: BorderSide(color: GruPayColors.border)),
                ),
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 16,
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _SidebarNavButton(
                      icon: Icons.home_outlined,
                      label: '首页',
                      selected: _tabIndex == 0,
                      onTap: () => setState(() => _tabIndex = 0),
                    ),
                    const SizedBox(height: 4),
                    _SidebarNavButton(
                      icon: Icons.receipt_long_outlined,
                      label: '订单',
                      selected: _tabIndex == 1,
                      onTap: () => setState(() => _tabIndex = 1),
                    ),
                    const SizedBox(height: 4),
                    _SidebarNavButton(
                      icon: Icons.public_outlined,
                      label: '任务',
                      badgeCount: tabCount,
                      selected: _tabIndex == 2,
                      onTap: () => setState(() => _tabIndex = 2),
                    ),
                    const SizedBox(height: 4),
                    _SidebarNavButton(
                      icon: Icons.tune_outlined,
                      label: '设置',
                      selected: _tabIndex == 3,
                      onTap: () => setState(() => _tabIndex = 3),
                    ),
                  ],
                ),
              ),
              Expanded(child: body),
            ],
          ),
        );
      },
    );
  }
}

class _SidebarNavButton extends StatelessWidget {
  const _SidebarNavButton({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
    this.badgeCount = 0,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;
  final int badgeCount;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(10),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: selected ? GruPayColors.primarySoft : Colors.transparent,
          borderRadius: BorderRadius.circular(10),
        ),
        child: Row(
          children: [
            Icon(
              icon,
              size: 18,
              color: selected ? GruPayColors.primary : GruPayColors.muted,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                label,
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                  color: selected ? GruPayColors.primary : GruPayColors.muted,
                ),
              ),
            ),
            if (badgeCount > 0)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                decoration: BoxDecoration(
                  color: selected
                      ? GruPayColors.primary
                      : GruPayColors.border,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  '$badgeCount',
                  style: TextStyle(
                    fontSize: 11,
                    fontWeight: FontWeight.w600,
                    color: selected ? Colors.white : GruPayColors.muted,
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
