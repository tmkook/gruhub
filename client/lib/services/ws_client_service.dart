import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../models/client_models.dart';
import 'device_service.dart';

class ClientNoticeEvent {
  const ClientNoticeEvent(this.message, {this.isError = true});

  final String message;
  final bool isError;
}

class _PendingRequest {
  _PendingRequest({
    required this.id,
    required this.completer,
    required this.timeout,
  });

  final String id;
  final Completer<ClientSnapshot> completer;
  final Timer timeout;
}

class WsClientService extends ChangeNotifier {
  WsClientService({DeviceService? deviceService})
    : _device = deviceService ?? DeviceService.instance;

  final DeviceService _device;
  final _noticeController = StreamController<ClientNoticeEvent>.broadcast();

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _subscription;
  _PendingRequest? _pending;
  Timer? _heartbeatTimer;
  Timer? _retryTimer;

  int _requestSequence = 0;
  int _retryDelayMs = 1000;
  int _latencyMs = 0;

  String? _deviceId;
  String _deviceModel = '设备';
  LoginCredentials? _login;
  ClientSnapshot? _snapshot;

  bool _online = false;
  bool _ready = false;
  bool _authenticatedOnce = false;
  String _connectionText = '未连接';
  ConnectionTone _connectionTone = ConnectionTone.idle;
  bool _authRejectedNeedsSettings = false;

  Stream<ClientNoticeEvent> get notices => _noticeController.stream;

  String? get deviceId => _deviceId;
  String get deviceModel => _deviceModel;
  LoginCredentials? get login => _login;
  ClientSnapshot? get snapshot => _snapshot;

  bool get online => _online;
  bool get ready => _ready;
  bool get hasPending => _pending != null;
  bool get isLoggedIn => _authenticatedOnce && _login != null;
  int? get latencyMs => _online ? _latencyMs : null;

  String get connectionText => _connectionText;
  ConnectionTone get connectionTone => _connectionTone;
  bool get authRejectedNeedsSettings => _authRejectedNeedsSettings;

  void consumeAuthRejectedFlag() {
    _authRejectedNeedsSettings = false;
  }

  void notify(String text, {bool isError = true}) {
    final trimmed = text.trim();
    if (trimmed.isEmpty || _noticeController.isClosed) return;
    _noticeController.add(ClientNoticeEvent(trimmed, isError: isError));
  }

  Future<LoginCredentials?> boot() async {
    try {
      _deviceId = await _device.getDeviceId();
      _deviceModel = await _device.getDeviceModel();
      notifyListeners();
    } catch (_) {
      notify('读取设备标识失败，请重新打开应用');
      return null;
    }

    try {
      final saved = await _device.loadCredentials();
      if (saved != null && saved.endpoint.isNotEmpty) {
        _login = saved;
        _ready = false;
        _retryDelayMs = 1000;
        connect();
        return saved;
      }
    } catch (_) {
      // Ignore unavailable secure storage in dev environments.
    }
    return null;
  }

  Future<void> signIn(LoginCredentials credentials) async {
    if (_deviceId == null || _deviceId!.isEmpty) {
      throw StateError('设备信息尚未就绪');
    }
    _ready = false;
    _stopForeground();
    _login = credentials;
    _retryDelayMs = 1000;
    connect();
  }

  Future<void> signOut() async {
    _login = null;
    _authenticatedOnce = false;
    _ready = false;
    _stopForeground();
    _disconnect(clearSnapshot: true);
    _setConnection('未连接', ConnectionTone.idle);
    try {
      await _device.clearCredentials();
      notify('已退出登录', isError: false);
    } catch (_) {
      notifyListeners();
    }
  }

  void connect() {
    _disconnect(clearSnapshot: true);
    final creds = _login;
    if (creds == null) return;

    _setConnection('连接中', ConnectionTone.busy);

    late final WebSocketChannel channel;
    try {
      channel = WebSocketChannel.connect(Uri.parse(creds.endpoint));
    } catch (e) {
      notify('连接失败：$e');
      _scheduleReconnect();
      return;
    }

    _channel = channel;
    _subscription = channel.stream.listen(
      (event) => _handleMessage(channel, event),
      onError: (_) {},
      onDone: () => _handleClose(channel),
      cancelOnError: false,
    );

    unawaited(_authenticate(channel, creds));
  }

  Future<void> _authenticate(
    WebSocketChannel channel,
    LoginCredentials creds,
  ) async {
    try {
      await channel.ready;
      if (_channel != channel) return;

      final data = await request('auth', {
        'username': creds.username,
        'password': creds.password,
        'device_uid': _deviceId,
        'device_name': creds.deviceName,
        'device_model': _deviceModel,
        'ready': _ready,
      });
      if (_channel != channel) return;

      _online = true;
      _authenticatedOnce = true;
      _retryDelayMs = 1000;
      _applySnapshot(data);
      _setConnection('已连接', ConnectionTone.on);

      _latencyMs = 0;
      _heartbeatTimer?.cancel();
      _heartbeatTimer = Timer.periodic(const Duration(seconds: 20), (_) async {
        if (_pending != null || _channel != channel) return;
        final sw = Stopwatch()..start();
        final ok = await perform('heartbeat', {'ping_ms': _latencyMs});
        sw.stop();
        if (ok && _channel == channel) {
          _latencyMs = sw.elapsedMilliseconds.clamp(0, 120000);
          notifyListeners();
        }
      });

      try {
        await _device.saveCredentials(creds);
      } catch (_) {
        notify('系统安全存储不可用，下次启动需重新登录');
      }
    } catch (e) {
      if (_channel == channel) {
        notify(_errorText(e));
        unawaited(channel.sink.close());
      }
    }
  }

  void _handleMessage(WebSocketChannel channel, dynamic raw) {
    if (_channel != channel) return;
    if (raw is! String) return;

    Map<String, dynamic> msg;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map<String, dynamic>) return;
      msg = decoded;
    } catch (_) {
      return;
    }

    final pending = _pending;
    if (pending == null || msg['request_id']?.toString() != pending.id) return;

    _pending = null;
    pending.timeout.cancel();
    notifyListeners();

    if (msg['ok'] == true && msg['data'] is Map<String, dynamic>) {
      pending.completer.complete(
        ClientSnapshot.fromJson(msg['data'] as Map<String, dynamic>),
      );
    } else {
      pending.completer.completeError(
        StateError(msg['error']?.toString() ?? '操作失败'),
      );
    }
  }

  void _handleClose(WebSocketChannel channel) {
    if (_channel != channel) return;
    final closeCode = channel.closeCode;
    _disconnect(clearSnapshot: true);
    _setConnection('未连接', ConnectionTone.idle);

    if (closeCode == 4003 || closeCode == 4009 || closeCode == 1008) {
      _ready = false;
      _stopForeground();
      notify(
        closeCode == 4009 ? '此设备已在另一连接登录' : '认证或访问被拒绝，请检查设置',
      );
      if (_authenticatedOnce) {
        _authRejectedNeedsSettings = true;
      }
      notifyListeners();
      return;
    }

    if (_login != null) {
      _scheduleReconnect();
    }
  }

  void _scheduleReconnect() {
    _setConnection('等待重连', ConnectionTone.busy);
    _retryTimer?.cancel();
    _retryTimer = Timer(Duration(milliseconds: _retryDelayMs), connect);
    _retryDelayMs = (_retryDelayMs * 2).clamp(1000, 30000);
  }

  void _clearPending(Object err) {
    final p = _pending;
    if (p == null) return;
    _pending = null;
    p.timeout.cancel();
    if (!p.completer.isCompleted) {
      p.completer.completeError(err);
    }
  }

  void _disconnect({required bool clearSnapshot}) {
    _heartbeatTimer?.cancel();
    _heartbeatTimer = null;
    _retryTimer?.cancel();
    _retryTimer = null;

    final oldSub = _subscription;
    _subscription = null;
    unawaited(oldSub?.cancel());

    final oldChannel = _channel;
    _channel = null;
    unawaited(oldChannel?.sink.close());

    _online = false;
    _clearPending(StateError('连接已关闭'));
    if (clearSnapshot) {
      _snapshot = null;
    }
    notifyListeners();
  }

  Future<ClientSnapshot> request(
    String type, [
    Map<String, dynamic> data = const {},
  ]) {
    final channel = _channel;
    if (channel == null || _pending != null) {
      return Future.error(StateError('请等待连接或当前操作完成'));
    }
    final id = (++_requestSequence).toString();
    final completer = Completer<ClientSnapshot>();
    final timeout = Timer(const Duration(seconds: 30), () {
      unawaited(channel.sink.close(4000, 'timeout'));
    });

    _pending = _PendingRequest(id: id, completer: completer, timeout: timeout);
    notifyListeners();

    final payload = <String, dynamic>{
      'type': type,
      'request_id': id,
      ...data,
    };
    channel.sink.add(jsonEncode(payload));
    return completer.future;
  }

  Future<bool> perform(
    String type, [
    Map<String, dynamic> data = const {},
  ]) async {
    try {
      final snap = await request(type, data);
      _applySnapshot(snap);
      return true;
    } catch (e) {
      notify(_errorText(e));
      return false;
    }
  }

  Future<void> toggleDeviceService(bool start) async {
    try {
      if (start) {
        await _device.setForegroundService(true);
      }
      final changed = await perform('device.ready', {'ready': start});
      if ((!changed && start) || (changed && !start)) {
        _stopForeground();
      }
    } catch (_) {
      notify('系统未允许开启设备服务');
      notifyListeners();
    }
  }

  Future<void> authorizeAccount({int? accountId, required String grant}) async {
    final payload = <String, dynamic>{'grant': grant};
    if (accountId != null) {
      payload['id'] = accountId;
    }
    final snap = await request('account.authorize', payload);
    _applySnapshot(snap);
  }

  Future<void> setAccountReady(int accountId, bool ready) async {
    await perform('account.ready', {'id': accountId, 'ready': ready});
  }

  Future<void> revokeAccount(int accountId) async {
    await perform('account.revoke', {'id': accountId});
  }

  void _applySnapshot(ClientSnapshot data) {
    _snapshot = data;
    _ready = data.readyStatus;
    notifyListeners();
  }

  void _setConnection(String text, ConnectionTone tone) {
    _connectionText = text;
    _connectionTone = tone;
    notifyListeners();
  }

  void _stopForeground() {
    unawaited(_device.setForegroundService(false).catchError((_) {}));
  }

  String _errorText(Object e) {
    if (e is StateError) return e.message;
    if (e is FormatException) return e.message;
    return e.toString();
  }

  @override
  void dispose() {
    _disconnect(clearSnapshot: false);
    unawaited(_noticeController.close());
    super.dispose();
  }
}
