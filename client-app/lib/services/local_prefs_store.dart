import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

import '../models/client_models.dart';
import 'browser_fingerprint.dart';

/// 轻量级本机 JSON 配置存储（配置、会话和分用户的列表与任务缓存）
class LocalPrefsStore {
  LocalPrefsStore({this._customPath}) : _memoryOnly = false;

  LocalPrefsStore.memory() : _customPath = null, _memoryOnly = true;

  final String? _customPath;
  final bool _memoryOnly;

  File? _file;
  Map<String, dynamic> _data = {};
  Future<void> _writeChain = Future<void>.value();

  Future<void> open() async {
    if (_memoryOnly || kIsWeb) return;
    try {
      final path =
          _customPath ??
          '${(await getApplicationSupportDirectory()).path}/client_prefs.json';
      _file = File(path);
      if (await _file!.exists()) {
        final raw = await _file!.readAsString();
        if (raw.trim().isNotEmpty) {
          final decoded = jsonDecode(raw);
          if (decoded is Map<String, dynamic>) {
            _data = Map<String, dynamic>.from(decoded);
          }
        }
      }
    } catch (_) {
      _data = {};
    }
  }

  Future<void> _persist() {
    if (_memoryOnly || _file == null) return Future<void>.value();
    final revision = ++_revision;
    _writeChain = _writeChain.then((_) async {
      try {
        if (revision != _revision) return;
        final snapshot = jsonEncode(_data);
        await _file!.parent.create(recursive: true);
        final tmp = File('${_file!.path}.tmp');
        await tmp.writeAsString(snapshot, flush: true);
        await tmp.rename(_file!.path);
      } catch (error) {
        debugPrint("本地缓存写入失败: $error");
      }
    });
    return _writeChain;
  }

  int _revision = 0;

  Map<String, dynamic> cache(String scope) {
    final value = _data['cache_$scope'];
    return value is Map<String, dynamic> ? value : {};
  }

  Future<void> saveCache(String scope, Map<String, dynamic> value) {
    _data['cache_$scope'] = value;
    return _persist();
  }

  Future<void> flush() => _writeChain;

  Set<String> confirmedSessions(String scope) =>
      ((_data['sessions_$scope'] as List?) ?? []).whereType<String>().toSet();

  Future<void> saveConfirmedSessions(String scope, Set<String> ids) {
    _data['sessions_$scope'] = ids.toList();
    return _persist();
  }

  Set<String> get pendingDeletions =>
      ((_data['delete_sessions'] as List?) ?? []).whereType<String>().toSet();

  Future<void> pendingDeletion(String id, bool pending) {
    final ids = pendingDeletions;
    if (pending) {
      ids.add(id);
    } else {
      ids.remove(id);
    }
    _data['delete_sessions'] = ids.toList();
    return _persist();
  }

  String? draftAccount(String scope) => _data['web_draft_$scope'] as String?;

  Future<void> setDraftAccount(String scope, String id) {
    _data['web_draft_$scope'] = id;
    return _persist();
  }

  String? loadDeviceId() {
    final v = _data['device_id']?.toString().trim();
    return (v != null && v.isNotEmpty) ? v : null;
  }

  Future<void> saveDeviceId(String deviceId) {
    _data['device_id'] = deviceId;
    return _persist();
  }

  String? loadLastStatsDate() {
    final v = _data['last_stats_date']?.toString().trim();
    return (v != null && v.isNotEmpty) ? v : null;
  }

  Future<void> saveLastStatsDate(String ymd) {
    _data['last_stats_date'] = ymd;
    return _persist();
  }

  /// 服务端下发的最新版本信息（离线时也能继续提示更新）
  Map<String, dynamic>? loadAppUpdate() {
    final raw = _data['app_update'];
    return raw is Map<String, dynamic> ? Map<String, dynamic>.from(raw) : null;
  }

  Future<void> saveAppUpdate(Map<String, dynamic> info) {
    _data['app_update'] = info;
    return _persist();
  }

  SchedulerConfig loadConfig() {
    final raw = _data['config'];
    if (raw is Map<String, dynamic>) {
      return SchedulerConfig.fromJson(raw);
    }
    return const SchedulerConfig();
  }

  Future<void> saveConfig(SchedulerConfig config) {
    _data['config'] = config.toJson();
    return _persist();
  }

  Map<String, dynamic>? loadSession() {
    final raw = _data['session'];
    if (raw is Map<String, dynamic>) {
      return Map<String, dynamic>.from(raw);
    }
    return null;
  }

  Future<void> saveSession(Map<String, dynamic> session) {
    _data['session'] = session;
    return _persist();
  }

  Future<void> clearSession() {
    _data.remove('session');
    return _persist();
  }

  String? loadScriptsJson() {
    final v = _data['scripts_json']?.toString();
    return (v != null && v.isNotEmpty) ? v : null;
  }

  Future<void> saveScriptsJson(String json) {
    _data['scripts_json'] = json;
    return _persist();
  }

  List<DeviceProfile> loadDevices() {
    final raw = _data['devices'];
    if (raw is List) {
      final list = <DeviceProfile>[];
      for (final item in raw) {
        if (item is Map<String, dynamic>) {
          final p = DeviceProfile.fromJson(item);
          if (p.id.isNotEmpty) list.add(p);
        }
      }
      if (list.isNotEmpty) return list;
    }
    return List<DeviceProfile>.from(DeviceProfile.defaults);
  }

  Future<void> saveDevices(List<DeviceProfile> devices) {
    _data['devices'] = devices.map((d) => d.toJson()).toList(growable: false);
    return _persist();
  }

  Map<String, BrowserFingerprint> loadFingerprints() {
    final raw = _data['fingerprints'];
    final out = <String, BrowserFingerprint>{};
    if (raw is Map) {
      raw.forEach((key, value) {
        if (value is Map) {
          final k = key.toString().trim();
          if (k.isNotEmpty) {
            out[k] = BrowserFingerprint.fromJson(
              Map<String, dynamic>.from(value),
            );
          }
        }
      });
    }
    return out;
  }

  Future<void> saveFingerprints(Map<String, BrowserFingerprint> items) {
    _data['fingerprints'] = {
      for (final entry in items.entries) entry.key: entry.value.toJson(),
    };
    return _persist();
  }
}
