import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import '../services/local_client_controller.dart';
import '../services/web_session.dart';
import 'home_page.dart';
import 'isolated_webview_page.dart';
import 'logs_page.dart';
import 'orders_page.dart';
import 'settings_page.dart';
import 'theme.dart';

class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.controller});

  final LocalClientController controller;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  static const _titles = ['首页', '订单', '日志', '设置'];

  int _tabIndex = 0;
  StreamSubscription<UiNotice>? _noticeSub;

  @override
  void initState() {
    super.initState();
    _noticeSub = widget.controller.notices.listen((event) {
      if (!mounted) return;
      final overlay = Overlay.maybeOf(context, rootOverlay: true);
      if (overlay != null) {
        showAppToast(overlay, event.message, tone: event.tone);
      }
    });
  }

  @override
  void dispose() {
    unawaited(_noticeSub?.cancel());
    super.dispose();
  }

  Future<void> _openBrowser({String? accountId, DeviceProfile? profile}) async {
    final ctrl = widget.controller;
    final device = profile ?? ctrl.devices.first;
    final key = accountId ?? await ctrl.draftAccountId(device.id);
    if (!mounted) return;
    try {
      await ctrl.browse(key, (id) async {
        if (!mounted) return;
        final account = ctrl.accounts
            .where((a) => a.id == accountId)
            .firstOrNull;
        if (accountId != null && account == null) return;
        final url = account == null
            ? ctrl.config.defaultLoginUrl
            : ctrl.config.defaultPayUrl;
        final script = ctrl.scriptManager.activeSource;
        Future<bool> event(Map<String, dynamic> data) async {
          if (!mounted ||
              ctrl.webSessionId(key) != id ||
              !ctrl.isBrowsing(key)) {
            return false;
          }
          if (data['action'] == 'save') {
            return ctrl.saveLoggedInAccount(
              accountId: accountId,
              newAccountId: key,
              device: device,
              externalId: data['externalId'].toString(),
              nickname: data['nickname'].toString(),
              balance: (data['balance'] as num?)?.toInt() ?? 0,
              avatarUrl: data['avatarUrl']?.toString(),
              userAgent: data['userAgent']?.toString(),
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

        final legacy = await WebSession.legacy;
        if (!mounted || !ctrl.isBrowsing(key)) return;
        if (legacy) {
          await WebSession.withBrowser(
            id,
            () => unawaited(
              WebSession.worker.invokeMethod<void>('close', {'id': id}),
            ),
            () => WebSession.isolated({
              'action': 'browser',
              'id': id,
              'url': url,
              'homeUrl': ctrl.config.defaultHomeUrl,
              'script': script,
              'account': account?.toSyncMap(),
              'device': device.toJson(),
            }, event: event),
          );
          return;
        }
        final nav = Navigator.of(context);
        final route = MaterialPageRoute<bool>(
          builder: (_) => IsolatedWebViewPage(
            id: id,
            script: script,
            onEvent: event,
            account: account,
            deviceProfile: device,
            initialUrl: url,
            homeUrl: ctrl.config.defaultHomeUrl,
          ),
        );
        await WebSession.withBrowser(
          id,
          () {
            if (route.isActive) nav.removeRoute(route);
          },
          () async {
            await nav.push(route);
            await route.completed;
          },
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
    // 在线只展示延迟，断开/重连才展示状态文案。
    final linkText = isOnline
        ? '${ctrl.pingMs}ms'
        : (ctrl.reconnecting ? '重连中' : '离线');
    final linkTone = isOnline
        ? BadgeTone.success
        : (ctrl.reconnecting ? BadgeTone.warn : BadgeTone.neutral);

    final body = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: EdgeInsets.fromLTRB(
            isMobile ? 16 : 24,
            isMobile ? 14 : 22,
            isMobile ? 16 : 24,
            14,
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
                  tone: ctrl.deviceReady ? BadgeTone.success : BadgeTone.neutral,
                ),
                const SizedBox(width: 6),
                PillBadge(text: linkText, tone: linkTone),
              ],
            ],
          ),
        ),
        Expanded(
          child: Padding(
            padding: EdgeInsets.symmetric(horizontal: isMobile ? 16 : 24),
            child: IndexedStack(
              index: _tabIndex,
              children: [
                // 倒计时、冷却秒数只随本机时钟刷新，不牵动全局状态树。
                ValueListenableBuilder<DateTime>(
                  valueListenable: widget.controller.clock,
                  builder: (_, _, _) => HomePage(
                    controller: widget.controller,
                    onAddAccount: (profile) => _openBrowser(profile: profile),
                    onOpenBrowser: (id) => _openBrowser(accountId: id),
                  ),
                ),
                ValueListenableBuilder<DateTime>(
                  valueListenable: widget.controller.clock,
                  builder: (_, _, _) =>
                      OrdersPage(controller: widget.controller),
                ),
                LogsPage(controller: widget.controller),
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
            destinations: const [
              NavigationDestination(
                icon: Icon(Icons.home_outlined),
                selectedIcon: Icon(Icons.home, color: GruPayColors.primary),
                label: '首页',
              ),
              NavigationDestination(
                icon: Icon(Icons.receipt_long_outlined),
                selectedIcon: Icon(
                  Icons.receipt_long,
                  color: GruPayColors.primary,
                ),
                label: '订单',
              ),
              NavigationDestination(
                icon: Icon(Icons.article_outlined),
                selectedIcon: Icon(Icons.article, color: GruPayColors.primary),
                label: '日志',
              ),
              NavigationDestination(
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
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 16),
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
                  icon: Icons.article_outlined,
                  label: '日志',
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
  }
}

class _SidebarNavButton extends StatelessWidget {
  const _SidebarNavButton({
    required this.icon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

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
            Text(
              label,
              style: TextStyle(
                fontSize: 14,
                fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                color: selected ? GruPayColors.primary : GruPayColors.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
