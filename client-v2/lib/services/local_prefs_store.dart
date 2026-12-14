import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:path_provider/path_provider.dart';

import '../models/client_models.dart';

/// 轻量级本机 JSON 配置存储（仅存设备配置/登录会话/模拟设备/脚本缓存，账号与订单统一由服务端 SQLite 托管并通过 WS 同步）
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
    final snapshot = jsonEncode(_data);
    _writeChain = _writeChain.then((_) async {
      try {
        await _file!.parent.create(recursive: true);
        final tmp = File('${_file!.path}.tmp');
        await tmp.writeAsString(snapshot, flush: true);
        await tmp.rename(_file!.path);
      } catch (_) {}
    });
    return _writeChain;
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
}
