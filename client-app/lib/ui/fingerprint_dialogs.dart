import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import '../services/browser_fingerprint.dart';
import 'theme.dart';

/// 选择模拟设备并预览/随机生成独立指纹
Future<({DeviceProfile device, BrowserFingerprint fingerprint})?>
showDeviceFingerprintPicker(
  BuildContext context, {
  required List<DeviceProfile> profiles,
  DeviceProfile? initialProfile,
  BrowserFingerprint? initialFingerprint,
  String title = '选择模拟设备与指纹',
  String confirmLabel = '以此设备启动会话',
  bool warnLoggedIn = false,
}) async {
  final list = profiles.isNotEmpty ? profiles : DeviceProfile.defaults;
  final sorted = List<DeviceProfile>.from(list)
    ..sort(
      (a, b) =>
          FingerprintGenerator.recommendPriority(a)
              .compareTo(FingerprintGenerator.recommendPriority(b)),
    );

  var selected = initialProfile ?? sorted.first;
  if (!sorted.any((p) => p.id == selected.id)) {
    selected = sorted.first;
  }
  var preview =
      initialFingerprint != null && initialFingerprint.profileId == selected.id
      ? initialFingerprint
      : FingerprintGenerator.generate(selected);

  return showDialog<({DeviceProfile device, BrowserFingerprint fingerprint})>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setDialogState) {
        final crossKernel = FingerprintGenerator.isCrossKernel(
          preview.osFamily,
        );
        return AlertDialog(
          title: Text(title),
          content: SizedBox(
            width: 520,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  if (warnLoggedIn) ...[
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 8,
                      ),
                      decoration: BoxDecoration(
                        color: GruPayColors.warnSoft,
                        borderRadius: BorderRadius.circular(10),
                        border: Border.all(
                          color: GruPayColors.warn.withValues(alpha: 0.35),
                        ),
                      ),
                      child: const Row(
                        children: [
                          Icon(
                            Icons.warning_amber_rounded,
                            size: 16,
                            color: GruPayColors.warn,
                          ),
                          SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '当前会话已绑定登录账号，变更设备指纹可能触发站点风控或重新验证。',
                              style: TextStyle(
                                fontSize: 12,
                                color: GruPayColors.warn,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],
                  const Text(
                    '1. 选择设备模板',
                    style: TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: GruPayColors.muted,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      for (final p in sorted)
                        _DeviceTemplateChip(
                          profile: p,
                          selected: p.id == selected.id,
                          recommended:
                              FingerprintGenerator.isRecommendedForHost(p),
                          onTap: () => setDialogState(() {
                            selected = p;
                            preview = FingerprintGenerator.generate(p);
                          }),
                        ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        '2. 将生成的独立会话指纹',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: GruPayColors.muted,
                        ),
                      ),
                      if (!preview.isSystemDefault)
                        TextButton.icon(
                          onPressed: () => setDialogState(() {
                            preview = FingerprintGenerator.generate(selected);
                          }),
                          style: TextButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 4,
                            ),
                          ),
                          icon: const Icon(Icons.casino_outlined, size: 15),
                          label: const Text(
                            '随机新指纹',
                            style: TextStyle(fontSize: 12),
                          ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: GruPayColors.bg,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: GruPayColors.border),
                    ),
                    child: preview.isSystemDefault
                        ? const Text(
                            '使用当前宿主机默认环境（不注入额外指纹伪装）。',
                            style: TextStyle(
                              fontSize: 12.5,
                              color: GruPayColors.muted,
                            ),
                          )
                        : Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              _KvLine('指纹种子', preview.seedHex, mono: true),
                              _KvLine(
                                '屏幕 / DPR',
                                '${preview.screenLabel} · DPR ${preview.dpr} · 触点 ${preview.maxTouchPoints}',
                              ),
                              _KvLine(
                                '平台 / 硬件',
                                '${preview.platform} · ${preview.hardwareConcurrency} 核'
                                    '${preview.deviceMemory > 0 ? ' · ${preview.deviceMemory}GB' : ''}',
                              ),
                              _KvLine(
                                'WebGL GPU',
                                preview.webglRenderer.isEmpty
                                    ? '跟随系统'
                                    : preview.webglRenderer,
                                mono: true,
                              ),
                              if (preview.standalone)
                                const _KvLine('PWA 模式', 'iOS 主屏幕 (standalone)'),
                              _KvLine(
                                '指纹防护',
                                'Canvas/Audio/WebGL 确定性噪声 · WebRTC 防泄漏 · Client Hints 一致',
                              ),
                              _KvLine('网络代理', preview.proxy.displayLabel),
                              const SizedBox(height: 6),
                              Text(
                                preview.userAgent,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontFamily: 'monospace',
                                  color: GruPayColors.muted,
                                ),
                              ),
                              if (crossKernel) ...[
                                const SizedBox(height: 8),
                                Row(
                                  children: [
                                    Icon(
                                      Icons.info_outline,
                                      size: 14,
                                      color: GruPayColors.warn,
                                    ),
                                    const SizedBox(width: 6),
                                    const Expanded(
                                      child: Text(
                                        '跨内核模拟：底层引擎特征可能与真机存在细微差异，生产建议优先选「当前系统」或同平台设备。',
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          color: GruPayColors.warn,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ],
                            ],
                          ),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            OutlinedButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () =>
                  Navigator.of(ctx)
                      .pop((device: selected, fingerprint: preview)),
              child: Text(confirmLabel),
            ),
          ],
        );
      },
    ),
  );
}

/// 查看当前会话完整指纹与一键实时注入自检
Future<void> showFingerprintInspectorDialog(
  BuildContext context, {
  required BrowserFingerprint fingerprint,
  Future<Map<String, dynamic>?> Function()? onRunLiveCheck,
  VoidCallback? onChangeDevice,
}) async {
  Map<String, dynamic>? liveResult;
  var checking = false;

  await showDialog<void>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setDialogState) {
        return AlertDialog(
          title: Row(
            children: [
              const Icon(
                Icons.fingerprint,
                size: 20,
                color: GruPayColors.primary,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '会话指纹 · ${fingerprint.profileName}',
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          content: SizedBox(
            width: 520,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: GruPayColors.bg,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: GruPayColors.border),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        _KvLine('指纹种子', fingerprint.seedHex, mono: true),
                        _KvLine(
                          '系统族 / 平台',
                          '${fingerprint.osFamily} · ${fingerprint.platform.isEmpty ? '跟随系统' : fingerprint.platform}',
                        ),
                        _KvLine(
                          '屏幕 / DPR',
                          '${fingerprint.screenLabel} (可用高 ${fingerprint.availHeight}) · DPR ${fingerprint.dpr}',
                        ),
                        _KvLine(
                          '触点 / 硬件',
                          '触点 ${fingerprint.maxTouchPoints} · ${fingerprint.hardwareConcurrency} 核'
                              '${fingerprint.deviceMemory > 0 ? ' · ${fingerprint.deviceMemory}GB' : ''}',
                        ),
                        _KvLine(
                          'WebGL',
                          fingerprint.webglRenderer.isEmpty
                              ? '跟随系统'
                              : '${fingerprint.webglVendor} / ${fingerprint.webglRenderer}',
                          mono: true,
                        ),
                        _KvLine(
                          '语言 / 时区',
                          '${fingerprint.languages.join(', ')} · ${fingerprint.timezone}',
                        ),
                        if (fingerprint.standalone)
                          const _KvLine('PWA 模式', 'iOS 主屏幕 (standalone)'),
                        _KvLine(
                          '噪声与防泄漏',
                          'Canvas:${fingerprint.noiseCanvas ? '开' : '关'} · '
                              'Audio:${fingerprint.noiseAudio ? '开' : '关'} · '
                              'WebGL:${fingerprint.noiseWebgl ? '开' : '关'} · '
                              'WebRTC防护:${fingerprint.blockWebRtc ? '开' : '关'}',
                        ),
                        _KvLine('代理配置', fingerprint.proxy.displayLabel),
                        const SizedBox(height: 6),
                        SelectableText(
                          fingerprint.userAgent.isEmpty
                              ? '使用系统默认 User-Agent'
                              : fingerprint.userAgent,
                          style: const TextStyle(
                            fontSize: 11,
                            fontFamily: 'monospace',
                            color: GruPayColors.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
                  if (onRunLiveCheck != null) ...[
                    const SizedBox(height: 12),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          '页面实时注入自检',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: GruPayColors.muted,
                          ),
                        ),
                        OutlinedButton.icon(
                          onPressed: checking
                              ? null
                              : () async {
                                  setDialogState(() => checking = true);
                                  try {
                                    final res = await onRunLiveCheck();
                                    if (ctx.mounted) {
                                      setDialogState(() => liveResult = res);
                                    }
                                  } finally {
                                    if (ctx.mounted) {
                                      setDialogState(() => checking = false);
                                    }
                                  }
                                },
                          style: OutlinedButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 6,
                            ),
                          ),
                          icon: const Icon(
                            Icons.verified_user_outlined,
                            size: 15,
                          ),
                          label: Text(
                            checking ? '检测中…' : '运行自检',
                            style: const TextStyle(fontSize: 12),
                          ),
                        ),
                      ],
                    ),
                    if (liveResult != null) ...[
                      const SizedBox(height: 8),
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: GruPayColors.surfaceAlt,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: GruPayColors.border),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            if (liveResult!.containsKey('userAgent'))
                              _KvLine(
                                'User-Agent',
                                '${liveResult!['userAgent'] ?? '-'}',
                                mono: true,
                              ),
                            _KvLine(
                              'navigator.platform',
                              '${liveResult!['platform'] ?? '-'}',
                              mono: true,
                            ),
                            _KvLine(
                              'screen / dpr',
                              '${liveResult!['screen'] ?? '-'} · dpr ${liveResult!['dpr'] ?? '-'}',
                              mono: true,
                            ),
                            _KvLine(
                              'hardware / touch',
                              '${liveResult!['cores'] ?? '-'} 核 · touch ${liveResult!['touch'] ?? '-'} · webdriver ${liveResult!['webdriver']}',
                              mono: true,
                            ),
                            _KvLine(
                              'userAgentData',
                              '${liveResult!['uaData'] ?? '无'}',
                              mono: true,
                            ),
                            _KvLine(
                              'WebGL Renderer',
                              '${liveResult!['webgl'] ?? '-'}',
                              mono: true,
                            ),
                            if (liveResult!.containsKey('standalone'))
                              _KvLine(
                                'PWA 检测',
                                'standalone=${liveResult!['standalone']} · display-mode=${liveResult!['displayModeStandalone']}',
                                mono: true,
                              ),
                          ],
                        ),
                      ),
                    ],
                  ],
                ],
              ),
            ),
          ),
          actions: [
            OutlinedButton(
              onPressed: () async {
                final text = const JsonEncoder.withIndent('  ')
                    .convert(fingerprint.toJson());
                await Clipboard.setData(ClipboardData(text: text));
                if (ctx.mounted) {
                  showAppToast(
                    Overlay.of(ctx),
                    '已复制指纹 JSON',
                    tone: BadgeTone.success,
                  );
                }
              },
              child: const Text('复制 JSON'),
            ),
            if (onChangeDevice != null)
              OutlinedButton(
                onPressed: () {
                  Navigator.of(ctx).pop();
                  onChangeDevice();
                },
                child: const Text('更换设备/指纹'),
              ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('关闭'),
            ),
          ],
        );
      },
    ),
  );
}

class _DeviceTemplateChip extends StatelessWidget {
  const _DeviceTemplateChip({
    required this.profile,
    required this.selected,
    required this.recommended,
    required this.onTap,
  });

  final DeviceProfile profile;
  final bool selected;
  final bool recommended;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? GruPayColors.primarySoft : GruPayColors.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: BorderSide(
          color: selected ? GruPayColors.primary : GruPayColors.border,
          width: selected ? 1.4 : 1,
        ),
      ),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                profile.name,
                style: TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: selected ? GruPayColors.primary : GruPayColors.text,
                ),
              ),
              if (recommended) ...[
                const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 5,
                    vertical: 1,
                  ),
                  decoration: BoxDecoration(
                    color: GruPayColors.successSoft,
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: const Text(
                    '推荐',
                    style: TextStyle(
                      fontSize: 10,
                      fontWeight: FontWeight.w600,
                      color: GruPayColors.success,
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _KvLine extends StatelessWidget {
  const _KvLine(this.label, this.value, {this.mono = false});

  final String label;
  final String value;
  final bool mono;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 84,
            child: Text(
              label,
              style: const TextStyle(fontSize: 11.5, color: GruPayColors.muted),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: TextStyle(
                fontSize: 11.5,
                color: GruPayColors.text,
                fontFamily: mono ? 'monospace' : null,
              ),
            ),
          ),
        ],
      ),
    );
  }
}
