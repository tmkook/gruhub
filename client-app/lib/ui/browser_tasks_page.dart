import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import '../services/browser_fingerprint.dart';
import '../services/browser_task_manager.dart';
import '../services/local_client_controller.dart';
import 'isolated_webview_page.dart';
import 'theme.dart';

/// 左侧「任务」工作区：统一真实指纹浏览器多标签宿主（前台操作与后台建单/查单共用同一实例）
class BrowserTasksPage extends StatelessWidget {
  const BrowserTasksPage({
    super.key,
    required this.controller,
    required this.taskManager,
    required this.onNewSession,
    required this.onOpenAccount,
  });

  final LocalClientController controller;
  final BrowserTaskManager taskManager;
  final VoidCallback onNewSession;
  final void Function(String accountId) onOpenAccount;

  Future<bool> _handleTabEvent(
    BrowserTaskTab tab,
    Map<String, dynamic> data,
  ) async {
    final action = data['action'];
    if (action == 'save') {
      final rawDevice = data['device'];
      final rawFp = data['fingerprint'];
      final fp = rawFp is Map
          ? BrowserFingerprint.fromJson(Map<String, dynamic>.from(rawFp))
          : tab.fingerprint;
      final targetDevice = rawDevice is Map
          ? DeviceProfile.fromJson(Map<String, dynamic>.from(rawDevice))
          : tab.deviceProfile;
      final ok = controller.saveLoggedInAccount(
        accountId: tab.account?.id,
        newAccountId: tab.accountKey,
        device: targetDevice,
        fingerprint: fp,
        externalId: data['externalId'].toString(),
        nickname: data['nickname'].toString(),
        balance: (data['balance'] as num?)?.toInt() ?? 0,
        avatarUrl: data['avatarUrl']?.toString(),
        userAgent: data['userAgent']?.toString(),
      );
      if (ok) {
        tab.fingerprint = fp;
        tab.deviceProfile = targetDevice;
        final savedAcc = controller.accounts
            .where((a) => a.id == (tab.account?.id ?? tab.accountKey))
            .firstOrNull;
        if (savedAcc != null) tab.account = savedAcc;
      }
      return ok;
    }

    if (action == 'setDevice') {
      final rawDevice = data['device'];
      final rawFp = data['fingerprint'];
      if (rawDevice is! Map) return false;
      final nextDevice = DeviceProfile.fromJson(
        Map<String, dynamic>.from(rawDevice),
      );
      final nextFp = rawFp is Map
          ? BrowserFingerprint.fromJson(Map<String, dynamic>.from(rawFp))
          : FingerprintGenerator.generate(nextDevice);
      if (tab.account == null) {
        tab.deviceProfile = nextDevice;
        tab.fingerprint = nextFp;
        controller.saveFingerprint(tab.sessionId, nextFp);
        return true;
      }
      final updated = controller.updateAccountDevice(
        accountId: tab.account!.id,
        device: nextDevice,
        fingerprint: nextFp,
      );
      if (updated) {
        tab.deviceProfile = nextDevice;
        tab.fingerprint = nextFp;
      }
      return updated;
    }

    if (action == 'record' && tab.account != null) {
      controller.recordOrderAttempt(
        accountId: tab.account!.id,
        amount: data['amount'],
        channel: PayChannel.values.byName(data['channel']),
        result: WebViewCreateResult.fromMap(data),
        isTest: true,
      );
      return true;
    }

    return false;
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: Listenable.merge([controller, taskManager]),
      builder: (context, _) {
        final tabs = taskManager.tabs;
        final activeId = taskManager.activeTab?.sessionId;
        final script = controller.scriptManager.activeSource;
        final devices = List<DeviceProfile>.from(controller.devices);

        // 将当前激活标签排到 Stack 最顶层，后台标签保持真实非零尺寸保活
        final orderedTabs = List<BrowserTaskTab>.from(tabs);
        if (activeId != null) {
          final idx = orderedTabs.indexWhere((t) => t.sessionId == activeId);
          if (idx >= 0 && idx != orderedTabs.length - 1) {
            final active = orderedTabs.removeAt(idx);
            orderedTabs.add(active);
          }
        }

        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // 顶部浏览器多标签栏
            Container(
              height: 44,
              padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
              decoration: BoxDecoration(
                color: GruPayColors.surface,
                borderRadius: const BorderRadius.vertical(
                  top: Radius.circular(14),
                ),
                border: Border.all(color: GruPayColors.border),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: tabs.isEmpty
                        ? const Padding(
                            padding: EdgeInsets.symmetric(horizontal: 8),
                            child: Text(
                              '暂无运行中的浏览器会话',
                              style: TextStyle(
                                fontSize: 12.5,
                                color: GruPayColors.muted,
                              ),
                            ),
                          )
                        : ListView.separated(
                            scrollDirection: Axis.horizontal,
                            itemCount: tabs.length,
                            separatorBuilder: (_, _) =>
                                const SizedBox(width: 6),
                            itemBuilder: (_, index) {
                              final tab = tabs[index];
                              final selected = tab.sessionId == activeId;
                              return _BrowserTabChip(
                                tab: tab,
                                selected: selected,
                                onTap: () =>
                                    taskManager.activateTab(tab.sessionId),
                                onClose: tab.isBusy
                                    ? null
                                    : () => taskManager.closeTab(tab.sessionId),
                              );
                            },
                          ),
                  ),
                  const SizedBox(width: 6),
                  Tooltip(
                    message: '选择模拟设备新建独立会话',
                    child: InkWell(
                      onTap: onNewSession,
                      borderRadius: BorderRadius.circular(8),
                      child: Container(
                        height: 32,
                        padding: const EdgeInsets.symmetric(horizontal: 10),
                        decoration: BoxDecoration(
                          color: GruPayColors.primary,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.add, size: 16, color: Colors.white),
                            SizedBox(width: 4),
                            Text(
                              '新会话',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: Colors.white,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),

            // 浏览器主视口（常驻真实指纹浏览器标签页）
            Expanded(
              child: Container(
                margin: const EdgeInsets.only(bottom: 12),
                decoration: const BoxDecoration(
                  color: GruPayColors.surface,
                  borderRadius: BorderRadius.vertical(
                    bottom: Radius.circular(14),
                  ),
                  border: Border(
                    left: BorderSide(color: GruPayColors.border),
                    right: BorderSide(color: GruPayColors.border),
                    bottom: BorderSide(color: GruPayColors.border),
                  ),
                ),
                clipBehavior: Clip.antiAlias,
                child: Stack(
                  children: [
                    // 1. 常驻真实浏览器标签页（激活标签在最上层）
                    for (final tab in orderedTabs)
                      Positioned.fill(
                        key: ValueKey('tab_${tab.sessionId}'),
                        child: IgnorePointer(
                          ignoring: tab.sessionId != activeId,
                          child: IsolatedWebViewPage(
                            id: tab.sessionId,
                            script: script,
                            account: tab.account,
                            deviceProfile: tab.deviceProfile,
                            fingerprint: tab.fingerprint,
                            deviceProfiles: devices,
                            embedded: true,
                            tabHandle: tab.handle,
                            taskManager: taskManager,
                            onEvent: (data) => _handleTabEvent(tab, data),
                          ),
                        ),
                      ),

                    // 3. 无打开标签页时的空态面板
                    if (tabs.isEmpty)
                      Positioned.fill(
                        child: ColoredBox(
                          color: GruPayColors.surface,
                          child: Center(
                            child: ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 440),
                              child: Padding(
                                padding: const EdgeInsets.all(24),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Container(
                                      width: 52,
                                      height: 52,
                                      decoration: BoxDecoration(
                                        color: GruPayColors.primarySoft,
                                        borderRadius: BorderRadius.circular(14),
                                      ),
                                      child: const Icon(
                                        Icons.fingerprint,
                                        size: 28,
                                        color: GruPayColors.primary,
                                      ),
                                    ),
                                    const SizedBox(height: 14),
                                    const Text(
                                      '指纹浏览器任务工作区',
                                      style: TextStyle(
                                        fontSize: 16,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                    const SizedBox(height: 6),
                                    const Text(
                                      '每个账号拥有独立的会话存储与固定硬件指纹，人工登录、自动建单与查单均在此统一执行。',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        color: GruPayColors.muted,
                                        height: 1.5,
                                      ),
                                    ),
                                    const SizedBox(height: 16),
                                    FilledButton.icon(
                                      onPressed: onNewSession,
                                      icon: const Icon(Icons.add, size: 18),
                                      label: const Text('选择模拟设备启动新会话'),
                                    ),
                                    if (controller.accounts.isNotEmpty) ...[
                                      const SizedBox(height: 20),
                                      const Text(
                                        '或快速打开已有账号',
                                        style: TextStyle(
                                          fontSize: 12,
                                          color: GruPayColors.muted,
                                        ),
                                      ),
                                      const SizedBox(height: 10),
                                      Wrap(
                                        spacing: 8,
                                        runSpacing: 8,
                                        alignment: WrapAlignment.center,
                                        children: [
                                          for (final acc in controller.accounts)
                                            ActionChip(
                                              avatar: const Icon(
                                                Icons.public,
                                                size: 15,
                                                color: GruPayColors.primary,
                                              ),
                                              label: Text(
                                                '${acc.nickname} · ${acc.deviceName}',
                                                style: const TextStyle(
                                                  fontSize: 12,
                                                ),
                                              ),
                                              onPressed: () =>
                                                  onOpenAccount(acc.id),
                                            ),
                                        ],
                                      ),
                                    ],
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

class _BrowserTabChip extends StatelessWidget {
  const _BrowserTabChip({
    required this.tab,
    required this.selected,
    required this.onTap,
    this.onClose,
  });

  final BrowserTaskTab tab;
  final bool selected;
  final VoidCallback onTap;
  final VoidCallback? onClose;

  @override
  Widget build(BuildContext context) {
    final dotColor = tab.isBusy
        ? GruPayColors.warn
        : (tab.isAccountSaved ? GruPayColors.success : GruPayColors.primary);

    return Material(
      color: selected ? GruPayColors.primarySoft : GruPayColors.bg,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(8),
        side: BorderSide(
          color: selected ? GruPayColors.primary : GruPayColors.border,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.only(left: 10, right: 6),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 7,
                height: 7,
                decoration: BoxDecoration(
                  color: dotColor,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 7),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 160),
                child: Text(
                  tab.isBusy ? '${tab.title} · ${tab.busyTask}' : tab.title,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                    color: selected ? GruPayColors.primary : GruPayColors.text,
                  ),
                ),
              ),
              const SizedBox(width: 4),
              if (onClose != null)
                InkWell(
                  onTap: onClose,
                  borderRadius: BorderRadius.circular(999),
                  child: const Padding(
                    padding: EdgeInsets.all(3),
                    child: Icon(
                      Icons.close,
                      size: 14,
                      color: GruPayColors.muted,
                    ),
                  ),
                )
              else
                const Padding(
                  padding: EdgeInsets.all(3),
                  child: SizedBox(
                    width: 12,
                    height: 12,
                    child: CircularProgressIndicator(strokeWidth: 1.6),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}
