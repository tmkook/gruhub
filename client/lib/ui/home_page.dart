import 'package:flutter/material.dart';

import '../models/client_models.dart';
import '../services/ws_client_service.dart';
import 'theme.dart';

class HomePage extends StatelessWidget {
  const HomePage({
    super.key,
    required this.client,
    required this.onOpenBrowser,
  });

  final WsClientService client;
  final void Function(int? accountId) onOpenBrowser;

  @override
  Widget build(BuildContext context) {
    final snap = client.snapshot;
    final disabled = !client.online || client.hasPending;
    final accounts = snap?.accounts ?? const <AccountInfo>[];

    return ListView(
      padding: const EdgeInsets.only(bottom: 20),
      children: [
        _StatCard(
          icon: Icons.account_balance_wallet_outlined,
          iconBg: GruPayColors.successSoft,
          iconColor: GruPayColors.success,
          label: '可用余额',
          value: snap != null ? formatFenAmount(snap.balance) : '—',
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: _StatCard(
                icon: Icons.today_outlined,
                iconBg: GruPayColors.primarySoft,
                iconColor: GruPayColors.primary,
                label: '今日支付',
                value: snap != null ? formatFenAmount(snap.today) : '—',
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: _StatCard(
                icon: Icons.history_outlined,
                iconBg: GruPayColors.primarySoft,
                iconColor: GruPayColors.primary,
                label: '昨日支付',
                value: snap != null ? formatFenAmount(snap.yesterday) : '—',
              ),
            ),
          ],
        ),
        const SizedBox(height: 18),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Text(
              '账号列表 (${accounts.length})',
              style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
            ),
            Tooltip(
              message: '添加账号',
              child: InkWell(
                onTap: disabled ? null : () => onOpenBrowser(null),
                borderRadius: BorderRadius.circular(10),
                child: Opacity(
                  opacity: disabled ? 0.45 : 1,
                  child: Container(
                    width: 34,
                    height: 34,
                    decoration: BoxDecoration(
                      color: GruPayColors.primary,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: const Icon(Icons.add, size: 20, color: Colors.white),
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        if (snap == null)
          const _EmptyCard(icon: Icons.cloud_off_outlined, text: '连接后显示设备账号')
        else if (accounts.isEmpty)
          const _EmptyCard(icon: Icons.person_add_alt_1_outlined, text: '暂无授权账号')
        else
          for (final account in accounts) ...[
            _AccountCard(
              account: account,
              disabled: disabled,
              onToggleReady: () => client.setAccountReady(
                account.id,
                !account.readyStatus,
              ),
              onReauthorize: () => onOpenBrowser(account.id),
              onRevoke: () async {
                final confirmed = await showDialog<bool>(
                  context: context,
                  builder: (ctx) => AlertDialog(
                    title: const Text('撤销授权'),
                    content: const Text('撤销后需要重新授权，继续吗？'),
                    actions: [
                      OutlinedButton(
                        onPressed: () => Navigator.of(ctx).pop(false),
                        child: const Text('取消'),
                      ),
                      FilledButton(
                        style: FilledButton.styleFrom(
                          backgroundColor: GruPayColors.danger,
                        ),
                        onPressed: () => Navigator.of(ctx).pop(true),
                        child: const Text('确认撤销'),
                      ),
                    ],
                  ),
                );
                if (confirmed == true) {
                  await client.revokeAccount(account.id);
                }
              },
            ),
            const SizedBox(height: 10),
          ],
      ],
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.icon,
    required this.iconBg,
    required this.iconColor,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final Color iconBg;
  final Color iconColor;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: GruPayColors.surface,
        border: Border.all(color: GruPayColors.border),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 26,
                height: 26,
                decoration: BoxDecoration(
                  color: iconBg,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Icon(icon, size: 15, color: iconColor),
              ),
              const SizedBox(width: 8),
              Flexible(
                child: Text(
                  label,
                  style: const TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w500,
                    color: GruPayColors.muted,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            value,
            style: const TextStyle(
              fontSize: 21,
              fontWeight: FontWeight.w700,
              letterSpacing: -0.4,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _EmptyCard extends StatelessWidget {
  const _EmptyCard({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 34),
      decoration: BoxDecoration(
        color: GruPayColors.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: GruPayColors.border),
      ),
      child: Column(
        children: [
          Icon(icon, size: 28, color: GruPayColors.muted.withValues(alpha: 0.6)),
          const SizedBox(height: 8),
          Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: GruPayColors.muted, fontSize: 13),
          ),
        ],
      ),
    );
  }
}

class _AccountCard extends StatelessWidget {
  const _AccountCard({
    required this.account,
    required this.disabled,
    required this.onToggleReady,
    required this.onReauthorize,
    required this.onRevoke,
  });

  final AccountInfo account;
  final bool disabled;
  final VoidCallback onToggleReady;
  final VoidCallback onReauthorize;
  final VoidCallback onRevoke;

  @override
  Widget build(BuildContext context) {
    final (statusText, tone) = !account.enabled
        ? ('已禁用', ConnectionTone.off)
        : account.loginStatus
            ? ('已授权', ConnectionTone.on)
            : ('待授权', ConnectionTone.busy);

    final toggleBlocked =
        !account.readyStatus && (!account.enabled || !account.loginStatus);
    final reauthBlocked = !account.enabled;
    final revokeBlocked = !account.loginStatus;

    return Material(
      color: GruPayColors.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: const BorderSide(color: GruPayColors.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: (disabled || reauthBlocked) ? null : onReauthorize,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Row(
                      children: [
                        Flexible(
                          child: Text(
                            account.nickname,
                            style: const TextStyle(
                              fontSize: 14.5,
                              fontWeight: FontWeight.w600,
                            ),
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        const SizedBox(width: 8),
                        StatusBadge(text: statusText, tone: tone),
                      ],
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    account.balance.toString(),
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      fontFeatures: [FontFeature.tabularFigures()],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '${account.externalId} · 今日 ${formatFenAmount(account.today)}',
                      style: const TextStyle(
                        fontSize: 12,
                        color: GruPayColors.muted,
                      ),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Text(
                    account.readyStatus ? '服务已开启' : '服务已暂停',
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: account.readyStatus
                          ? GruPayColors.success
                          : GruPayColors.muted,
                    ),
                  ),
                ],
              ),
              const Divider(height: 20, color: GruPayColors.border),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton(
                    onPressed: (disabled || toggleBlocked) ? null : onToggleReady,
                    style: _smallBtnStyle,
                    child: Text(account.readyStatus ? '暂停' : '恢复'),
                  ),
                  OutlinedButton(
                    onPressed: (disabled || reauthBlocked) ? null : onReauthorize,
                    style: _smallBtnStyle,
                    child: const Text('打开浏览器'),
                  ),
                  OutlinedButton(
                    onPressed: (disabled || revokeBlocked) ? null : onRevoke,
                    style: _smallBtnStyle.copyWith(
                      backgroundColor: const WidgetStatePropertyAll(
                        GruPayColors.dangerSoft,
                      ),
                      foregroundColor: const WidgetStatePropertyAll(
                        GruPayColors.danger,
                      ),
                      side: const WidgetStatePropertyAll(
                        BorderSide(color: GruPayColors.dangerBorder),
                      ),
                    ),
                    child: const Text('撤销授权'),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  static final ButtonStyle _smallBtnStyle = OutlinedButton.styleFrom(
    minimumSize: const Size(0, 32),
    padding: const EdgeInsets.symmetric(horizontal: 12),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
  );
}
