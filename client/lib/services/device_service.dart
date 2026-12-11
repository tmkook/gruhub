import 'dart:convert';
import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:launch_at_startup/launch_at_startup.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:uuid/uuid.dart';

import '../models/client_models.dart';

class DeviceService {
  DeviceService._();

  static final DeviceService instance = DeviceService._();

  static const _channel = MethodChannel('com.grupay.client/device');
  static const _loginKey = 'grupay_login_credentials';
  static const _uaKey = 'grupay_browser_ua';
  static const _accountCookiePrefix = 'grupay_account_cookie_';

  final FlutterSecureStorage _secureStorage = const FlutterSecureStorage(
    mOptions: MacOsOptions(usesDataProtectionKeychain: false),
  );
  final DeviceInfoPlugin _deviceInfo = DeviceInfoPlugin();

  bool get isDesktop =>
      !kIsWeb && (Platform.isMacOS || Platform.isWindows || Platform.isLinux);

  bool get isAndroid => !kIsWeb && Platform.isAndroid;

  bool get isIOS => !kIsWeb && Platform.isIOS;

  Future<String> getDeviceId() async {
    if (isAndroid) {
      final id = await _channel.invokeMethod<String>('getDeviceId');
      if (id == null || id.isEmpty) {
        throw StateError('设备标识不可用');
      }
      return id;
    }

    if (isIOS) {
      final info = await _deviceInfo.iosInfo;
      final id = info.identifierForVendor;
      if (id == null || id.isEmpty) {
        throw StateError('设备标识不可用');
      }
      return id;
    }

    final dir = await getApplicationSupportDirectory();
    await dir.create(recursive: true);
    final file = File('${dir.path}${Platform.pathSeparator}installation-id');
    if (await file.exists()) {
      final existing = (await file.readAsString()).trim();
      if (existing.isNotEmpty) return existing;
    }
    final generated = const Uuid().v4();
    await file.writeAsString(generated);
    return generated;
  }

  Future<String> getDefaultDeviceName() async {
    try {
      if (isAndroid) {
        final info = await _deviceInfo.androidInfo;
        final label = '${info.brand} ${info.model}'.trim();
        if (label.isNotEmpty) return label;
      }
      if (isIOS) {
        final info = await _deviceInfo.iosInfo;
        if (info.name.trim().isNotEmpty) return info.name.trim();
        if (info.utsname.machine.isNotEmpty) return info.utsname.machine;
      }
      if (!kIsWeb && Platform.isMacOS) {
        final info = await _deviceInfo.macOsInfo;
        if (info.computerName.trim().isNotEmpty) {
          return info.computerName.trim();
        }
        if (info.model.trim().isNotEmpty) return info.model.trim();
      }
      if (!kIsWeb && Platform.isWindows) {
        final info = await _deviceInfo.windowsInfo;
        if (info.computerName.trim().isNotEmpty) {
          return info.computerName.trim();
        }
      }
      if (!kIsWeb && Platform.localHostname.trim().isNotEmpty) {
        return Platform.localHostname.trim();
      }
    } catch (_) {
      // Fallback below.
    }
    return getDeviceModel();
  }

  Future<String> getDeviceModel() async {
    try {
      if (isAndroid) {
        final info = await _deviceInfo.androidInfo;
        final label = '${info.brand} ${info.model}'.trim();
        return label.isEmpty ? 'Android' : label;
      }
      if (isIOS) {
        final info = await _deviceInfo.iosInfo;
        return info.utsname.machine.isNotEmpty ? info.utsname.machine : 'iOS';
      }
      if (!kIsWeb && Platform.isMacOS) {
        final info = await _deviceInfo.macOsInfo;
        return info.model.isNotEmpty ? info.model : 'macOS';
      }
      if (!kIsWeb && Platform.isWindows) {
        final info = await _deviceInfo.windowsInfo;
        return info.computerName.isNotEmpty ? info.computerName : 'Windows';
      }
    } catch (_) {
      // Fallback below.
    }
    return Platform.operatingSystem;
  }

  Future<void> setForegroundService(bool active) async {
    if (!isAndroid) return;
    await _channel.invokeMethod<void>('setForegroundService', {
      'active': active,
    });
  }

  Future<String?> _readSecret(String key) async {
    try {
      final value = await _secureStorage.read(key: key);
      if (value != null && value.isNotEmpty) return value;
    } catch (_) {}
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(key);
  }

  Future<void> _writeSecret(String key, String value) async {
    try {
      await _secureStorage.write(key: key, value: value);
      return;
    } catch (_) {}
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, value);
  }

  Future<void> _deleteSecret(String key) async {
    try {
      await _secureStorage.delete(key: key);
    } catch (_) {}
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(key);
  }

  Future<LoginCredentials?> loadCredentials() async {
    final raw = await _readSecret(_loginKey);
    if (raw == null || raw.isEmpty) return null;
    final decoded = jsonDecode(raw);
    if (decoded is! Map<String, dynamic>) return null;
    return LoginCredentials.fromJson(decoded);
  }

  Future<void> saveCredentials(LoginCredentials credentials) async {
    await _writeSecret(_loginKey, jsonEncode(credentials.toJson()));
  }

  Future<void> clearCredentials() async {
    await _deleteSecret(_loginKey);
  }

  Future<void> saveAccountCookie(int accountId, String cookie) async {
    final trimmed = cookie.trim();
    if (trimmed.isEmpty) return;
    await _writeSecret('$_accountCookiePrefix$accountId', trimmed);
  }

  Future<String?> loadAccountCookie(int accountId) async {
    final raw = await _readSecret('$_accountCookiePrefix$accountId');
    final trimmed = raw?.trim() ?? '';
    return trimmed.isEmpty ? null : trimmed;
  }

  Future<void> deleteAccountCookie(int accountId) async {
    await _deleteSecret('$_accountCookiePrefix$accountId');
  }

  Future<void> clearAllAccountCookies() async {
    try {
      final all = await _secureStorage.readAll();
      for (final key in all.keys) {
        if (key.startsWith(_accountCookiePrefix)) {
          await _secureStorage.delete(key: key);
        }
      }
    } catch (_) {}
    final prefs = await SharedPreferences.getInstance();
    for (final key in prefs.getKeys()) {
      if (key.startsWith(_accountCookiePrefix)) {
        await prefs.remove(key);
      }
    }
  }

  Future<String> loadUserAgent() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_uaKey) ?? '';
  }

  Future<String> saveUserAgent(String raw) async {
    final ua = validateUserAgent(raw);
    final prefs = await SharedPreferences.getInstance();
    if (ua.isEmpty) {
      await prefs.remove(_uaKey);
    } else {
      await prefs.setString(_uaKey, ua);
    }
    return ua;
  }

  Future<bool> isAutostartEnabled() async {
    if (!isDesktop) return false;
    try {
      return await launchAtStartup.isEnabled();
    } catch (_) {
      return false;
    }
  }

  Future<void> setAutostartEnabled(bool enabled) async {
    if (!isDesktop) return;
    if (enabled) {
      await launchAtStartup.enable();
    } else {
      await launchAtStartup.disable();
    }
  }
}
