import 'dart:async';

import 'package:flutter/material.dart';

import '../models/client_models.dart';

class GruPayColors {
  static const primary = Color(0xFF1E88E5);
  static const primaryHover = Color(0xFF1976D2);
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
      contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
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
        textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: GruPayColors.text,
        backgroundColor: GruPayColors.surface,
        side: const BorderSide(color: GruPayColors.border),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        textStyle: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500),
      ),
    ),
    dialogTheme: DialogThemeData(
      backgroundColor: GruPayColors.surface,
      surfaceTintColor: Colors.transparent,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
    ),
  );
}

enum ToastTone { info, success, error }

OverlayEntry? _activeToastEntry;
Timer? _activeToastTimer;

/// Shows a floating non-intrusive toast that never squeezes page layouts.
void showAppToast(
  BuildContext context,
  String message, {
  ToastTone tone = ToastTone.error,
  Duration duration = const Duration(milliseconds: 2600),
}) {
  final overlay = Overlay.maybeOf(context, rootOverlay: true);
  if (overlay == null) return;
  showAppToastInOverlay(overlay, message, tone: tone, duration: duration);
}

void showAppToastInOverlay(
  OverlayState overlay,
  String message, {
  ToastTone tone = ToastTone.error,
  Duration duration = const Duration(milliseconds: 2600),
}) {
  final text = message.trim();
  if (text.isEmpty || !overlay.mounted) return;

  _activeToastTimer?.cancel();
  _activeToastEntry?.remove();
  _activeToastEntry = null;

  late final OverlayEntry entry;
  entry = OverlayEntry(
    builder: (ctx) => _FloatingToast(
      message: text,
      tone: tone,
      onDismiss: () {
        if (_activeToastEntry == entry) {
          _activeToastTimer?.cancel();
          entry.remove();
          _activeToastEntry = null;
        }
      },
    ),
  );

  _activeToastEntry = entry;
  overlay.insert(entry);
  _activeToastTimer = Timer(duration, () {
    if (_activeToastEntry == entry) {
      entry.remove();
      _activeToastEntry = null;
    }
  });
}

class _FloatingToast extends StatelessWidget {
  const _FloatingToast({
    required this.message,
    required this.tone,
    required this.onDismiss,
  });

  final String message;
  final ToastTone tone;
  final VoidCallback onDismiss;

  @override
  Widget build(BuildContext context) {
    final (bg, fg, icon) = switch (tone) {
      ToastTone.error => (
        const Color(0xFF1F2937),
        const Color(0xFFFCA5A5),
        Icons.error_outline,
      ),
      ToastTone.success => (
        const Color(0xFF1F2937),
        const Color(0xFF86EFAC),
        Icons.check_circle_outline,
      ),
      ToastTone.info => (
        const Color(0xFF1F2937),
        const Color(0xFF93C5FD),
        Icons.info_outline,
      ),
    };

    return Positioned(
      top: MediaQuery.paddingOf(context).top + 14,
      left: 16,
      right: 16,
      child: IgnorePointer(
        ignoring: false,
        child: Center(
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              onTap: onDismiss,
              borderRadius: BorderRadius.circular(12),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: bg.withValues(alpha: 0.94),
                    borderRadius: BorderRadius.circular(12),
                    boxShadow: const [
                      BoxShadow(
                        color: Color(0x28000000),
                        blurRadius: 18,
                        offset: Offset(0, 6),
                      ),
                    ],
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(icon, size: 17, color: fg),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          message,
                          style: const TextStyle(
                            color: Colors.white,
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                            height: 1.35,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class StatusBadge extends StatelessWidget {
  const StatusBadge({
    super.key,
    required this.text,
    required this.tone,
  });

  final String text;
  final ConnectionTone tone;

  @override
  Widget build(BuildContext context) {
    final (bg, fg) = switch (tone) {
      ConnectionTone.idle => (GruPayColors.idleSoft, GruPayColors.idleText),
      ConnectionTone.busy => (GruPayColors.warnSoft, GruPayColors.warn),
      ConnectionTone.on => (GruPayColors.successSoft, GruPayColors.success),
      ConnectionTone.off => (GruPayColors.idleSoft, GruPayColors.muted),
    };

    return Container(
      height: 24,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 6,
            height: 6,
            decoration: BoxDecoration(
              color: fg,
              shape: BoxShape.circle,
            ),
          ),
          const SizedBox(width: 6),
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

class BrandLogo extends StatelessWidget {
  const BrandLogo({
    super.key,
    this.size = 36,
    this.radius = 10,
    this.fontSize = 15,
  });

  final double size;
  final double radius;
  final double fontSize;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF2196F3), Color(0xFF1565C0)],
        ),
        borderRadius: BorderRadius.circular(radius),
        boxShadow: [
          BoxShadow(
            color: GruPayColors.primary.withValues(alpha: 0.28),
            blurRadius: 12,
            offset: const Offset(0, 4),
          ),
        ],
      ),
      alignment: Alignment.center,
      child: Text(
        'G',
        style: TextStyle(
          color: Colors.white,
          fontWeight: FontWeight.w700,
          fontSize: fontSize,
        ),
      ),
    );
  }
}
