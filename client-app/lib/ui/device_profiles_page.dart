import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import '../services/browser_fingerprint.dart';
import '../services/local_client_controller.dart';
import 'theme.dart';

class DeviceProfilesPage extends StatelessWidget {
  const DeviceProfilesPage({super.key, required this.controller});

  final LocalClientController controller;

  Future<void> _showProfileDialog(
    BuildContext context, {
    DeviceProfile? existing,
  }) async {
    var nameDraft = existing?.name ?? '';
    var widthDraft = existing != null && existing.screenWidth > 0
        ? '${existing.screenWidth}'
        : '390';
    var heightDraft = existing != null && existing.screenHeight > 0
        ? '${existing.screenHeight}'
        : '844';
    var uaDraft = existing?.userAgent ?? '';
    var platformDraft = existing?.platform ?? '';
    var touchDraft = existing != null && existing.maxTouchPoints > 0
        ? '${existing.maxTouchPoints}'
        : '0';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          existing == null ? '添加自定义设备 UA' : '编辑设备 · ${existing.name}',
        ),
        content: SizedBox(
          width: 400,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextFormField(
                  initialValue: nameDraft,
                  onChanged: (v) => nameDraft = v,
                  decoration: const InputDecoration(
                    labelText: '设备名称',
                    hintText: '例如：iPhone 16 Pro / 小米 14',
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        initialValue: widthDraft,
                        keyboardType: TextInputType.number,
                        onChanged: (v) => widthDraft = v,
                        decoration: const InputDecoration(
                          labelText: '屏幕宽度 (px)',
                          hintText: '0 表示跟随系统',
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextFormField(
                        initialValue: heightDraft,
                        keyboardType: TextInputType.number,
                        onChanged: (v) => heightDraft = v,
                        decoration: const InputDecoration(
                          labelText: '屏幕高度 (px)',
                          hintText: '0 表示跟随系统',
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                TextFormField(
                  initialValue: uaDraft,
                  maxLines: 3,
                  onChanged: (v) => uaDraft = v,
                  style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                  decoration: const InputDecoration(
                    labelText: 'User-Agent',
                    hintText: '留空表示使用系统默认 UA',
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      flex: 2,
                      child: TextFormField(
                        initialValue: platformDraft,
                        onChanged: (v) => platformDraft = v,
                        decoration: const InputDecoration(
                          labelText: '平台 platform',
                          hintText: 'MacIntel / Win32 / Linux armv8l / iPhone',
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextFormField(
                        initialValue: touchDraft,
                        keyboardType: TextInputType.number,
                        onChanged: (v) => touchDraft = v,
                        decoration: const InputDecoration(
                          labelText: '触点 maxTouchPoints',
                          hintText: '0 跟随系统',
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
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

    final name = nameDraft.trim();
    final width = int.tryParse(widthDraft.trim()) ?? 0;
    final height = int.tryParse(heightDraft.trim()) ?? 0;
    final ua = uaDraft.trim();
    final platform = platformDraft.trim();
    final touchPoints = (int.tryParse(touchDraft.trim()) ?? 0).clamp(0, 10);

    if (ok != true) return;
    if (name.isEmpty) {
      controller.emitNotice('请输入设备名称', tone: BadgeTone.warn);
      return;
    }

    if (existing == null) {
      controller.addDevice(
        name: name,
        userAgent: ua,
        screenWidth: width.clamp(0, 7680),
        screenHeight: height.clamp(0, 4320),
        platform: platform,
        maxTouchPoints: touchPoints,
      );
    } else {
      controller.updateDevice(
        existing.copyWith(
          name: name,
          userAgent: ua,
          screenWidth: width.clamp(0, 7680),
          screenHeight: height.clamp(0, 4320),
          platform: platform,
          maxTouchPoints: touchPoints,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        final profiles = controller.devices;
        return Scaffold(
          appBar: AppBar(
            backgroundColor: GruPayColors.surface,
            surfaceTintColor: Colors.transparent,
            title: const Text(
              '模拟设备管理',
              style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700),
            ),
            actions: [
              Padding(
                padding: const EdgeInsets.only(right: 12),
                child: Tooltip(
                  message: '添加自定义设备 UA',
                  child: InkWell(
                    onTap: () => _showProfileDialog(context),
                    borderRadius: BorderRadius.circular(10),
                    child: Container(
                      width: 34,
                      height: 34,
                      decoration: BoxDecoration(
                        color: GruPayColors.primary,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: const Icon(
                        Icons.add,
                        size: 20,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ),
              ),
            ],
            bottom: const PreferredSize(
              preferredSize: Size.fromHeight(1),
              child: Divider(height: 1, color: GruPayColors.border),
            ),
          ),
          body: ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: profiles.length,
            separatorBuilder: (_, _) => const SizedBox(height: 10),
            itemBuilder: (context, index) {
              final p = profiles[index];
              return Material(
                color: GruPayColors.surface,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                  side: const BorderSide(color: GruPayColors.border),
                ),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => _showProfileDialog(context, existing: p),
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Row(
                                children: [
                                  Text(
                                    p.name,
                                    style: const TextStyle(
                                      fontSize: 14.5,
                                      fontWeight: FontWeight.w600,
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  PillBadge(
                                    text: p.screenLabel,
                                    tone: BadgeTone.info,
                                    showDot: false,
                                  ),
                                  if (FingerprintGenerator.isRecommendedForHost(p)) ...[
                                    const SizedBox(width: 6),
                                    const PillBadge(
                                      text: '当前平台推荐',
                                      tone: BadgeTone.success,
                                      showDot: false,
                                    ),
                                  ],
                                  if (p.builtin) ...[
                                    const SizedBox(width: 6),
                                    const PillBadge(
                                      text: '模板',
                                      tone: BadgeTone.neutral,
                                      showDot: false,
                                    ),
                                  ],
                                ],
                              ),
                            ),
                            if (!p.builtin)
                              IconButton(
                                tooltip: '删除',
                                icon: const Icon(
                                  Icons.delete_outline,
                                  size: 18,
                                  color: GruPayColors.danger,
                                ),
                                onPressed: () => controller.removeDevice(p.id),
                              ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Text(
                          p.userAgent.isEmpty
                              ? '使用当前系统默认 User-Agent'
                              : p.userAgent,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 11.5,
                            color: GruPayColors.muted,
                            fontFamily: 'monospace',
                          ),
                        ),
                        if (p.platform.isNotEmpty || p.maxTouchPoints > 0) ...[
                          const SizedBox(height: 4),
                          Text(
                            'platform: ${p.platform.isEmpty ? '跟随系统' : p.platform}'
                            ' · maxTouchPoints: ${p.maxTouchPoints > 0 ? p.maxTouchPoints : '跟随系统'}',
                            style: const TextStyle(
                              fontSize: 11.5,
                              color: GruPayColors.muted,
                              fontFamily: 'monospace',
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                ),
              );
            },
          ),
        );
      },
    );
  }
}
