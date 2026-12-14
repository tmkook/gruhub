import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:launch_at_startup/launch_at_startup.dart';

/// 跨端保活与自启服务（Android 前台常驻服务 + 桌面端开机自启）
class KeepAliveService {
  KeepAliveService._();

  static final KeepAliveService instance = KeepAliveService._();

  static const _channel = MethodChannel('com.grupay.client/device');

  bool get isDesktop =>
      !kIsWeb && (Platform.isMacOS || Platform.isWindows || Platform.isLinux);

  bool get isAndroid => !kIsWeb && Platform.isAndroid;

  Future<void> setForegroundService(bool active) async {
    if (!isAndroid) return;
    try {
      await _channel.invokeMethod<void>('setForegroundService', {
        'active': active,
      });
    } catch (_) {}
  }

  late final LaunchAtLogin? _startup = _createStartup();

  LaunchAtLogin? _createStartup() {
    if (!isDesktop || !LaunchAtLogin.isSupported()) return null;
    const name = 'GRUPAY 核销客户端';
    return LaunchAtLogin.createWithIdAndDisplayName(name, name)
      ?..setProgram(Platform.resolvedExecutable, []);
  }

  Future<bool> isAutostartEnabled() async {
    if (!isDesktop) return false;
    try {
      return _startup?.isEnabled ?? false;
    } catch (_) {
      return false;
    }
  }

  Future<void> setAutostartEnabled(bool enabled) async {
    if (!isDesktop) return;
    try {
      if (enabled) {
        _startup?.enable();
      } else {
        _startup?.disable();
      }
    } catch (_) {}
  }
}
