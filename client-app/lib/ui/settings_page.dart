import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../models/client_models.dart';
import '../services/keep_alive_service.dart';
import '../services/local_client_controller.dart';
import 'device_profiles_page.dart';
import 'theme.dart';

class SettingsPage extends StatelessWidget {
  const SettingsPage({super.key, required this.controller});

  final LocalClientController controller;

  Future<void> _editNumber({
    required BuildContext context,
    required String title,
    required String suffix,
    required int current,
    required int min,
    required int max,
    required void Function(int value) onSaved,
  }) async {
    var draft = '$current';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: TextFormField(
          initialValue: draft,
          keyboardType: TextInputType.number,
          autofocus: true,
          onChanged: (v) => draft = v,
          decoration: InputDecoration(suffixText: suffix),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    final parsed = int.tryParse(draft.trim());
    if (ok == true && parsed != null) {
      onSaved(parsed.clamp(min, max));
    }
  }

  Future<void> _editText({
    required BuildContext context,
    required String title,
    required String current,
    required String hint,
    required void Function(String value) onSaved,
  }) async {
    var draft = current;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: TextFormField(
          initialValue: draft,
          autofocus: true,
          onChanged: (v) => draft = v,
          decoration: InputDecoration(hintText: hint),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    final text = draft.trim();
    if (ok == true && text.isNotEmpty) {
      onSaved(text);
    }
  }

  Future<void> _showUpdateDialog(BuildContext context) async {
    final url = controller.updateUrl;
    final notes = controller.updateNotes;
    final copy = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          controller.hasNewVersion
              ? '发现新版本 v${controller.latestVersion}'
              : '更新说明',
        ),
        content: SizedBox(
          width: 380,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '当前版本 v${LocalClientController.appVersion}',
                  style: const TextStyle(
                    fontSize: 12.5,
                    color: GruPayColors.muted,
                  ),
                ),
                if (notes.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  SelectableText(
                    notes,
                    style: const TextStyle(fontSize: 13, height: 1.5),
                  ),
                ],
                if (url.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  SelectableText(
                    url,
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: GruPayColors.primary,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('关闭'),
          ),
          if (url.isNotEmpty)
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('复制下载链接'),
            ),
        ],
      ),
    );
    if (copy == true) {
      await Clipboard.setData(ClipboardData(text: url));
      controller.emitNotice('下载链接已复制', tone: BadgeTone.info);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cfg = controller.config;

    return ListView(
      padding: const EdgeInsets.only(bottom: 24),
      children: [
        _SettingsGroup(
          title: '接单',
          children: [
            SwitchListTile(
              dense: true,
              contentPadding: const EdgeInsets.symmetric(
                horizontal: 14,
                vertical: 2,
              ),
              secondary: const Icon(
                Icons.power_settings_new,
                size: 20,
                color: GruPayColors.muted,
              ),
              title: const Text(
                '全局接单',
                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
              ),
              subtitle: Text(
                controller.versionBlocked
                    ? '版本过低，请升级到 v${controller.minVersion}'
                    : (controller.deviceReady ? '接单中' : '未开启'),
                style: TextStyle(
                  fontSize: 12,
                  color: controller.versionBlocked
                      ? GruPayColors.danger
                      : (controller.deviceReady
                            ? GruPayColors.success
                            : GruPayColors.muted),
                ),
              ),
              value: controller.deviceReady,
              onChanged: controller.accounts.isEmpty || controller.versionBlocked
                  ? null
                  : controller.setDeviceReady,
            ),
          ],
        ),
        _SettingsGroup(
          title: '账号',
          children: [
            _InfoTile(
              icon: Icons.person_outline,
              label: '登录账号',
              value: controller.loginUsername.isNotEmpty
                  ? controller.loginUsername
                  : '未登录',
            ),
            _InfoTile(
              icon: Icons.extension_outlined,
              label: '关联产品',
              value: controller.productName.isNotEmpty
                  ? controller.productName
                  : '未关联',
            ),
            _InfoTile(
              icon: Icons.lock_outline,
              label: '修改密码',
              value: '其他设备将退出登录',
              onTap: () => showDialog<void>(
                context: context,
                barrierDismissible: false,
                builder: (_) => _PasswordDialog(controller),
              ),
            ),
          ],
        ),
        _SettingsGroup(
          title: '设备',
          children: [
            _InfoTile(
              icon: Icons.badge_outlined,
              label: '设备名称',
              value: controller.deviceName,
            ),
            _InfoTile(
              icon: Icons.devices_outlined,
              label: '品牌型号',
              value: controller.deviceModel,
            ),
            _InfoTile(
              icon: Icons.fingerprint,
              label: '设备ID',
              value: controller.deviceId.isNotEmpty
                  ? controller.deviceId
                  : '生成中…',
              onTap: controller.deviceId.isEmpty
                  ? null
                  : () async {
                      await Clipboard.setData(
                        ClipboardData(text: controller.deviceId),
                      );
                      controller.emitNotice('已复制设备ID', tone: BadgeTone.info);
                    },
            ),
            _InfoTile(
              icon: Icons.devices_other_outlined,
              label: '模拟设备管理',
              value: '${controller.devices.length} 个设备',
              onTap: () => Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => DeviceProfilesPage(controller: controller),
                ),
              ),
            ),
            if (KeepAliveService.instance.isDesktop)
              SwitchListTile(
                dense: true,
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 14,
                  vertical: 2,
                ),
                secondary: const Icon(
                  Icons.rocket_launch_outlined,
                  size: 20,
                  color: GruPayColors.muted,
                ),
                title: const Text(
                  '开机自启',
                  style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
                ),
                value: controller.autostartEnabled,
                onChanged: controller.setAutostart,
              ),
          ],
        ),
        _SettingsGroup(
          title: '调度与限额',
          children: [
            _InfoTile(
              icon: Icons.timer_outlined,
              label: '单号接单冷却',
              value: '${cfg.minCooldownSeconds} 秒',
              onTap: () => _editNumber(
                context: context,
                title: '单号接单冷却（秒）',
                suffix: '秒',
                current: cfg.minCooldownSeconds,
                min: 5,
                max: 600,
                onSaved: (v) => controller.updateConfig(
                  cfg.copyWith(minCooldownSeconds: v),
                ),
              ),
            ),
            _InfoTile(
              icon: Icons.receipt_long_outlined,
              label: '单号未付上限',
              value: '${cfg.maxUnpaidPerAccount} 笔',
              onTap: () => _editNumber(
                context: context,
                title: '单号未付上限（笔）',
                suffix: '笔',
                current: cfg.maxUnpaidPerAccount,
                min: 1,
                max: 20,
                onSaved: (v) => controller.updateConfig(
                  cfg.copyWith(maxUnpaidPerAccount: v),
                ),
              ),
            ),
            _InfoTile(
              icon: Icons.autorenew,
              label: '异常冷却时间',
              value: '${cfg.accountRecoverHours} 小时',
              onTap: () => _editNumber(
                context: context,
                title: '异常冷却时间（小时）',
                suffix: '小时',
                current: cfg.accountRecoverHours,
                min: 1,
                max: 168,
                onSaved: (v) => controller.updateConfig(
                  cfg.copyWith(accountRecoverHours: v),
                ),
              ),
            ),
            _InfoTile(
              icon: Icons.today_outlined,
              label: '默认日限额',
              value: cfg.defaultDailyLimit > 0
                  ? '¥${(cfg.defaultDailyLimit / 100).toStringAsFixed(0)}'
                  : '不限',
              onTap: () => _editNumber(
                context: context,
                title: '默认日限额（元，0 表示不限）',
                suffix: '元',
                current: cfg.defaultDailyLimit ~/ 100,
                min: 0,
                max: 10000000,
                onSaved: (v) => controller.updateConfig(
                  cfg.copyWith(defaultDailyLimit: v * 100),
                ),
              ),
            ),
            _InfoTile(
              icon: Icons.account_balance_wallet_outlined,
              label: '默认总限额',
              value: cfg.defaultTotalLimit > 0
                  ? '¥${(cfg.defaultTotalLimit / 100).toStringAsFixed(0)}'
                  : '不限',
              onTap: () => _editNumber(
                context: context,
                title: '默认总限额（元，0 表示不限）',
                suffix: '元',
                current: cfg.defaultTotalLimit ~/ 100,
                min: 0,
                max: 100000000,
                onSaved: (v) => controller.updateConfig(
                  cfg.copyWith(defaultTotalLimit: v * 100),
                ),
              ),
            ),
          ],
        ),
        _SettingsGroup(
          title: '浏览器',
          children: [
            _InfoTile(
              icon: Icons.home_outlined,
              label: '账号识别首页',
              value: cfg.defaultHomeUrl,
              onTap: () => _editText(
                context: context,
                title: '账号识别首页',
                current: cfg.defaultHomeUrl,
                hint: 'https://example.com/',
                onSaved: (v) =>
                    controller.updateConfig(cfg.copyWith(defaultHomeUrl: v)),
              ),
            ),
            _InfoTile(
              icon: Icons.public,
              label: '充值页面地址',
              value: cfg.defaultPayUrl,
              onTap: () => _editText(
                context: context,
                title: '充值页面地址',
                current: cfg.defaultPayUrl,
                hint: 'https://example.com/pay',
                onSaved: (v) =>
                    controller.updateConfig(cfg.copyWith(defaultPayUrl: v)),
              ),
            ),
            _InfoTile(
              icon: Icons.login_outlined,
              label: '登录页面地址',
              value: cfg.defaultLoginUrl,
              onTap: () => _editText(
                context: context,
                title: '登录页面地址',
                current: cfg.defaultLoginUrl,
                hint: 'https://example.com/login',
                onSaved: (v) =>
                    controller.updateConfig(cfg.copyWith(defaultLoginUrl: v)),
              ),
            ),
          ],
        ),
        _SettingsGroup(
          title: '版本与更新',
          children: [
            _InfoTile(
              icon: Icons.info_outline,
              label: '当前版本',
              value: 'v${LocalClientController.appVersion}',
            ),
            _InfoTile(
              icon: Icons.system_update_alt,
              label: '更新说明',
              value: controller.hasNewVersion
                  ? '发现 v${controller.latestVersion}'
                  : (controller.updateNotes.isNotEmpty ? '查看' : '已是最新'),
              onTap:
                  controller.updateNotes.isNotEmpty ||
                      controller.updateUrl.isNotEmpty
                  ? () => _showUpdateDialog(context)
                  : null,
            ),
          ],
        ),
        Material(
          color: GruPayColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: GruPayColors.border),
          ),
          clipBehavior: Clip.antiAlias,
          child: ListTile(
            dense: true,
            contentPadding: const EdgeInsets.symmetric(horizontal: 14),
            leading: const Icon(
              Icons.logout,
              size: 20,
              color: GruPayColors.danger,
            ),
            title: const Text(
              '退出登录',
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: GruPayColors.danger,
              ),
            ),
            onTap: () async {
              final confirmed = await showDialog<bool>(
                context: context,
                builder: (ctx) => AlertDialog(
                  title: const Text('退出登录'),
                  content: const Text('确认退出当前登录账号并停止接单？'),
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
                      child: const Text('确认退出'),
                    ),
                  ],
                ),
              );
              if (confirmed == true) {
                await controller.logout();
              }
            },
          ),
        ),
      ],
    );
  }
}

class _SettingsGroup extends StatelessWidget {
  const _SettingsGroup({required this.title, required this.children});

  final String title;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Material(
        color: GruPayColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: GruPayColors.border),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
              child: Text(
                title,
                style: const TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: GruPayColors.muted,
                ),
              ),
            ),
            for (var i = 0; i < children.length; i++) ...[
              if (i > 0) const Divider(height: 1, color: GruPayColors.border),
              children[i],
            ],
          ],
        ),
      ),
    );
  }
}

class _InfoTile extends StatelessWidget {
  const _InfoTile({
    required this.icon,
    required this.label,
    required this.value,
    this.onTap,
  });

  final IconData icon;
  final String label;
  final String value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      dense: true,
      onTap: onTap,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14),
      leading: Icon(icon, size: 20, color: GruPayColors.muted),
      title: Text(
        label,
        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
      ),
      trailing: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 200),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Flexible(
              child: Text(
                value,
                textAlign: TextAlign.right,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 13,
                  color: GruPayColors.muted,
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ),
            if (onTap != null) ...[
              const SizedBox(width: 4),
              const Icon(
                Icons.chevron_right,
                size: 16,
                color: GruPayColors.muted,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _PasswordDialog extends StatefulWidget {
  const _PasswordDialog(this.controller);
  final LocalClientController controller;

  @override
  State<_PasswordDialog> createState() => _PasswordDialogState();
}

class _PasswordDialogState extends State<_PasswordDialog> {
  String _old = '', _next = '', _confirm = '';
  String? _error;
  bool _busy = false;

  Future<void> _save() async {
    if (_old.isEmpty || _next.length < 6 || _next != _confirm) {
      setState(
        () => _error = _old.isEmpty
            ? '请输入原密码'
            : _next.length < 6
            ? '新密码至少 6 位'
            : '两次输入的新密码不一致',
      );
      return;
    }
    setState(() => _busy = true);
    try {
      await widget.controller.changePassword(_old, _next);
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = e is StateError ? e.message : '修改失败，请检查网络连接';
      });
    }
  }

  Widget _field(String label, ValueChanged<String> onChanged) => TextField(
    decoration: InputDecoration(labelText: label),
    enabled: !_busy,
    obscureText: true,
    autocorrect: false,
    enableSuggestions: false,
    onChanged: onChanged,
  );

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !_busy,
    child: AlertDialog(
      title: const Text('修改密码'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _field('原密码', (v) => _old = v),
            _field('新密码（至少 6 位）', (v) => _next = v),
            _field('确认新密码', (v) => _confirm = v),
            if (_error != null)
              Text(_error!, style: const TextStyle(color: GruPayColors.danger)),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _busy ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _busy ? null : _save,
          child: Text(_busy ? '保存中…' : '保存'),
        ),
      ],
    ),
  );
}
