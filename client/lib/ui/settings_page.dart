import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../services/device_service.dart';
import '../services/ws_client_service.dart';
import 'theme.dart';

class SettingsPage extends StatefulWidget {
  const SettingsPage({
    super.key,
    required this.client,
    required this.onLogout,
  });

  final WsClientService client;
  final Future<void> Function() onLogout;

  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> {
  bool _autostart = false;

  @override
  void initState() {
    super.initState();
    _loadAutostart();
  }

  Future<void> _loadAutostart() async {
    if (!DeviceService.instance.isDesktop) return;
    final enabled = await DeviceService.instance.isAutostartEnabled();
    if (mounted) setState(() => _autostart = enabled);
  }

  Future<void> _toggleAutostart(bool value) async {
    setState(() => _autostart = value);
    try {
      await DeviceService.instance.setAutostartEnabled(value);
    } catch (_) {
      if (mounted) setState(() => _autostart = !value);
      widget.client.notify('开机自启设置失败');
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.client;
    final isDesktop = DeviceService.instance.isDesktop;

    return ListView(
      padding: const EdgeInsets.only(bottom: 20),
      children: [
        _SettingsGroup(
          title: '设备信息',
          children: [
            _InfoTile(
              icon: Icons.badge_outlined,
              label: '设备名称',
              value: c.login?.deviceName ?? '—',
            ),
            _InfoTile(
              icon: Icons.fingerprint,
              label: '设备 ID',
              value: c.deviceId ?? '—',
              copyable: c.deviceId != null && c.deviceId!.isNotEmpty,
            ),
            _InfoTile(
              icon: Icons.devices_outlined,
              label: '设备型号',
              value: c.deviceModel,
            ),
          ],
        ),
        _SettingsGroup(
          title: '服务',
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
                '设备服务',
                style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
              ),
              subtitle: Text(
                c.ready ? '运行中' : '已暂停',
                style: TextStyle(
                  fontSize: 12,
                  color: c.ready ? GruPayColors.success : GruPayColors.muted,
                ),
              ),
              value: c.ready,
              onChanged: c.online ? (val) => c.toggleDeviceService(val) : null,
            ),
            if (isDesktop)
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
                value: _autostart,
                onChanged: _toggleAutostart,
              ),
          ],
        ),
        _SettingsGroup(
          title: '其它',
          children: [
            const _InfoTile(
              icon: Icons.info_outline,
              label: '版本',
              value: 'v0.1.0',
            ),
            _InfoTile(
              icon: Icons.speed_outlined,
              label: '连接延迟',
              value: c.latencyMs != null ? '${c.latencyMs} ms' : '—',
            ),
          ],
        ),
        const SizedBox(height: 4),
        SizedBox(
          width: double.infinity,
          height: 44,
          child: OutlinedButton.icon(
            onPressed: widget.onLogout,
            icon: const Icon(Icons.logout, size: 17),
            label: const Text('退出登录'),
            style: OutlinedButton.styleFrom(
              backgroundColor: GruPayColors.dangerSoft,
              foregroundColor: GruPayColors.danger,
              side: const BorderSide(color: GruPayColors.dangerBorder),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
              ),
            ),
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
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: GruPayColors.surface,
        border: Border.all(color: GruPayColors.border),
        borderRadius: BorderRadius.circular(14),
      ),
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
    );
  }
}

class _InfoTile extends StatelessWidget {
  const _InfoTile({
    required this.icon,
    required this.label,
    required this.value,
    this.copyable = false,
  });

  final IconData icon;
  final String label;
  final String value;
  final bool copyable;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      dense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14),
      leading: Icon(icon, size: 20, color: GruPayColors.muted),
      title: Text(
        label,
        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
      ),
      trailing: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 190),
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
            if (copyable) ...[
              const SizedBox(width: 4),
              InkWell(
                borderRadius: BorderRadius.circular(6),
                onTap: () async {
                  await Clipboard.setData(ClipboardData(text: value));
                  if (context.mounted) {
                    showAppToast(context, '已复制设备 ID', tone: ToastTone.success);
                  }
                },
                child: const Padding(
                  padding: EdgeInsets.all(4),
                  child: Icon(
                    Icons.copy_outlined,
                    size: 15,
                    color: GruPayColors.muted,
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
