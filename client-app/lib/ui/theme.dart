import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../models/client_models.dart';

class GruPayColors {
  static const primary = Color(0xFF1E88E5);
  static const primarySoft = Color(0xFFE8F3FD);
  static const bg = Color(0xFFF5F7FB);
  static const surface = Color(0xFFFFFFFF);
  static const surfaceAlt = Color(0xFFF9FAFC);
  static const border = Color(0xFFE5E8F0);
  static const text = Color(0xFF111827);
  static const muted = Color(0xFF6B7280);
  static const danger = Color(0xFFDC2626);
  static const dangerSoft = Color(0xFFFEF2F2);
  static const dangerBorder = Color(0xFFFECACA);
  static const success = Color(0xFF16A34A);
  static const successSoft = Color(0xFFECFDF3);
  static const warn = Color(0xFFD97706);
  static const warnSoft = Color(0xFFFFF7ED);
  static const idleSoft = Color(0xFFF1F5F9);
  static const idleText = Color(0xFF64748B);
}

ThemeData buildGruPayTheme() {
  final base = ThemeData(
    useMaterial3: true,
    colorScheme: ColorScheme.fromSeed(
      seedColor: GruPayColors.primary,
      primary: GruPayColors.primary,
      surface: GruPayColors.surface,
      error: GruPayColors.danger,
    ),
    scaffoldBackgroundColor: GruPayColors.bg,
  );

  return base.copyWith(
    textTheme: base.textTheme.apply(
      bodyColor: GruPayColors.text,
      displayColor: GruPayColors.text,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: GruPayColors.surfaceAlt,
      isDense: true,
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      hintStyle: const TextStyle(color: Color(0xFF9CA3AF), fontSize: 13.5),
      labelStyle: const TextStyle(color: GruPayColors.muted, fontSize: 13.5),
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: const BorderSide(color: GruPayColors.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: const BorderSide(color: GruPayColors.border),
      ),
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(11),
        borderSide: const BorderSide(color: GruPayColors.primary, width: 1.5),
      ),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: GruPayColors.primary,
        foregroundColor: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        textStyle: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w600),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: GruPayColors.text,
        backgroundColor: GruPayColors.surface,
        side: const BorderSide(color: GruPayColors.border),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        textStyle: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w500),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: GruPayColors.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    ),
  );
}

class PillBadge extends StatelessWidget {
  const PillBadge({
    super.key,
    required this.text,
    required this.tone,
    this.showDot = true,
  });

  final String text;
  final BadgeTone tone;
  final bool showDot;

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = switch (tone) {
      BadgeTone.neutral => (GruPayColors.idleSoft, GruPayColors.idleText),
      BadgeTone.info => (GruPayColors.primarySoft, GruPayColors.primary),
      BadgeTone.success => (GruPayColors.successSoft, GruPayColors.success),
      BadgeTone.warn => (GruPayColors.warnSoft, GruPayColors.warn),
      BadgeTone.danger => (GruPayColors.dangerSoft, GruPayColors.danger),
    };

    return Container(
      height: 24,
      padding: const EdgeInsets.symmetric(horizontal: 9),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (showDot) ...[
            Container(
              width: 6,
              height: 6,
              decoration: BoxDecoration(color: fg, shape: BoxShape.circle),
            ),
            const SizedBox(width: 6),
          ],
          Text(
            text,
            style: TextStyle(
              color: fg,
              fontSize: 12,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

OverlayEntry? _activeToast;
Timer? _toastTimer;

void showAppToast(
  OverlayState overlay,
  String message, {
  BadgeTone tone = BadgeTone.info,
}) {
  final text = message.trim();
  if (text.isEmpty || !overlay.mounted) return;
  _toastTimer?.cancel();
  _activeToast?.remove();

  final iconColor = switch (tone) {
    BadgeTone.success => const Color(0xFF86EFAC),
    BadgeTone.warn => const Color(0xFFFCD34D),
    BadgeTone.danger => const Color(0xFFFCA5A5),
    _ => const Color(0xFF93C5FD),
  };

  late final OverlayEntry entry;
  entry = OverlayEntry(
    builder: (ctx) => Positioned(
      top: MediaQuery.paddingOf(ctx).top + 14,
      left: 16,
      right: 16,
      child: Center(
        child: Material(
          color: Colors.transparent,
          child: Container(
            constraints: const BoxConstraints(maxWidth: 440),
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: const Color(0xFF1F2937).withValues(alpha: 0.94),
              borderRadius: BorderRadius.circular(12),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x28000000),
                  blurRadius: 16,
                  offset: Offset(0, 6),
                ),
              ],
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.info_outline, size: 17, color: iconColor),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    text,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 13,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
  _activeToast = entry;
  overlay.insert(entry);
  _toastTimer = Timer(const Duration(milliseconds: 2600), () {
    if (_activeToast == entry) {
      entry.remove();
      _activeToast = null;
    }
  });
}

/// 用系统浏览器打开外链，只接受 HTTP(S)；打不开时返回 false。
Future<bool> openExternalUrl(String raw) async {
  final uri = Uri.tryParse(raw.trim());
  if (uri == null ||
      (uri.scheme != 'https' && uri.scheme != 'http') ||
      uri.host.isEmpty) {
    return false;
  }
  return launchUrl(uri, mode: LaunchMode.externalApplication);
}
