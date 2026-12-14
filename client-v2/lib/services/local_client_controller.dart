import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import '../models/client_models.dart';
import 'keep_alive_service.dart';
import 'local_prefs_store.dart';
import 'site_script_manager.dart';
import 'web_session.dart';

class UiNotice {
  const UiNotice(this.message, {this.tone = BadgeTone.info});

  final String message;
  final BadgeTone tone;
}

class DispatchResult {
  const DispatchResult({required this.order, required this.fromPool});

  final LocalOrderRecord order;
  final bool fromPool;
}

class SignInResult {
  const SignInResult({
    required this.productName,
    this.token = '',
    this.wsUrl = '',
    this.loginUrl = '',
    this.payUrl = '',
  });

  final String productName;
  final String token;
  final String wsUrl;
  final String loginUrl;
  final String payUrl;
}

class WebViewCreateResult {
  const WebViewCreateResult({
    required this.ok,
    this.skipped = false,
    this.tradeNo = '',
    this.payUrl = '',
    this.schemaUrl = '',
    this.reason = '',
    this.abnormalType,
  });

  Map<String, dynamic> toMap() => {
    'ok': ok,
    'tradeNo': tradeNo,
    'payUrl': payUrl,
    'schemaUrl': schemaUrl,
    'reason': reason,
    'abnormal': abnormalType?.name,
  };

  factory WebViewCreateResult.fromMap(Map<String, dynamic> v) =>
      WebViewCreateResult(
        skipped: v['skipped'] == true,
        ok: v['ok'] == true,
        tradeNo: v['tradeNo'] ?? '',
        payUrl: v['payUrl'] ?? '',
        schemaUrl: v['schemaUrl'] ?? '',
        reason: v['reason'] ?? '',
        abnormalType: AccountAbnormalType.values.asNameMap()[v['abnormal']],
      );

  final bool ok;
  final bool skipped;
  final String tradeNo;
  final String payUrl;
  final String schemaUrl;
  final String reason;
  final AccountAbnormalType? abnormalType;
}

/// 客户端本地状态控制器（轻量 JSON 本机配置 + 账号/订单 WS 双向同步 + 双状态账号模型 + 日/总限额 + 本地码池 + 自动恢复调度 + 审计日志）
class LocalClientController extends ChangeNotifier {
  LocalClientController({LocalPrefsStore? prefs})
    : _prefs = prefs ?? LocalPrefsStore(),
      _deviceName = _detectDeviceName(),
      _deviceModel = _detectDeviceModel(),
      _devices = List<DeviceProfile>.from(DeviceProfile.defaults);

  final LocalPrefsStore _prefs;
  final SiteScriptManager scriptManager = SiteScriptManager();
  final _uuid = const Uuid();
  final _noticeController = StreamController<UiNotice>.broadcast();

  final List<LocalAccount> _accounts = [];
  final List<LocalOrderRecord> _orders = [];
  final List<LocalLogEntry> _logs = [];
  final List<DeviceProfile> _devices;
  final _browsing = <String>{};
  Future<void> Function(String id)? onDeleteWebSession;
  bool isBrowsing(String accountId) => _browsing.contains(accountId);

  Future<void> browse(
    String accountId,
    Future<void> Function(String) page,
  ) async {
    if (!_browsing.add(accountId)) return;
    final id = webSessionId(accountId);
    try {
      onDeviceStateChanged?.call();
      notifyListeners();
      await WebSession.serial(id, () async {
        if (webSessionId(accountId) == id && _browsing.contains(accountId)) {
          await page(id);
        }
      });
    } finally {
      _browsing.remove(accountId);
      onDeviceStateChanged?.call();
      notifyListeners();
    }
  }

  final Set<String> _recoveringAccountIds = {};
  final Set<String> _testingAccountIds = {};

  String _deviceName;
  final String _deviceModel;
  String _deviceId = '';
  SchedulerConfig _config = const SchedulerConfig();
  bool _deviceReady = false;
  bool _online = false;
  int _pingMs = 0;
  int _availableBalance = 0;
  bool _loggedIn = false;
  bool _signingIn = false;
  bool _autostartEnabled = false;
  String _serverEndpoint = '';
  String _loginUsername = '';
  String _productName = '';
  String _lastStatsDate = '';
  int _pollTickCounter = 0;
  final Set<String> _pollingOrderIds = {};
  Timer? _tickTimer;

  /// 供 WS / 网关层注入的异步登录回调（按 users.product_name 自动匹配产品）
  Future<SignInResult> Function({
    required String endpoint,
    required String username,
    required String password,
    required String deviceName,
  })?
  onSignIn;

  /// 本地启动恢复已保存会话时的回调（供 WS 自动重连）
  void Function({required String wsUrl, required String token})?
  onSessionRestored;

  /// 账号/订单/设备状态变更实时同步到服务端 SQLite 的 WS 回调
  void Function(LocalAccount account)? onAccountUpsert;
  void Function(String accountKey)? onAccountDelete;
  void Function(LocalOrderRecord order)? onOrderUpsert;
  VoidCallback? onDeviceStateChanged;

  /// 真实 WebView 建单回调（由 WebViewOrderExecutor 注入）
  Future<WebViewCreateResult> Function({
    required LocalAccount account,
    required int amount,
    required PayChannel ptcode,
    required bool extractSchema,
  })?
  onCreateOrderInWebView;

  /// 供后续 WS / 网关层注入的异步查单回调，返回 true 表示已支付
  Future<bool> Function(LocalOrderRecord order)? onQueryOrder;

  /// 供后续 WS / 网关层注入的支付成功通知回调，返回 true 表示服务端确认收到
  Future<bool> Function(LocalOrderRecord order)? onNotifyOrder;

  /// 供后续 WS 层注入的退出登录回调（断开连接并清除令牌）
  Future<void> Function()? onLogout;
  Future<String> Function(String oldPassword, String newPassword)?
  onChangePassword;

  /// 到期自动建单测试恢复回调（由后台 WebView 执行最小金额建单并回写 recordOrderAttempt）
  Future<void> Function(LocalAccount account)? onAutoRecoverAccount;

  /// 应用从后台切回前台时的钩子（供 WS 自动检测重连）
  VoidCallback? onAppResumed;

  static String _detectDeviceName() {
    if (kIsWeb) return 'Web 浏览器';
    try {
      final host = Platform.localHostname.trim();
      if (host.isNotEmpty) {
        return host.endsWith('.local')
            ? host.substring(0, host.length - 6)
            : host;
      }
    } catch (_) {}
    if (Platform.isMacOS) return 'Mac 设备';
    if (Platform.isWindows) return 'Windows 设备';
    if (Platform.isAndroid) return 'Android 设备';
    if (Platform.isIOS) return 'iOS 设备';
    return '本机设备';
  }

  static String _detectDeviceModel() {
    if (kIsWeb) return 'Web Browser';
    try {
      if (Platform.isMacOS) {
        final res = Process.runSync('sysctl', ['-n', 'hw.model']);
        final model = res.stdout.toString().trim();
        if (model.isNotEmpty) return 'Apple $model';
        return 'Apple Mac';
      }
      if (Platform.isWindows) return 'Windows PC';
      if (Platform.isAndroid) return 'Android';
      if (Platform.isIOS) return 'Apple iPhone / iPad';
      if (Platform.isLinux) return 'Linux Desktop';
    } catch (_) {}
    return Platform.operatingSystem;
  }

  static String _formatDateYmd(DateTime dt) =>
      '${dt.year.toString().padLeft(4, '0')}-'
      '${dt.month.toString().padLeft(2, '0')}-'
      '${dt.day.toString().padLeft(2, '0')}';

  String get _activeProductKey =>
      _productName.trim().isNotEmpty ? _productName.trim() : 'douyin';

  Stream<UiNotice> get notices => _noticeController.stream;
  List<LocalAccount> get accounts =>
      List.unmodifiable(_accounts.where((a) => a.product == _activeProductKey));
  List<LocalOrderRecord> get orders =>
      List.unmodifiable(_orders.where((o) => o.product == _activeProductKey));
  List<LocalLogEntry> get logs => List.unmodifiable(_logs);
  List<DeviceProfile> get devices => List.unmodifiable(_devices);
  bool isAccountTesting(String accountId) =>
      _testingAccountIds.contains(accountId);
  SchedulerConfig get config => _config;
  String get deviceName => _deviceName;
  String get deviceModel => _deviceModel;
  String get deviceId => _deviceId;
  bool get deviceReady => _deviceReady;
  bool get online => _online;
  int get pingMs => _pingMs;
  int get availableBalance => _availableBalance;
  bool get loggedIn => _loggedIn;
  bool get signingIn => _signingIn;
  bool get autostartEnabled => _autostartEnabled;
  String get serverEndpoint => _serverEndpoint;
  String get loginUsername => _loginUsername;
  String get productName => _productName;

  int get poolAvailableCount {
    final now = DateTime.now();
    return orders.where((o) => o.isPoolAvailable(now)).length;
  }

  /// 等待通知服务端（或通知失败待重试）的已支付订单
  List<LocalOrderRecord> get pendingNotifyOrders => orders
      .where(
        (o) =>
            o.status == OrderRecordStatus.paid &&
            o.notifyStatus != NotifyServerStatus.success,
      )
      .toList(growable: false);

  /// 已到达自动恢复时间、等待自动建单测试的异常账号
  List<LocalAccount> get dueAutoRecoverAccounts {
    final now = DateTime.now();
    return accounts
        .where((a) => a.isDueForAutoRecover(now))
        .toList(growable: false);
  }

  DeviceCapacitySummary get capacity {
    final now = DateTime.now();
    final scoped = accounts;
    var readyCount = 0;
    var freeSlots = 0;
    for (final a in scoped) {
      if (isBrowsing(a.id)) continue;
      if (a.isReadyForService) readyCount++;
      if (a.isSlotFree(
        now,
        minCooldownSeconds: _config.minCooldownSeconds,
        maxUnpaidPerAccount: _config.maxUnpaidPerAccount,
      )) {
        freeSlots++;
      }
    }
    return DeviceCapacitySummary(
      accountCount: scoped.length,
      readyAccountCount: readyCount,
      freeSlots: freeSlots,
    );
  }

  int get totalTodayAmount =>
      accounts.fold(0, (sum, item) => sum + item.todayAmount);
  int get totalYesterdayAmount =>
      accounts.fold(0, (sum, item) => sum + item.yesterdayAmount);

  void emitNotice(String message, {BadgeTone tone = BadgeTone.info}) {
    final text = message.trim();
    if (text.isEmpty || _noticeController.isClosed) return;
    _noticeController.add(UiNotice(text, tone: tone));
  }

  /// 初始化本机配置（client_prefs.json）并恢复会话；账号与订单由 WS server.welcome 下发同步
  Future<void> init() async {
    try {
      await _prefs.open();
      for (final id in _prefs.pendingDeletions) {
        unawaited(_clearWebSession(id));
      }
      _config = _prefs.loadConfig();

      final savedScripts = _prefs.loadScriptsJson();
      if (savedScripts != null && savedScripts.isNotEmpty) {
        scriptManager.loadFromJsonString(savedScripts);
      }

      final savedSession = _prefs.loadSession();
      var restoredWsUrl = '';
      var restoredToken = '';
      if (savedSession != null) {
        final user = (savedSession['username'] as String? ?? '').trim();
        final endpoint = (savedSession['endpoint'] as String? ?? '').trim();
        final prod =
            ((savedSession['productName'] ?? savedSession['gatewayName'])
                        as String? ??
                    '')
                .trim();
        final devName = (savedSession['deviceName'] as String? ?? '').trim();
        restoredWsUrl = (savedSession['wsUrl'] as String? ?? '').trim();
        restoredToken = (savedSession['token'] as String? ?? '').trim();
        scriptManager.activeProduct = prod;
        final hasValidSession =
            user.isNotEmpty &&
            (onSignIn == null ||
                (restoredToken.isNotEmpty &&
                    restoredWsUrl.isNotEmpty &&
                    scriptManager.activeSource.isNotEmpty));
        _loginUsername = user;
        _serverEndpoint = endpoint;
        _productName = prod;

        if (devName.isNotEmpty) _deviceName = devName;
        if (hasValidSession) {
          _loggedIn = true;
        }
      }

      final loadedDevices = _prefs.loadDevices();
      if (loadedDevices.isNotEmpty) {
        _devices
          ..clear()
          ..addAll(loadedDevices);
      }

      _lastStatsDate = _prefs.loadLastStatsDate() ?? '';
      final savedDeviceId = _prefs.loadDeviceId();
      if (savedDeviceId != null && savedDeviceId.isNotEmpty) {
        _deviceId = savedDeviceId;
      } else {
        _deviceId = _uuid
            .v4()
            .replaceAll('-', '')
            .substring(0, 16)
            .toUpperCase();
        await _prefs.saveDeviceId(_deviceId);
      }

      _reconcileState(syncToServer: false);
      _autostartEnabled = await KeepAliveService.instance.isAutostartEnabled();
      if (_loggedIn && restoredWsUrl.isNotEmpty && restoredToken.isNotEmpty) {
        onSessionRestored?.call(wsUrl: restoredWsUrl, token: restoredToken);
      }
      addLog(
        category: LogCategory.system,
        action: 'system.init',
        message: '客户端已启动（设备 $_deviceName · 设备ID $_deviceId）',
        notify: false,
      );
    } catch (e) {
      debugPrint('Prefs init error: $e');
    }

    _startTicker();
    notifyListeners();
  }

  /// 收到服务端 server.welcome 后，以服务端 SQLite 为单一真相全量回填账号与订单
  String get _sessionScope => _webKey('sessions', '');

  void confirmAccount(String key) {
    if (!_accounts.any((a) => a.id == key)) return;
    final ids = _prefs.confirmedSessions(_sessionScope);
    if (ids.add(webSessionId(key))) {
      unawaited(_prefs.saveConfirmedSessions(_sessionScope, ids));
    }
  }

  void hydrateFromServer({
    required List<LocalAccount> accounts,
    required List<LocalOrderRecord> orders,
    int? accountsTotal,
  }) {
    final ids = accounts.map((a) => webSessionId(a.id)).toSet();
    if (accountsTotal == ids.length && ids.length == accounts.length) {
      for (final id
          in _prefs.confirmedSessions(_sessionScope).difference(ids)) {
        _browsing.removeWhere((key) => webSessionId(key) == id);
        WebSession.closeBrowser(id);
        unawaited(_clearWebSession(id));
      }
      unawaited(_prefs.saveConfirmedSessions(_sessionScope, ids));
    }
    _accounts
      ..clear()
      ..addAll(accounts);
    _orders
      ..clear()
      ..addAll(orders);
    _reconcileState(syncToServer: true);
    addLog(
      category: LogCategory.ws,
      action: 'ws.hydrate',
      message: '已从服务端同步账号 ${_accounts.length} 个、订单 ${_orders.length} 笔',
      notify: false,
    );
    notifyListeners();
  }

  /// 收到服务端 account.sync 推送时实时更新本地内存账号（如远程修改权重/限额/接单状态）
  void applyRemoteAccount(LocalAccount remote) {
    final idx = _accounts.indexWhere((a) => a.id == remote.id);
    if (idx >= 0) {
      _accounts[idx] = remote;
    } else {
      _accounts.insert(0, remote);
    }
    notifyListeners();
  }

  void _reconcileState({required bool syncToServer}) {
    final now = DateTime.now();
    final dirtyOrders = <LocalOrderRecord>[];
    final dirtyAccounts = <LocalAccount>[];

    for (var i = 0; i < _orders.length; i++) {
      final o = _orders[i];
      if (o.status == OrderRecordStatus.pending && o.isExpired(now)) {
        final expired = o.copyWith(status: OrderRecordStatus.expired);
        _orders[i] = expired;
        dirtyOrders.add(expired);
      }
    }

    final unpaidByAccount = <String, int>{};
    for (final o in _orders) {
      if (o.status == OrderRecordStatus.pending) {
        unpaidByAccount[o.accountId] = (unpaidByAccount[o.accountId] ?? 0) + 1;
      }
    }

    for (var i = 0; i < _accounts.length; i++) {
      final acc = _accounts[i];
      final realUnpaid = unpaidByAccount[acc.id] ?? 0;
      if (acc.activeUnpaidCount != realUnpaid) {
        final next = acc.copyWith(activeUnpaidCount: realUnpaid);
        _accounts[i] = next;
        dirtyAccounts.add(next);
      }
    }

    final rolledAccounts = _rolloverDailyStatsIfNeeded(now);
    for (final a in rolledAccounts) {
      if (!dirtyAccounts.any((d) => d.id == a.id)) {
        dirtyAccounts.add(a);
      }
    }

    if (_lastStatsDate.isNotEmpty) {
      unawaited(_prefs.saveLastStatsDate(_lastStatsDate));
    }
    if (syncToServer) {
      for (final a in dirtyAccounts) {
        onAccountUpsert?.call(a);
      }
      for (final o in dirtyOrders) {
        onOrderUpsert?.call(o);
      }
    }
  }

  List<LocalAccount> _rolloverDailyStatsIfNeeded(DateTime now) {
    final todayStr = _formatDateYmd(now);
    if (_lastStatsDate.isEmpty) {
      _lastStatsDate = todayStr;
      return const [];
    }
    if (_lastStatsDate == todayStr) return const [];

    final yesterdayStr = _formatDateYmd(now.subtract(const Duration(days: 1)));
    final isConsecutiveDay = _lastStatsDate == yesterdayStr;
    _lastStatsDate = todayStr;

    final updated = <LocalAccount>[];
    for (var i = 0; i < _accounts.length; i++) {
      final a = _accounts[i];
      final next = a.copyWith(
        yesterdayAmount: isConsecutiveDay ? a.todayAmount : 0,
        yesterdayOrderCount: isConsecutiveDay ? a.todayOrderCount : 0,
        yesterdayPaidCount: isConsecutiveDay ? a.todayPaidCount : 0,
        todayAmount: 0,
        todayOrderCount: 0,
        todayPaidCount: 0,
      );
      _accounts[i] = next;
      updated.add(next);
    }
    return updated;
  }

  void _startTicker() {
    _tickTimer?.cancel();
    _tickTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      final now = DateTime.now();
      var changed = false;
      final dirtyAccounts = <LocalAccount>[];
      final dirtyOrders = <LocalOrderRecord>[];
      String? newStatsDate;

      final todayStr = _formatDateYmd(now);
      if (_lastStatsDate.isNotEmpty && _lastStatsDate != todayStr) {
        dirtyAccounts.addAll(_rolloverDailyStatsIfNeeded(now));
        newStatsDate = _lastStatsDate;
        changed = true;
      }

      for (final acc in _accounts) {
        if (acc.accountStatus == AccountHealthStatus.abnormal &&
            acc.abnormalType.autoRecoverable) {
          if (acc.isDueForAutoRecover(now)) {
            _triggerAutoRecoverIfNeeded(acc);
          } else {
            changed = true;
          }
        } else if (acc.acceptStatus == AcceptStatus.receiving &&
            acc.intervalWaitSeconds(now, _config.minCooldownSeconds) > 0) {
          changed = true;
        }
      }

      for (var i = 0; i < _orders.length; i++) {
        final o = _orders[i];
        if (o.status == OrderRecordStatus.pending) {
          if (o.isExpired(now)) {
            final expired = o.copyWith(status: OrderRecordStatus.expired);
            _orders[i] = expired;
            dirtyOrders.add(expired);

            final aIdx = _accounts.indexWhere((a) => a.id == o.accountId);
            if (aIdx >= 0) {
              final acc = _accounts[aIdx];
              final nextAcc = acc.copyWith(
                activeUnpaidCount: (acc.activeUnpaidCount - 1).clamp(0, 999),
              );
              _accounts[aIdx] = nextAcc;
              dirtyAccounts.add(nextAcc);
            }
            changed = true;
          } else {
            changed = true;
          }
        }
      }

      // 3. 本地建单成功每 20 秒自动查一次未过期 pending 订单直到支付或过期
      _pollTickCounter++;
      if (_pollTickCounter >= 20) {
        _pollTickCounter = 0;
        _pollPendingOrders(now);
      }

      if (newStatsDate != null) {
        unawaited(_prefs.saveLastStatsDate(newStatsDate));
      }
      for (final a in dirtyAccounts) {
        onAccountUpsert?.call(a);
      }
      for (final o in dirtyOrders) {
        onOrderUpsert?.call(o);
      }
      if (changed) notifyListeners();
    });
  }

  void _pollPendingOrders(DateTime now) {
    final handler = onQueryOrder;
    if (handler == null) return;
    for (final o in List<LocalOrderRecord>.from(_orders)) {
      if (o.status != OrderRecordStatus.pending || o.isExpired(now)) continue;
      if (isBrowsing(o.accountId) || _pollingOrderIds.contains(o.id)) continue;
      _pollingOrderIds.add(o.id);
      unawaited(
        handler(o)
            .then((paid) {
              if (paid) markOrderPaid(o.id);
            })
            .catchError((_) {})
            .whenComplete(() {
              _pollingOrderIds.remove(o.id);
            }),
      );
    }
  }

  void _triggerAutoRecoverIfNeeded(LocalAccount acc) {
    final handler = onAutoRecoverAccount;
    if (handler == null ||
        isBrowsing(acc.id) ||
        _recoveringAccountIds.contains(acc.id)) {
      return;
    }
    _recoveringAccountIds.add(acc.id);
    unawaited(
      handler(acc).whenComplete(() {
        _recoveringAccountIds.remove(acc.id);
      }),
    );
  }

  // ---- 审计日志（WS 消息与操作记录） ----

  void addLog({
    required LogCategory category,
    LogLevel level = LogLevel.info,
    required String action,
    required String message,
    String payload = '',
    bool notify = true,
  }) {
    final entry = LocalLogEntry(
      id: _uuid.v4().substring(0, 12),
      category: category,
      level: level,
      action: action,
      message: message,
      payload: payload,
      createdAt: DateTime.now(),
    );
    _logs.insert(0, entry);
    if (_logs.length > 500) {
      _logs.removeLast();
    }
    if (notify) notifyListeners();
  }

  /// 记录 WS 收发消息（供后续 WS 协议接入直接调用）
  void logWsMessage({
    required String direction,
    required String type,
    required String message,
    String payload = '',
    LogLevel level = LogLevel.info,
  }) {
    addLog(
      category: LogCategory.ws,
      level: level,
      action: 'ws.${direction.toLowerCase()}.$type',
      message: message,
      payload: payload,
    );
  }

  void clearLogs() {
    _logs.clear();
    emitNotice('已清空日志记录', tone: BadgeTone.neutral);
    notifyListeners();
  }

  Future<void> cacheActiveScript() =>
      _prefs.saveScriptsJson(scriptManager.serialize());

  // ---- WS 协议同步接口 ----

  void setConnectionState({required bool online, int pingMs = 0}) {
    if (_online == online && _pingMs == pingMs) return;
    _online = online;
    _pingMs = online ? pingMs : 0;
    notifyListeners();
  }

  void setAvailableBalance(int balance) {
    if (_availableBalance == balance) return;
    _availableBalance = balance;
    notifyListeners();
  }

  void setSessionInfo({required String username, required String productName}) {
    _loginUsername = username.trim();
    _productName = productName.trim();
    notifyListeners();
  }

  /// 登录客户端（按服务端 users.product_name 自动匹配产品并激活全局脚本）
  Future<bool> signIn({
    required String endpoint,
    required String username,
    required String password,
    required String deviceName,
  }) async {
    final ep = endpoint.trim();
    final user = username.trim();
    final dev = deviceName.trim().isNotEmpty ? deviceName.trim() : _deviceName;
    if (ep.isEmpty || user.isEmpty || password.isEmpty) {
      emitNotice('请填写完整的登录信息', tone: BadgeTone.warn);
      return false;
    }

    _signingIn = true;
    notifyListeners();
    try {
      var activeProduct = 'douyin';
      var token = '';
      var wsUrl = '';
      var loginUrl = '';
      var payUrl = '';

      final handler = onSignIn;
      if (handler != null) {
        final res = await handler(
          endpoint: ep,
          username: user,
          password: password,
          deviceName: dev,
        );
        if (res.productName.isNotEmpty) activeProduct = res.productName;
        token = res.token;
        wsUrl = res.wsUrl;
        loginUrl = res.loginUrl;
        payUrl = res.payUrl;
      }

      _loggedIn = true;
      _serverEndpoint = ep;
      _loginUsername = user;
      _productName = activeProduct;
      _deviceName = dev;
      scriptManager.activeProduct = activeProduct;

      // 按服务端产品元信息自动更新登录页与充值页地址
      if (loginUrl.isNotEmpty || payUrl.isNotEmpty) {
        _config = _config.copyWith(
          defaultLoginUrl: loginUrl.isNotEmpty ? loginUrl : null,
          defaultPayUrl: payUrl.isNotEmpty ? payUrl : null,
        );
        unawaited(_prefs.saveConfig(_config));
      }

      unawaited(
        _prefs.saveSession({
          'endpoint': ep,
          'username': user,
          'productName': activeProduct,
          'deviceName': dev,
          'token': token,
          'wsUrl': wsUrl,
        }),
      );
      addLog(
        category: LogCategory.system,
        action: 'system.login',
        message: '登录成功：$user（关联产品：$activeProduct）',
        notify: false,
      );
      emitNotice('登录成功', tone: BadgeTone.success);
      return true;
    } catch (e) {
      addLog(
        category: LogCategory.system,
        level: LogLevel.error,
        action: 'system.login_failed',
        message: '登录失败：$e',
        notify: false,
      );
      emitNotice('登录失败：$e', tone: BadgeTone.danger);
      return false;
    } finally {
      _signingIn = false;
      notifyListeners();
    }
  }

  Future<void> changePassword(String oldPassword, String newPassword) async {
    final change = onChangePassword;
    final session = _prefs.loadSession();
    if (!_loggedIn || session == null || change == null) {
      throw StateError('请重新登录');
    }
    final token = await change(oldPassword, newPassword);
    final current = _prefs.loadSession();
    if (!_loggedIn || current == null || current['token'] != session['token']) {
      throw StateError('登录会话已变化，请重新登录');
    }
    current['token'] = token;
    unawaited(_prefs.saveSession(current));
    onSessionRestored?.call(wsUrl: current['wsUrl'] as String, token: token);
    emitNotice('密码修改成功', tone: BadgeTone.success);
  }

  void applyRemoteDevice({String? name, bool? ready}) {
    if (name != null && name.isNotEmpty && name != _deviceName) {
      _deviceName = name;
      final session = _prefs.loadSession();
      if (session != null) {
        session['deviceName'] = name;
        unawaited(_prefs.saveSession(session));
      }
      notifyListeners();
    }
    if (ready != null && ready != _deviceReady) {
      setDeviceReady(ready);
      if (ready == _deviceReady) return;
    }
    onDeviceStateChanged?.call();
  }

  void applyRemoteOrder(LocalOrderRecord order) {
    if (order.id.isEmpty) return;
    final index = _orders.indexWhere((o) => o.id == order.id);
    if (index < 0) {
      _orders.insert(0, order);
    } else {
      _orders[index] = order;
    }
    _reconcileState(syncToServer: true);
    onDeviceStateChanged?.call();
    notifyListeners();
  }

  void removeRemoteOrder(String id) {
    _orders.removeWhere((o) => o.id == id);
    _reconcileState(syncToServer: true);
    onDeviceStateChanged?.call();
    notifyListeners();
  }

  Future<void> logout() async {
    _loggedIn = false;
    _deviceReady = false;
    _online = false;
    _pingMs = 0;
    _availableBalance = 0;
    _loginUsername = '';
    _productName = '';
    for (final key in _browsing) {
      WebSession.closeBrowser(webSessionId(key));
    }
    _accounts.clear();
    _orders.clear();
    unawaited(KeepAliveService.instance.setForegroundService(false));
    unawaited(_prefs.clearSession());
    final handler = onLogout;
    if (handler != null) {
      await handler();
    }
    addLog(
      category: LogCategory.system,
      action: 'system.logout',
      message: '已退出登录并停止接单',
      notify: false,
    );
    emitNotice('已退出登录', tone: BadgeTone.neutral);
    notifyListeners();
  }

  // ---- 模拟设备管理 ----

  void addDevice({
    required String name,
    required String userAgent,
    required int screenWidth,
    required int screenHeight,
    double dpr = 2.0,
  }) {
    final device = DeviceProfile(
      id: 'custom_${_uuid.v4().substring(0, 8)}',
      name: name.trim(),
      userAgent: userAgent.trim(),
      screenWidth: screenWidth,
      screenHeight: screenHeight,
      dpr: dpr,
      builtin: false,
    );
    _devices.add(device);
    unawaited(_prefs.saveDevices(_devices));
    emitNotice('已添加模拟设备：${device.name}', tone: BadgeTone.success);
    notifyListeners();
  }

  void updateDevice(DeviceProfile updated) {
    final idx = _devices.indexWhere((p) => p.id == updated.id);
    if (idx < 0) return;
    _devices[idx] = updated;
    unawaited(_prefs.saveDevices(_devices));
    emitNotice('已更新模拟设备：${updated.name}', tone: BadgeTone.success);
    notifyListeners();
  }

  void removeDevice(String id) {
    final idx = _devices.indexWhere((p) => p.id == id);
    if (idx < 0) return;
    if (_devices[idx].builtin) {
      emitNotice('内置设备不可删除', tone: BadgeTone.warn);
      return;
    }
    final name = _devices[idx].name;
    _devices.removeAt(idx);
    unawaited(_prefs.saveDevices(_devices));
    emitNotice('已删除模拟设备：$name', tone: BadgeTone.neutral);
    notifyListeners();
  }

  void handleAppResumed() {
    onAppResumed?.call();
  }

  Future<void> setAutostart(bool enabled) async {
    await KeepAliveService.instance.setAutostartEnabled(enabled);
    _autostartEnabled = await KeepAliveService.instance.isAutostartEnabled();
    emitNotice(_autostartEnabled ? '已开启开机自启' : '已关闭开机自启', tone: BadgeTone.info);
    notifyListeners();
  }

  // ---- 接单服务 & 账号管理 ----

  void setDeviceReady(bool ready) {
    if (ready && capacity.readyAccountCount == 0) {
      emitNotice('当前没有可接单账号，请先开启账号接单并确保状态正常', tone: BadgeTone.warn);
      return;
    }
    _deviceReady = ready;
    unawaited(KeepAliveService.instance.setForegroundService(ready));
    onDeviceStateChanged?.call();
    addLog(
      category: LogCategory.system,
      action: 'system.service',
      message: ready ? '开启全局接单服务' : '暂停全局接单服务',
      notify: false,
    );
    emitNotice(
      ready ? '已开启接单' : '已暂停接单',
      tone: ready ? BadgeTone.success : BadgeTone.neutral,
    );
    notifyListeners();
  }

  String _webKey(String kind, String key) => _uuid.v5(
    '71531067-6b29-4e46-9bf2-6e07ad38766c',
    jsonEncode([
      _serverEndpoint,
      _loginUsername,
      _activeProductKey,
      _deviceId,
      kind,
      key,
    ]),
  );

  String webSessionId(String accountId) => _webKey('account', accountId);

  Future<String> draftAccountId(String profileId) async {
    final key = _webKey('draft', profileId);
    final saved = _prefs.draftAccount(key);
    if (saved != null && !_accounts.any((a) => a.id == saved)) return saved;
    final id = _uuid.v4();
    await _prefs.setDraftAccount(key, id);
    return id;
  }

  bool saveLoggedInAccount({
    String? accountId,
    String? newAccountId,
    DeviceProfile? device,
    required String externalId,
    required String nickname,
    required int balance,
    String? avatarUrl,
    String? userAgent,
  }) {
    if (accountId != null) {
      final idx = _accounts.indexWhere((a) => a.id == accountId);
      if (idx >= 0) {
        updateAccountProfile(
          accountId: accountId,
          externalId: externalId,
          nickname: nickname,
          balance: balance,
          avatarUrl: avatarUrl,
          userAgent: userAgent,
        );
        return true;
      }
    }

    final d = device ?? _devices.first;
    final duplicate = _accounts.any(
      (a) =>
          a.product == _activeProductKey &&
          a.externalId.isNotEmpty &&
          a.externalId == externalId &&
          a.deviceId == d.id,
    );
    if (duplicate) {
      emitNotice('${d.name} 已存在相同账号（$externalId）', tone: BadgeTone.danger);
      return false;
    }

    final id = (newAccountId != null && newAccountId.trim().isNotEmpty)
        ? newAccountId.trim()
        : _uuid.v4();
    final account = LocalAccount(
      id: id,
      externalId: externalId,
      nickname: nickname.trim().isEmpty ? externalId : nickname.trim(),
      product: _activeProductKey,
      weight: 100,
      deviceId: d.id,
      deviceName: d.name,
      screenWidth: d.screenWidth,
      screenHeight: d.screenHeight,
      dpr: d.dpr,
      avatarUrl: avatarUrl ?? '',
      userAgent: (userAgent != null && userAgent.trim().isNotEmpty)
          ? userAgent.trim()
          : d.userAgent,
      balance: balance,
      dailyLimit: _config.defaultDailyLimit,
      totalLimit: _config.defaultTotalLimit,
      acceptStatus: AcceptStatus.paused,
      accountStatus: AccountHealthStatus.normal,
      createdAt: DateTime.now(),
    );
    _accounts.insert(0, account);
    final draftKey = _webKey('draft', d.id);
    if (_prefs.draftAccount(draftKey) == id) {
      unawaited(_prefs.setDraftAccount(draftKey, _uuid.v4()));
    }
    onAccountUpsert?.call(account);
    addLog(
      category: LogCategory.account,
      action: 'account.add',
      message: '添加账号 ${account.nickname} (${account.externalId}) · ${d.name}',
      notify: false,
    );
    emitNotice('已添加账号：${account.nickname}（${d.name}）', tone: BadgeTone.success);
    notifyListeners();
    return true;
  }

  void updateAccountProfile({
    required String accountId,
    required String externalId,
    required String nickname,
    required int balance,
    String? avatarUrl,
    String? userAgent,
  }) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return;

    final current = _accounts[idx];
    final duplicate = _accounts.any(
      (a) =>
          a.id != accountId &&
          a.externalId.isNotEmpty &&
          a.externalId == externalId &&
          a.deviceId == current.deviceId,
    );
    if (duplicate) {
      emitNotice(
        '${current.deviceName} 已存在相同账号（$externalId）',
        tone: BadgeTone.danger,
      );
      return;
    }

    final recoveredAuth =
        current.accountStatus == AccountHealthStatus.abnormal &&
        current.abnormalType == AccountAbnormalType.authExpired;
    final updated = current.copyWith(
      externalId: externalId,
      nickname: nickname.trim().isEmpty ? externalId : nickname.trim(),
      avatarUrl: avatarUrl ?? current.avatarUrl,
      balance: balance,
      userAgent: (userAgent != null && userAgent.trim().isNotEmpty)
          ? userAgent.trim()
          : current.userAgent,
      accountStatus: recoveredAuth
          ? AccountHealthStatus.normal
          : current.accountStatus,
      abnormalType: recoveredAuth
          ? AccountAbnormalType.none
          : current.abnormalType,
      abnormalReason: recoveredAuth ? '' : current.abnormalReason,
      clearRecoverAt: recoveredAuth,
    );
    _accounts[idx] = updated;
    onAccountUpsert?.call(updated);
    emitNotice('已识别账号：$nickname', tone: BadgeTone.success);
    notifyListeners();
  }

  void updateAccountSettings({
    required String accountId,
    required String rechargeTarget,
    required int dailyLimit,
    required int totalLimit,
    int? weight,
  }) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return;
    final updated = _accounts[idx].copyWith(
      rechargeTarget: rechargeTarget.trim(),
      dailyLimit: dailyLimit < 0 ? 0 : dailyLimit,
      totalLimit: totalLimit < 0 ? 0 : totalLimit,
      weight: weight?.clamp(1, 9999),
    );
    _accounts[idx] = updated;
    onAccountUpsert?.call(updated);
    emitNotice('账号配置已保存', tone: BadgeTone.success);
    notifyListeners();
  }

  /// 人工点击「测试恢复」：直接后台自动建单（成功入码池并恢复账号与接单状态）
  Future<bool> testRecoverAccount(String accountId) async {
    if (isBrowsing(accountId) || _testingAccountIds.contains(accountId)) {
      return false;
    }
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return false;
    final acc = _accounts[idx];

    final creator = onCreateOrderInWebView;
    if (creator == null) {
      emitNotice('未挂载 WebView 建单执行器', tone: BadgeTone.danger);
      return false;
    }

    _testingAccountIds.add(accountId);
    emitNotice('正在对 ${acc.nickname} 自动测试建单…', tone: BadgeTone.info);
    notifyListeners();
    try {
      final res = await creator(
        account: acc,
        amount: 100,
        ptcode: PayChannel.wechat,
        extractSchema: false,
      );
      if (res.skipped) return false;
      final order = recordOrderAttempt(
        accountId: acc.id,
        amount: 100,
        channel: PayChannel.wechat,
        isTest: true,
        success: res.ok,
        enableAcceptOnSuccess: true,
        tradeNo: res.tradeNo,
        payUrl: res.payUrl,
        schemaUrl: res.schemaUrl,
        errorMessage: res.reason,
        abnormalType: res.abnormalType,
      );
      return order != null;
    } finally {
      _testingAccountIds.remove(accountId);
      notifyListeners();
    }
  }

  void setAccountAcceptStatus(String accountId, AcceptStatus status) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return;
    final current = _accounts[idx];
    if (current.acceptStatus == status) return;
    final updated = current.copyWith(acceptStatus: status);
    _accounts[idx] = updated;
    onAccountUpsert?.call(updated);
    emitNotice(
      status == AcceptStatus.receiving ? '已开启账号接单' : '已暂停账号接单',
      tone: status == AcceptStatus.receiving
          ? BadgeTone.success
          : BadgeTone.neutral,
    );
    notifyListeners();
  }

  // ---- 本地码池 + 建单记录 ----

  LocalOrderRecord? recordOrderAttempt({
    required String accountId,
    required int amount,
    required PayChannel channel,
    required bool isTest,
    required bool success,
    bool enableAcceptOnSuccess = false,
    String tradeNo = '',
    String payUrl = '',
    String schemaUrl = '',
    String orderNo = '',
    String errorMessage = '',
    AccountAbnormalType? abnormalType,
    int? recoverDelaySeconds,
    DateTime? expiresAt,
  }) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return null;
    final acc = _accounts[idx];
    final now = DateTime.now();

    if (success) {
      final order = LocalOrderRecord(
        id: _uuid.v4(),
        accountId: acc.id,
        accountNickname: acc.nickname,
        accountUid: acc.externalId,
        product: acc.product,
        amount: amount,
        channel: channel,
        status: OrderRecordStatus.pending,
        isTest: isTest,
        tradeNo: tradeNo,
        payUrl: payUrl,
        schemaUrl: schemaUrl,
        orderNo: orderNo,
        expiresAt:
            expiresAt ??
            now.add(Duration(minutes: _config.orderExpiryMinutes.clamp(1, 60))),
        createdAt: now,
      );
      _orders.insert(0, order);
      if (_orders.length > 500) {
        _orders.removeLast();
      }

      final updatedAcc = acc.copyWith(
        acceptStatus: enableAcceptOnSuccess
            ? AcceptStatus.receiving
            : acc.acceptStatus,
        accountStatus: AccountHealthStatus.normal,
        abnormalType: AccountAbnormalType.none,
        abnormalReason: '',
        clearRecoverAt: true,
        lastOrderAt: now,
        activeUnpaidCount: acc.activeUnpaidCount + 1,
        todayOrderCount: acc.todayOrderCount + 1,
      );
      _accounts[idx] = updatedAcc;

      onAccountUpsert?.call(updatedAcc);
      onOrderUpsert?.call(order);
      addLog(
        category: LogCategory.order,
        action: isTest ? 'order.test_create' : 'order.create',
        message:
            '${acc.nickname} 建单成功 ¥${formatAmount(amount)} [${channel.name}] 交易号:${tradeNo.isEmpty ? order.id : tradeNo}',
        payload: schemaUrl.isNotEmpty
            ? 'payUrl=$payUrl\nschemaUrl=$schemaUrl'
            : payUrl,
        notify: false,
      );
      emitNotice(
        isTest
            ? '测试建单成功，已入本地码池并恢复账号状态'
            : '已通过 ${acc.nickname} 建单成功（¥${formatAmount(amount)}）',
        tone: BadgeTone.success,
      );
      notifyListeners();
      return order;
    }

    final type = abnormalType ?? AccountAbnormalType.risk;
    final delaySec =
        recoverDelaySeconds ??
        (_config.accountRecoverHours.clamp(1, 168) * 3600);
    final updatedAcc = acc.copyWith(
      accountStatus: AccountHealthStatus.abnormal,
      abnormalType: type,
      abnormalReason: errorMessage.isEmpty ? type.label : errorMessage,
      recoverAt: type.autoRecoverable
          ? now.add(Duration(seconds: delaySec))
          : null,
      clearRecoverAt: !type.autoRecoverable,
    );
    _accounts[idx] = updatedAcc;

    onAccountUpsert?.call(updatedAcc);
    addLog(
      category: LogCategory.account,
      level: LogLevel.error,
      action: 'account.abnormal.${type.name}',
      message:
          '${acc.nickname} 建单失败(${type.label})：${errorMessage.isEmpty ? type.label : errorMessage}',
      notify: false,
    );
    emitNotice(
      '${acc.nickname} 建单失败：${errorMessage.isEmpty ? type.label : errorMessage}',
      tone: BadgeTone.danger,
    );
    notifyListeners();
    return null;
  }

  /// 先从本地码池匹配（同金额、同渠道、未绑定、未过期，临近过期优先）
  LocalOrderRecord? claimFromPool({
    required int amount,
    String? accountKey,
    required PayChannel channel,
    required String orderNo,
  }) {
    final now = DateTime.now();
    int? bestIdx;
    DateTime? earliestExpiry;
    for (var i = 0; i < _orders.length; i++) {
      final o = _orders[i];
      if (isBrowsing(o.accountId)) continue;
      if (accountKey != null && o.accountId != accountKey) continue;
      if (o.product != _activeProductKey) continue;
      if (!o.isPoolAvailable(now)) continue;
      if (o.amount != amount || o.channel != channel) continue;
      if (earliestExpiry == null || o.expiresAt.isBefore(earliestExpiry)) {
        earliestExpiry = o.expiresAt;
        bestIdx = i;
      }
    }
    if (bestIdx == null) return null;

    final claimed = _orders[bestIdx].copyWith(orderNo: orderNo);
    _orders[bestIdx] = claimed;
    onOrderUpsert?.call(claimed);
    emitNotice(
      '命中本地码池订单 ${claimed.tradeNo.isNotEmpty ? claimed.tradeNo : claimed.id}（免重复建单）',
      tone: BadgeTone.success,
    );
    notifyListeners();
    return claimed;
  }

  /// 收到建单请求时的完整入口：先查码池匹配，未命中再走二级调度并在真实 WebView 中建单
  Future<DispatchResult?> dispatchOrMatchPool({
    required int amount,
    String? accountKey,
    required PayChannel channel,
    String? orderNo,
    bool extractSchema = false,
  }) async {
    final reqNo = (orderNo != null && orderNo.trim().isNotEmpty)
        ? orderNo.trim()
        : 'REQ_${DateTime.now().millisecondsSinceEpoch}';

    final matched = claimFromPool(
      accountKey: accountKey,
      amount: amount,
      channel: channel,
      orderNo: reqNo,
    );
    if (matched != null) {
      return DispatchResult(order: matched, fromPool: true);
    }

    final picked = pickAccountForDispatch(
      amount: amount,
      accountKey: accountKey,
    );
    if (picked == null) {
      emitNotice('码池无匹配订单，且当前无符合限额与条件的空闲账号', tone: BadgeTone.warn);
      return null;
    }

    final creator = onCreateOrderInWebView;
    if (creator == null) {
      emitNotice('未挂载 WebView 建单执行器', tone: BadgeTone.danger);
      return null;
    }

    final res = await creator(
      account: picked,
      amount: amount,
      ptcode: channel,
      extractSchema: extractSchema,
    );

    if (res.skipped) return null;
    final created = recordOrderAttempt(
      accountId: picked.id,
      amount: amount,
      channel: channel,
      isTest: false,
      success: res.ok,
      tradeNo: res.tradeNo,
      payUrl: res.payUrl,
      schemaUrl: res.schemaUrl,
      orderNo: reqNo,
      errorMessage: res.reason,
      abnormalType: res.abnormalType,
    );
    if (created == null) return null;
    return DispatchResult(order: created, fromPool: false);
  }

  /// 批量通过真实无头 WebView 建单入本地码池
  Future<int> batchCreatePoolOrders({
    required int amount,
    required PayChannel channel,
    required int quantity,
    bool extractSchema = false,
  }) async {
    final creator = onCreateOrderInWebView;
    if (creator == null) {
      emitNotice('未挂载 WebView 建单执行器', tone: BadgeTone.danger);
      return 0;
    }

    final count = quantity.clamp(1, 50);
    var created = 0;

    for (var i = 0; i < count; i++) {
      final picked = pickAccountForDispatch(amount: amount);
      if (picked == null) {
        if (created == 0) {
          emitNotice('当前没有空闲就绪账号可执行批量建单', tone: BadgeTone.warn);
        }
        break;
      }
      final res = await creator(
        account: picked,
        amount: amount,
        ptcode: channel,
        extractSchema: extractSchema,
      );
      if (res.skipped) break;
      final ord = recordOrderAttempt(
        accountId: picked.id,
        amount: amount,
        channel: channel,
        isTest: false,
        success: res.ok,
        tradeNo: res.tradeNo,
        payUrl: res.payUrl,
        schemaUrl: res.schemaUrl,
        errorMessage: res.reason,
        abnormalType: res.abnormalType,
      );
      if (ord != null) created++;
    }

    if (created > 0) {
      emitNotice('已批量创建 $created 笔真实订单放入码池', tone: BadgeTone.success);
    }
    return created;
  }

  /// 二级调度器核心：按产品隔离 → 权重降序优先 → 同权重 LRU（最久未下单优先）
  LocalAccount? pickAccountForDispatch({int? amount, String? accountKey}) {
    final now = DateTime.now();
    final candidates = _accounts
        .where(
          (a) =>
              !isBrowsing(a.id) &&
              (accountKey == null || a.id == accountKey) &&
              a.product == _activeProductKey &&
              a.isSlotFree(
                now,
                minCooldownSeconds: _config.minCooldownSeconds,
                maxUnpaidPerAccount: _config.maxUnpaidPerAccount,
                amount: amount,
              ),
        )
        .toList();
    if (candidates.isEmpty) return null;

    candidates.sort((a, b) {
      if (a.weight != b.weight) return b.weight.compareTo(a.weight);
      if (a.lastOrderAt == null && b.lastOrderAt == null) {
        return a.createdAt.compareTo(b.createdAt);
      }
      if (a.lastOrderAt == null) return -1;
      if (b.lastOrderAt == null) return 1;
      return a.lastOrderAt!.compareTo(b.lastOrderAt!);
    });
    return candidates.first;
  }

  void markOrderPaid(String orderId) {
    final oIdx = _orders.indexWhere((o) => o.id == orderId);
    if (oIdx < 0) return;
    final order = _orders[oIdx];
    if (order.status != OrderRecordStatus.pending) return;

    final updatedOrder = order.copyWith(
      status: OrderRecordStatus.paid,
      notifyStatus: NotifyServerStatus.pending,
    );
    _orders[oIdx] = updatedOrder;

    final dirtyAccounts = <LocalAccount>[];
    final aIdx = _accounts.indexWhere((a) => a.id == order.accountId);
    if (aIdx >= 0) {
      final acc = _accounts[aIdx];
      final updatedAcc = acc.copyWith(
        activeUnpaidCount: (acc.activeUnpaidCount - 1).clamp(0, 999),
        todayAmount: acc.todayAmount + order.amount,
        totalAmount: acc.totalAmount + order.amount,
        todayPaidCount: acc.todayPaidCount + 1,
      );
      _accounts[aIdx] = updatedAcc;
      dirtyAccounts.add(updatedAcc);
    }

    for (final a in dirtyAccounts) {
      onAccountUpsert?.call(a);
    }
    if (updatedOrder.orderNo.isEmpty) onOrderUpsert?.call(updatedOrder);
    addLog(
      category: LogCategory.order,
      action: 'order.paid',
      message:
          '订单已支付 ¥${formatAmount(order.amount)} · 交易号:${order.tradeNo.isEmpty ? order.id : order.tradeNo}',
      notify: false,
    );
    emitNotice('订单已支付，等待通知服务器', tone: BadgeTone.success);
    notifyListeners();
    final notifyHandler = onNotifyOrder;
    if (notifyHandler != null && updatedOrder.orderNo.isNotEmpty) {
      unawaited(notifyHandler(updatedOrder));
    }
  }

  void markOrderNotifyResult(String orderId, {required bool success}) {
    final oIdx = _orders.indexWhere((o) => o.id == orderId);
    if (oIdx < 0) return;
    final order = _orders[oIdx];
    if (order.status != OrderRecordStatus.paid) return;

    final nextCount = order.notifyCount + 1;
    final updated = order.copyWith(
      notifyStatus: success
          ? NotifyServerStatus.success
          : NotifyServerStatus.failed,
      notifyCount: nextCount,
    );
    _orders[oIdx] = updated;
    addLog(
      category: LogCategory.order,
      level: success ? LogLevel.info : LogLevel.warn,
      action: 'order.notify',
      message:
          '订单 ${order.orderNo.isNotEmpty ? order.orderNo : order.id} 通知服务器${success ? "成功" : "失败"}（第 $nextCount 次）',
      notify: false,
    );
    emitNotice(
      success ? '服务端通知成功（第 $nextCount 次）' : '服务端通知失败（第 $nextCount 次），可点击重试',
      tone: success ? BadgeTone.success : BadgeTone.danger,
    );
    notifyListeners();
  }

  Future<void> queryOrderStatus(String orderId) async {
    final oIdx = _orders.indexWhere((o) => o.id == orderId);
    if (oIdx < 0) return;
    final order = _orders[oIdx];
    if (order.status != OrderRecordStatus.pending) return;

    final handler = onQueryOrder;
    if (handler == null) {
      emitNotice('未挂载查单执行器，无法查询支付状态', tone: BadgeTone.warn);
      return;
    }
    emitNotice('正在查单…', tone: BadgeTone.info);
    final paid = await handler(order);
    if (paid) {
      markOrderPaid(orderId);
    } else {
      emitNotice('查单结果：订单尚未支付', tone: BadgeTone.info);
    }
  }

  Future<void> retryNotifyServer(String orderId) async {
    final oIdx = _orders.indexWhere((o) => o.id == orderId);
    if (oIdx < 0) return;
    final order = _orders[oIdx];
    if (order.status != OrderRecordStatus.paid) return;

    final handler = onNotifyOrder;
    if (handler == null || !await handler(order)) {
      markOrderNotifyResult(orderId, success: false);
    }
  }

  Future<void> _clearWebSession(String id) async {
    final delete = onDeleteWebSession;
    if (delete == null) return;
    final saved = _prefs.pendingDeletion(id, true);
    try {
      await WebSession.serial(id, () async {
        await saved;
        await delete(id);
      });
      await _prefs.pendingDeletion(id, false);
    } catch (e) {
      emitNotice('会话清理失败，下次启动重试：$e', tone: BadgeTone.warn);
    }
  }

  void removeAccount(String accountId, {bool remote = false}) {
    if (!_accounts.any((a) => a.id == accountId)) return;
    final request = onAccountDelete;
    if (!remote && request != null) {
      request(accountId);
      return;
    }
    final id = webSessionId(accountId);
    _browsing.remove(accountId);
    WebSession.closeBrowser(id);
    _accounts.removeWhere((a) => a.id == accountId);
    unawaited(_clearWebSession(id));
    final ids = _prefs.confirmedSessions(_sessionScope)..remove(id);
    unawaited(_prefs.saveConfirmedSessions(_sessionScope, ids));
    _orders.removeWhere((o) => o.accountId == accountId);
    if (_accounts.isEmpty && _deviceReady) {
      setDeviceReady(false);
    } else {
      onDeviceStateChanged?.call();
    }
    emitNotice('已移除账号', tone: BadgeTone.neutral);
    notifyListeners();
  }

  void updateConfig(SchedulerConfig next) {
    _config = next;
    unawaited(_prefs.saveConfig(next));
    addLog(
      category: LogCategory.system,
      action: 'system.config',
      message:
          '更新配置（冷却:${next.minCooldownSeconds}s · 未付上限:${next.maxUnpaidPerAccount} · 恢复:${next.accountRecoverHours}h）',
      notify: false,
    );
    emitNotice('配置已保存', tone: BadgeTone.success);
    notifyListeners();
  }

  Future<void> flush() => _prefs.flush();

  @override
  void dispose() {
    _tickTimer?.cancel();
    unawaited(_noticeController.close());
    super.dispose();
  }
}
