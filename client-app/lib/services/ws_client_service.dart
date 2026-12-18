import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../models/client_models.dart';
import 'local_client_controller.dart';

/// 与 client-server 通信的 HTTP 登录 + WSS 双向同步长连接客户端
class WsClientService {
  WsClientService(this.controller);

  final LocalClientController controller;

  WebSocketChannel? _channel;
  StreamSubscription<dynamic>? _sub;
  Timer? _heartbeatTimer;
  Timer? _reconnectTimer;
  final Random _random = Random();

  String _wsUrl = '';
  String _token = '';
  int _reconnectAttempt = 0;
  bool _manualClosed = false;
  DateTime? _lastHbSentAt;
  String? _lastHbId;

  void attach() {
    controller.onSignIn = _handleSignIn;
    controller.onChangePassword = _changePassword;
    controller.onLogout = _handleLogout;
    controller.onNotifyOrder = _handleNotifyOrder;
    controller.onAppResumed = _handleAppResumed;
    controller.onSessionRestored = _handleSessionRestored;
    controller.onAccountUpsert = _handleAccountUpsert;
    controller.onAccountDelete = _handleAccountDelete;
    controller.onOrderUpsert = _handleOrderUpsert;
    controller.onDeviceStateChanged = _sendHeartbeatNow;
  }

  void _handleAccountUpsert(LocalAccount account) {
    if (_channel == null) return;
    _send('account.upsert', account.toSyncMap(includeStats: false));
  }

  void _handleAccountDelete(String accountKey) {
    if (_channel == null || !controller.online) {
      controller.emitNotice('设备离线，请连接服务端后再删除账号', tone: BadgeTone.warn);
      return;
    }
    _send('account.delete', {'account_key': accountKey});
  }

  void _handleOrderUpsert(LocalOrderRecord order) {
    if (_channel == null) return;
    _send('order.upsert', order.toSyncMap());
  }

  static String _toHttpBase(String rawEndpoint) {
    var trimmed = rawEndpoint.trim();
    if (trimmed.endsWith('/')) {
      trimmed = trimmed.substring(0, trimmed.length - 1);
    }
    final uri = Uri.parse(trimmed);
    final httpScheme = switch (uri.scheme.toLowerCase()) {
      'wss' => 'https',
      'ws' => 'http',
      'https' => 'https',
      'http' => 'http',
      _ => throw const FormatException('不支持的服务端协议'),
    };
    final portPart = uri.hasPort ? ':${uri.port}' : '';
    return '$httpScheme://${uri.host}$portPart';
  }

  static String _signOrder(String orderNo, String tradeNo, String secret) {
    final hmac = Hmac(sha256, utf8.encode(secret));
    return hmac.convert(utf8.encode('$orderNo:$tradeNo')).toString();
  }

  Future<SignInResult> _handleSignIn({
    required String endpoint,
    required String username,
    required String password,
    required String deviceName,
  }) async {
    final httpBase = _toHttpBase(endpoint);
    final loginUrl = Uri.parse('$httpBase/api/client/login');
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 10);
    try {
      final req = await client.postUrl(loginUrl);
      req.headers.contentType = ContentType.json;
      req.write(
        jsonEncode({
          'username': username,
          'password': password,
          'device_id': controller.deviceId,
          'device_name': deviceName,
          'device_model': controller.deviceModel,
        }),
      );
      final resp = await req.close().timeout(const Duration(seconds: 10));
      final bodyText = await resp.transform(utf8.decoder).join();
      final decoded = jsonDecode(bodyText);
      if (decoded is! Map<String, dynamic> || decoded['code'] != 0) {
        final msg = decoded is Map ? decoded['message']?.toString() : null;
        throw StateError(msg ?? '登录失败（HTTP ${resp.statusCode}）');
      }

      final data = decoded['data'] as Map<String, dynamic>;
      final token = data['token']?.toString() ?? '';
      final wsUrl = data['ws_url']?.toString() ?? '';
      final user = (data['user'] as Map<String, dynamic>?) ?? {};
      final activeProduct =
          (data['product_name'] ?? user['product_name'] ?? controller.productName)
              .toString()
              .trim();
      final scripts = data['scripts'];
      final scriptSha = data['script_sha256']?.toString() ?? '';
      final balance = (user['available_balance'] as num?)?.toInt() ?? 0;

      if (token.isEmpty || wsUrl.isEmpty) {
        throw StateError('服务端未返回有效登录凭证');
      }

      if (activeProduct.isEmpty) throw StateError('服务端未返回产品标识');
      if (scripts is! String) throw StateError('服务端未返回产品脚本');
      controller.scriptManager.load(activeProduct, scripts, scriptSha);
      controller.scriptManager.activeProduct = activeProduct;
      await controller.cacheActiveScript();
      _token = token;
      _wsUrl = wsUrl;
      _manualClosed = false;
      controller.setAvailableBalance(balance);
      return SignInResult(
        productName: activeProduct,
        token: token,
        wsUrl: wsUrl,
      );
    } finally {
      client.close(force: true);
    }
  }

  Future<String> _changePassword(String oldPassword, String newPassword) async {
    final base = _toHttpBase(controller.serverEndpoint);
    final client = HttpClient()
      ..connectionTimeout = const Duration(seconds: 10);
    try {
      final req = await client.postUrl(Uri.parse('$base/api/client/password'));
      req.headers.contentType = ContentType.json;
      req.headers.set(HttpHeaders.authorizationHeader, 'Bearer $_token');
      req.write(
        jsonEncode({
          'old_password': oldPassword,
          'new_password': newPassword,
          'device_id': controller.deviceId,
        }),
      );
      final resp = await req.close().timeout(const Duration(seconds: 10));
      final body = await resp
          .transform(utf8.decoder)
          .join()
          .timeout(const Duration(seconds: 10));
      final result = jsonDecode(body) as Map<String, dynamic>;
      final token = result['data']?['token'] as String?;
      if (result['code'] != 0 || token == null || token.isEmpty) {
        throw StateError(result['message']?.toString() ?? '修改密码失败');
      }
      return token;
    } finally {
      client.close(force: true);
    }
  }

  void _handleSessionRestored({required String wsUrl, required String token}) {
    if (wsUrl.isEmpty || token.isEmpty) return;
    _wsUrl = wsUrl;
    _token = token;
    _manualClosed = false;
    unawaited(connect());
  }

  Future<void> _handleLogout() async {
    _manualClosed = true;
    _token = '';
    _wsUrl = '';
    _closeSocket();
  }

  void _handleAppResumed() {
    if (!_manualClosed &&
        controller.loggedIn &&
        !controller.online &&
        _wsUrl.isNotEmpty &&
        _token.isNotEmpty) {
      unawaited(connect());
    }
  }

  Future<void> connect() async {
    if (_manualClosed || _wsUrl.isEmpty || _token.isEmpty) return;
    _closeSocket();
    WebSocketChannel? attempt;
    try {
      final base = Uri.parse(_wsUrl);
      final uri = base.replace(
        queryParameters: {
          ...base.queryParameters,
          'device_id': controller.deviceId,
        },
      );
      final channel = IOWebSocketChannel.connect(
        uri,
        headers: {HttpHeaders.authorizationHeader: 'Bearer $_token'},
        connectTimeout: const Duration(seconds: 10),
      );
      attempt = channel;
      var connected = false;
      void disconnected() {
        if (connected && _channel == channel) _onDisconnected();
      }

      _channel = channel;

      _sub = channel.stream.asyncMap<void>(
        (raw) => _onRawMessage(channel, raw),
      ).listen(
        null,
        onDone: disconnected,
        onError: (_) => disconnected(),
        cancelOnError: true,
      );

      await channel.ready;
      if (_channel != channel) return;
      connected = true;
      _reconnectAttempt = 0;
      controller.setConnectionState(online: true, pingMs: 1);

      _send('client.hello', {
        'cached_order_keys': controller.orders.map((o) => o.id).toList(),
        'device_model': controller.deviceModel,
        'app_version': LocalClientController.appVersion,
        'script_sha256': controller.scriptManager.activeDigest,
        'app_platform': switch (Platform.operatingSystem) {
          'android' => 'android-arm64',
          'macos' => 'macos-arm64',
          'windows' => 'windows-x64',
          _ => '',
        },
        'capacity': _capacityPayload(),
      });

      _startHeartbeat();
    } catch (e) {
      if (_channel != attempt || _manualClosed) return;
      final cause = e is WebSocketChannelException ? e.inner : e;
      if (cause is WebSocketException &&
          (cause.httpStatusCode == 401 || cause.httpStatusCode == 403)) {
        await controller.logout();
        controller.emitNotice('登录凭证失效，请重新登录', tone: BadgeTone.danger);
        return;
      }
      controller.logWsMessage(
        direction: 'OUT',
        type: 'ws.connect_error',
        message: 'WS 连接失败（${e.runtimeType}）',
        level: LogLevel.warn,
      );
      _onDisconnected();
    }
  }

  Map<String, dynamic> _capacityPayload() {
    final cap = controller.capacity;
    return {
      'account_count': cap.accountCount,
      'ready_account_count': cap.readyAccountCount,
      'free_slots': cap.freeSlots,
      'pool_available_count': controller.poolAvailableCount,
    };
  }

  void _sendHeartbeatNow() {
    if (_channel == null) return;
    _lastHbSentAt = DateTime.now();
    _lastHbId = _send('client.heartbeat', {
      'device_ready': controller.deviceReady,
      'ping_ms': controller.pingMs,
      'capacity': _capacityPayload(),
    });
  }

  void _startHeartbeat() {
    _heartbeatTimer?.cancel();
    _heartbeatTimer = Timer.periodic(
      const Duration(seconds: 15),
      (_) => _sendHeartbeatNow(),
    );
  }

  void _onDisconnected() {
    _closeSocket();
    controller.setConnectionState(online: false, pingMs: 0);
    if (_manualClosed || !controller.loggedIn) {
      controller.setReconnecting(false);
      return;
    }

    controller.setReconnecting(true);
    _reconnectAttempt++;
    final baseMs = (1 << _reconnectAttempt.clamp(0, 5)).clamp(2, 30) * 1000;
    // 叠加 0~50% 随机抖动，避免服务端重启后所有在线设备同一时刻集中重连。
    final delayMs = baseMs + _random.nextInt(baseMs ~/ 2 + 1);
    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(Duration(milliseconds: delayMs), () {
      unawaited(connect());
    });
  }

  void _closeSocket() {
    _heartbeatTimer?.cancel();
    _heartbeatTimer = null;
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _sub?.cancel().ignore();
    _sub = null;
    try {
      _channel?.sink.close().ignore();
    } catch (_) {}
    _channel = null;
  }

  String? _send(String type, Map<String, dynamic> data, {String? id}) {
    final msgId = id ?? 'cli_${DateTime.now().millisecondsSinceEpoch}';
    final envelope = {
      'id': msgId,
      'type': type,
      'ts': DateTime.now().millisecondsSinceEpoch,
      'data': data,
    };
    final encoded = jsonEncode(envelope);
    try {
      final channel = _channel;
      if (channel == null) return null;
      channel.sink.add(encoded);
    } catch (_) {
      // 连接已断开时忽略，交给 onDone/onError 的重连流程处理。
      return null;
    }
    if (type != 'client.heartbeat') {
      controller.logWsMessage(
        direction: 'OUT',
        type: type,
        message: '发送 $type',
        payload: encoded,
      );
    }
    return msgId;
  }

  Future<void> _onRawMessage(WebSocketChannel channel, dynamic raw) async {
    if (_channel != channel) return;
    try {
      await _handleRawMessage(channel, raw);
    } catch (e) {
      controller.logWsMessage(
        direction: 'IN',
        type: 'ws.parse_error',
        message: '消息处理异常：$e',
        level: LogLevel.warn,
      );
    }
  }

  Future<void> _handleRawMessage(WebSocketChannel channel, dynamic raw) async {
    final text = raw is String ? raw : utf8.decode(raw as List<int>);
    Map<String, dynamic> msg;
    try {
      final decoded = jsonDecode(text);
      if (decoded is! Map<String, dynamic>) return;
      msg = decoded;
    } catch (_) {
      return;
    }

    final type = msg['type']?.toString() ?? '';
    final data = (msg['data'] as Map<String, dynamic>?) ?? const {};
    if (type != 'server.pong' && type != 'stats.sync') {
      controller.logWsMessage(
        direction: 'IN',
        type: type,
        message: '收到 $type',
        payload: text,
      );
    }

    switch (type) {
      case 'server.welcome':
        final prodName = (data['product_name'] ?? controller.productName)
            .toString();
        controller.setSessionInfo(
          username: data['username']?.toString() ?? controller.loginUsername,
          productName: prodName,
        );
        if (prodName.isNotEmpty) {
          controller.scriptManager.activeProduct = prodName;
        }
        // 服务端在脚本摘要不一致时随欢迎消息下发最新脚本，设备无需重新登录。
        final refreshed = data['scripts'];
        if (prodName.isNotEmpty && refreshed is String && refreshed.isNotEmpty) {
          try {
            controller.scriptManager.load(
              prodName,
              refreshed,
              data['script_sha256']?.toString() ?? '',
            );
            controller.scriptManager.activeProduct = prodName;
            await controller.cacheActiveScript();
            if (_channel != channel) return;
            controller.logWsMessage(
              direction: 'IN',
              type: 'script.refresh',
              message: '产品脚本已更新到最新版本',
              level: LogLevel.info,
            );
          } on FormatException catch (e) {
            if (_channel != channel) return;
            controller.logWsMessage(
              direction: 'IN',
              type: 'script.refresh',
              message: '产品脚本校验失败：${e.message}',
              level: LogLevel.warn,
            );
          }
        }
        if (data['available_balance'] is num) {
          controller.setAvailableBalance(
            (data['available_balance'] as num).toInt(),
          );
        }
        final rawAccounts = data['accounts'];
        final rawOrders = data['orders'];
        if (rawAccounts is List || rawOrders is List) {
          final accounts = <LocalAccount>[];
          if (rawAccounts is List) {
            for (final item in rawAccounts) {
              if (item is! Map<String, dynamic>) continue;
              try {
                final acc = LocalAccount.fromSyncMap(item);
                if (acc.id.isNotEmpty) accounts.add(acc);
              } catch (_) {
                // 单条账号异常不影响其余账号回填。
              }
            }
          }
          final orders = <LocalOrderRecord>[];
          if (rawOrders is List) {
            for (final item in rawOrders) {
              if (item is Map<String, dynamic>) {
                final ord = LocalOrderRecord.tryFromSyncMap(item);
                if (ord != null && ord.id.isNotEmpty) orders.add(ord);
              }
            }
          }
          controller.hydrateFromServer(
            deviceStats: data['device_stats'] as Map<String, dynamic>?,
            accounts: accounts,
            orders: orders,
            removedOrderKeys: (data['removed_order_keys'] as List? ?? [])
                .whereType<String>()
                .toSet(),
            accountsTotal:
                rawAccounts is List && rawAccounts.length == accounts.length
                ? data['accounts_total'] as int?
                : null,
          );
          controller.applyRemoteDevice(
            name: data['name'] as String?,
            ready: data['ready'] as bool?,
          );
        }
        break;

      case 'device.sync':
        controller.applyRemoteDevice(
          name: data['name'] as String?,
          ready: data['ready'] as bool?,
        );
        break;
      case 'app.update':
        controller.applyAppUpdate(data);
        break;
      case 'account.saved':
        controller.confirmAccount(data['account_key']?.toString() ?? '');
        break;
      case 'account.remove':
        controller.removeAccount(
          data['account_key']?.toString() ?? '',
          remote: true,
        );
        break;
      case 'order.saved':
        controller.confirmOrder(data['order_key']?.toString() ?? '');
        break;
      case 'order.remove':
        controller.removeRemoteOrder(data['order_key']?.toString() ?? '');
        break;
      case 'order.sync':
        final remote = LocalOrderRecord.tryFromSyncMap(data);
        if (remote != null && remote.id.isNotEmpty) {
          controller.applyRemoteOrder(remote);
        }
        break;
      case 'account.test.req':
      case 'order.query.req':
        unawaited(_handleManagementRequest(type, data));
        break;
      case 'stats.sync':
        controller.applyStatsSnapshot(data);
        break;
      case 'account.sync':
        final remoteAcc = LocalAccount.fromSyncMap(data);
        if (remoteAcc.id.isNotEmpty) {
          controller.applyRemoteAccount(remoteAcc);
          _sendHeartbeatNow();
        }
        break;

      case 'server.pong':
        final echoId = data['echo_id']?.toString();
        var pingMs = controller.pingMs;
        if (echoId != null && echoId == _lastHbId && _lastHbSentAt != null) {
          pingMs = DateTime.now()
              .difference(_lastHbSentAt!)
              .inMilliseconds
              .clamp(1, 9999);
        }
        controller.setConnectionState(online: true, pingMs: pingMs);
        break;

      case 'server.balance.sync':
        if (data['available_balance'] is num) {
          controller.setAvailableBalance(
            (data['available_balance'] as num).toInt(),
          );
        }
        break;

      case 'order.create.req':
        unawaited(_handleCreateOrderReq(data));
        break;

      case 'pool.prepull':
        final prod = data['product_name']?.toString().trim() ?? '';
        if (prod.isNotEmpty && prod != controller.productName) break;
        final rawTargets = data['targets'];
        if (rawTargets is List) {
          final targets = rawTargets.whereType<Map<String, dynamic>>().toList(
            growable: false,
          );
          unawaited(controller.handlePoolPrepull(targets));
        }
        break;

      case 'order.paid.ack':
        final orderNo = data['order_no']?.toString() ?? '';
        // 空单号会误匹配到尚未绑定单号的测试单/池单。
        if (orderNo.isEmpty) break;
        final ok = data['ok'] == true;
        final match = controller.orders.where((o) => o.orderNo == orderNo);
        if (match.isNotEmpty) {
          controller.markOrderNotifyResult(match.first.id, success: ok);
        }
        break;

      case 'client.kick':
        final reason = data['reason']?.toString() ?? '服务端断开连接';
        controller.emitNotice(reason, tone: BadgeTone.danger);
        unawaited(controller.logout());
        break;
    }
  }

  Future<void> _handleManagementRequest(
    String type,
    Map<String, dynamic> data,
  ) async {
    final channel = _channel;
    final test = type == 'account.test.req';
    final ack = <String, dynamic>{'req_id': data['req_id'], 'ok': false};
    try {
      if (test) {
        final key = data['account_key']?.toString() ?? '';
        ack['ok'] = await controller.testRecoverAccount(key);
        if (ack['ok'] != true) ack['message'] = '账号不可用、正在测试或建单失败';
      } else {
        final key = data['order_key']?.toString() ?? '';
        final snapshot = data['order'];
        final order =
            controller.orders.where((o) => o.id == key).firstOrNull ??
            (snapshot is Map<String, dynamic>
                ? LocalOrderRecord.tryFromSyncMap(snapshot)
                : null);
        final query = controller.onQueryOrder;
        if (order == null ||
            order.id != key ||
            query == null ||
            order.tradeNo.isEmpty) {
          throw StateError('缺少订单、交易号或查单执行器');
        }
        final paid =
            order.status == OrderRecordStatus.paid || await query(order);
        if (paid && order.status != OrderRecordStatus.paid) {
          // 服务端发起的查单同样回写本地，避免下一轮 20 秒轮询重复建连查单。
          controller.markOrderPaid(order.id);
        }
        ack['paid'] = paid;
        ack['ok'] = true;
      }
    } catch (_) {
      ack['message'] = test ? '测试恢复失败' : '客户端查单失败';
    }
    if (_channel != channel) return;
    _send(test ? 'account.test.ack' : 'order.query.ack', ack);
    if (test) _sendHeartbeatNow();
  }

  Future<void> _handleCreateOrderReq(Map<String, dynamic> data) async {
    final reqId = data['req_id']?.toString() ?? '';
    final orderNo = data['order_no']?.toString() ?? '';
    final connection = _channel;
    final amount = data['amount'];
    final ptcode = PayChannel.parse(data['ptcode']?.toString());
    if (ptcode == null || amount is! int || amount <= 0 || orderNo.isEmpty) {
      _send('order.create.ack', {
        'req_id': reqId,
        'order_no': orderNo,
        'ok': false,
        'error_message': '派单参数无效',
      });
      return;
    }
    final extractSchema = data['extract_schema'] == true;
    const maxTimeoutMs = 15000;
    final timeoutMs = ((data['timeout_ms'] as num?)?.toInt() ?? maxTimeoutMs)
        .clamp(1000, maxTimeoutMs);
    final deadline = DateTime.now().add(Duration(milliseconds: timeoutMs));

    var unsupportedPtcode = false;
    var localError = false;
    var notStarted = !controller.deviceReady;
    var timedOut = false;
    var replied = false;

    Timer? timeoutTimer;
    if (!notStarted) {
      timeoutTimer = Timer(Duration(milliseconds: timeoutMs), () {
        if (replied) return;
        timedOut = true;
        replied = true;
        if (_channel != connection) return;
        _send('order.create.ack', {
          'req_id': reqId,
          'order_no': orderNo,
          'ok': false,
          'error_code': 'TIMEOUT',
          'local_error': true,
          'error_message': '单账号建单超过 ${(timeoutMs / 1000).ceil()} 秒超时',
        });
      });
    }

    final result = notStarted
        ? null
        : await controller.dispatchOrMatchPool(
            deadline: deadline,
            isTimedOut: () => timedOut,
            onNotStarted: () => notStarted = true,
            onUnsupportedPtcode: () => unsupportedPtcode = true,
            onLocalError: () => localError = true,
            accountKey: data['account_key']?.toString(),
            amount: amount,
            channel: ptcode,
            orderNo: orderNo,
            extractSchema: extractSchema,
          );
    timeoutTimer?.cancel();

    if (replied || timedOut || _channel != connection) return;
    replied = true;
    if (result == null) {
      _send('order.create.ack', {
        'req_id': reqId,
        'order_no': orderNo,
        'ok': false,
        'local_error': localError,
        'error_code': unsupportedPtcode
            ? 'UNSUPPORTED_PTCODE'
            : notStarted
                ? 'NOT_STARTED'
                : 'CREATE_FAILED',
        'error_message': unsupportedPtcode
            ? '当前产品暂不支持该支付方式'
            : '码池无匹配订单或 WebView 建单失败',
      });
      return;
    }

    final ord = result.order;
    _send('order.create.ack', {
      'req_id': reqId,
      'order_key': ord.id,
      'order_no': orderNo,
      'ok': true,
      'from_pool': result.fromPool,
      'ptcode': ord.channel.name,
      'amount': ord.amount,
      'trade_no': ord.tradeNo,
      'pay_url': ord.payUrl,
      'schema_url': ord.schemaUrl,
      'account_key': ord.accountId,
      'account_nickname': ord.accountNickname,
      'account_uid': ord.accountUid,
      'expires_at': ord.expiresAt.millisecondsSinceEpoch,
    });
  }

  Future<bool> _handleNotifyOrder(LocalOrderRecord order) async {
    if (_channel == null || _token.isEmpty) return false;
    final sign = _signOrder(order.orderNo, order.tradeNo, _token);
    return _send('order.paid.notify', {
          'order_no': order.orderNo,
          'trade_no': order.tradeNo,
          'amount': order.amount,
          'ptcode': order.channel.name,
          'paid_at': DateTime.now().millisecondsSinceEpoch,
          'sign': sign,
        }) !=
        null;
  }

  void dispose() {
    _manualClosed = true;
    _closeSocket();
  }
}
