import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import '../models/client_models.dart';
import 'browser_fingerprint.dart';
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
  });

  final String productName;
  final String token;
  final String wsUrl;
}

class WebViewCreateResult {
  const WebViewCreateResult({
    required this.ok,
    this.skipped = false,
    this.unsupportedPtcode = false,
    this.tradeNo = '',
    this.payUrl = '',
    this.schemaUrl = '',
    this.reason = '',
    this.abnormalType,
    this.localError = false,
    this.notStarted = false,
  });

  Map<String, dynamic> toMap() => {
    'ok': ok,
    'tradeNo': tradeNo,
    'payUrl': payUrl,
    'schemaUrl': schemaUrl,
    'reason': reason,
    'abnormal': abnormalType?.name,
    'local': localError,
    'notStarted': notStarted,
    'unsupportedPtcode': unsupportedPtcode,
  };

  factory WebViewCreateResult.fromMap(Map<String, dynamic> v) =>
      WebViewCreateResult(
        skipped: v['skipped'] == true,
        unsupportedPtcode: v['unsupportedPtcode'] == true,
        ok: v['ok'] == true,
        tradeNo: v['tradeNo'] ?? '',
        payUrl: v['payUrl'] ?? '',
        schemaUrl: v['schemaUrl'] ?? '',
        reason: v['reason'] ?? '',
        abnormalType: AccountAbnormalType.values.asNameMap()[v['abnormal']],
        localError: v['local'] == true,
        notStarted: v['notStarted'] == true,
      );

  final bool ok;
  final bool skipped;
  final bool unsupportedPtcode;
  final String tradeNo;
  final String payUrl;
  final String schemaUrl;
  final String reason;
  final AccountAbnormalType? abnormalType;

  /// 本机浏览器故障（进程异常、页面加载失败等），与账号健康无关。
  final bool localError;

  /// 站点侧尚未发起建单（入口缺失、页面未就绪、任务未执行），可安全改派其它账号/设备。
  final bool notStarted;
}

/// 客户端本地状态控制器（轻量 JSON 本机配置 + 账号/订单 WS 双向同步 + 双状态账号模型 + 日/总限额 + 本地码池 + 自动恢复调度 + 审计日志）
class LocalClientController extends ChangeNotifier {
  LocalClientController({LocalPrefsStore? prefs})
    : _prefs = prefs ?? LocalPrefsStore(),
      _deviceName = _detectDeviceName(),
      _deviceModel = _detectDeviceModel(),
      _devices = List<DeviceProfile>.from(DeviceProfile.defaults);

  /// 当前客户端版本，需与 pubspec.yaml 的 version 保持一致。
  static String appVersion = '';

  final LocalPrefsStore _prefs;
  final SiteScriptManager scriptManager = SiteScriptManager();
  final _uuid = const Uuid();
  final _noticeController = StreamController<UiNotice>.broadcast();

  final List<LocalAccount> _accounts = [];
  final List<LocalOrderRecord> _orders = [];
  final List<LocalLogEntry> _logs = [];
  final List<DeviceProfile> _devices;
  final Map<String, BrowserFingerprint> _fingerprints = {};
  final _browsing = <String>{};
  final _dispatchingAccountIds = <String>{};
  final _clock = ValueNotifier<DateTime>(DateTime.now());
  Future<void> Function(String id)? onDeleteWebSession;
  bool isBrowsing(String accountId) => _browsing.contains(accountId);

  /// 倒计时/冷却等纯时间驱动 UI 的刷新源，避免每秒触发整棵状态树重建。
  ValueListenable<DateTime> get clock => _clock;

  Future<void> browse(
    String accountId,
    Future<void> Function(String) page,
  ) async {
    if (!_browsing.add(accountId)) return;
    final id = webSessionId(accountId);
    try {
      onDeviceStateChanged?.call();
      notifyListeners();
      await WebSession.serial('browser:$id', () async {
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

  bool _disposed = false;
  final Set<String> _testingAccountIds = {};

  String _deviceName;
  final String _deviceModel;
  String _deviceId = '';
  SchedulerConfig _config = const SchedulerConfig();
  bool _deviceReady = false;
  bool _readyBlockedNotified = false;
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
  String _latestVersion = '';
  String _minVersion = '';
  String _updateUrl = '';
  String _updateNotes = '';
  bool _reconnecting = false;
  bool _prepulling = false;
  int _pollTickCounter = 0;
  final Set<String> _pollingOrderIds = {};
  Timer? _tickTimer;
  Timer? _notifyRetryTimer;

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
    DateTime? deadline,
  })?
  onCreateOrderInWebView;

  /// 供后续 WS / 网关层注入的异步查单回调，返回 true 表示已支付
  Future<bool> Function(LocalOrderRecord order)? onQueryOrder;

  /// 返回 true 仅表示已发送，服务端 ACK 单独处理。
  Future<bool> Function(LocalOrderRecord order)? onNotifyOrder;

  /// 供后续 WS 层注入的退出登录回调（断开连接并清除令牌）
  Future<void> Function()? onLogout;
  Future<String> Function(String oldPassword, String newPassword)?
  onChangePassword;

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

  /// 当前产品以登录会话为准，未登录时回落到已缓存脚本的产品标识。
  String get _activeProductKey {
    final name = _productName.trim();
    return name.isNotEmpty ? name : scriptManager.activeProduct.trim();
  }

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

  // ---- 版本更新 ----
  String get latestVersion => _latestVersion;
  String get minVersion => _minVersion;
  String get updateUrl => _updateUrl;
  String get updateNotes => _updateNotes;
  bool get hasNewVersion => compareVersion(_latestVersion, appVersion) > 0;

  /// 低于服务端最低版本时禁止开启全局接单。
  bool get versionBlocked =>
      _minVersion.isNotEmpty && compareVersion(appVersion, _minVersion) < 0;

  /// WS 断线后正在重连（用于顶栏展示连接状态）。
  bool get reconnecting => _reconnecting;

  int get poolAvailableCount {
    final now = DateTime.now();
    return orders.where((o) => o.isPoolAvailable(now)).length;
  }

  /// 等待通知服务端（或通知失败待重试）的已支付订单
  List<LocalOrderRecord> get pendingNotifyOrders => orders
      .where(
        (o) =>
            o.status == OrderRecordStatus.paid &&
            o.orderNo.isNotEmpty &&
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

  /// 过期后仍保留待支付状态并继续查单的宽限期，避免临界时间付款被漏判。
  static const expiryGrace = Duration(minutes: 2);

  bool _isDueExpired(LocalOrderRecord order, DateTime now) =>
      !order.expiresAt.add(expiryGrace).isAfter(now);

  int _unpaidFor(String accountId) => _orders
      .where(
        (o) =>
            o.accountId == accountId && o.status == OrderRecordStatus.pending,
      )
      .length;

  DeviceCapacitySummary get capacity {
    final now = DateTime.now();
    final scoped = accounts;
    var readyCount = 0;
    var freeSlots = 0;
    for (final a in scoped) {
      if (a.isReadyForService) readyCount++;
      if (!_dispatchingAccountIds.contains(a.id) &&
          a.isSlotFree(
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
          ..addAll(loadedDevices.map(_withDefaultSpoof));
      }
      _fingerprints
        ..clear()
        ..addAll(_prefs.loadFingerprints());

      _lastStatsDate = _prefs.loadLastStatsDate() ?? '';
      final savedUpdate = _prefs.loadAppUpdate();
      if (savedUpdate != null) {
        _latestVersion = (savedUpdate['latest_version'] ?? '').toString();
        _minVersion = (savedUpdate['min_version'] ?? '').toString();
        _updateUrl = (savedUpdate['update_url'] ?? '').toString();
        _updateNotes = (savedUpdate['notes'] ?? '').toString();
      }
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

      if (_loggedIn) _restoreCache();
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

  String get _cacheScope => _webKey('orders', _activeProductKey);
  final _verifiedExpired = <String>{};
  final _ackTimers = <String, Timer>{};
  final _confirmedOrders = <String>{};

  void _restoreCache() {
    final cache = _prefs.cache(_cacheScope);
    for (final row
        in (cache['accounts'] as List? ?? [])
            .whereType<Map<String, dynamic>>()) {
      try {
        final account = LocalAccount.fromSyncMap(row);
        if (account.id.isNotEmpty && account.product == _activeProductKey) {
          _accounts.add(account);
        }
      } catch (_) {
        continue;
      }
    }
    for (final row
        in (cache['orders'] as List? ?? []).whereType<Map<String, dynamic>>()) {
      final order = LocalOrderRecord.tryFromSyncMap(row);
      if (order == null ||
          order.id.isEmpty ||
          order.product != _activeProductKey) {
        continue;
      }
      if (row['verified'] == true) _verifiedExpired.add(order.id);
      if (row['confirmed'] == true) _confirmedOrders.add(order.id);
      _orders.add(
        order.copyWith(
          notifyStatus:
              NotifyServerStatus.values
                  .where((v) => v.name == row['delivery'])
                  .firstOrNull ??
              NotifyServerStatus.none,
          notifyCount: (row['attempts'] as num?)?.toInt() ?? 0,
        ),
      );
    }
  }

  void _cacheLists() {
    if (!_loggedIn) return;
    var history = 0;
    _orders.removeWhere((o) {
      final finished = o.status == OrderRecordStatus.paid
          ? o.orderNo.isEmpty || o.notifyStatus == NotifyServerStatus.success
          : _verifiedExpired.contains(o.id) ||
                (o.status == OrderRecordStatus.expired && o.tradeNo.isEmpty);
      return finished && ++history > 500;
    });
    final ids = _orders.map((o) => o.id).toSet();
    _verifiedExpired.retainAll(ids);
    _confirmedOrders.retainAll(ids);
    _ackTimers.removeWhere((key, timer) {
      if (ids.contains(key)) return false;
      timer.cancel();
      return true;
    });
    unawaited(
      _prefs.saveCache(_cacheScope, {
        'accounts': _accounts.map((a) => a.toSyncMap()).toList(),
        'orders': _orders
            .map(
              (o) => {
                ...o.toSyncMap(),
                'delivery': o.notifyStatus.name,
                'attempts': o.notifyCount,
                'verified': _verifiedExpired.contains(o.id),
                'confirmed': _confirmedOrders.contains(o.id),
              },
            )
            .toList(),
      }),
    );
  }

  void _cancelAcks() {
    for (final timer in _ackTimers.values) {
      timer.cancel();
    }
    _ackTimers.clear();
  }

  void _syncAccount(LocalAccount account) {
    _cacheLists();
    onAccountUpsert?.call(account);
  }

  /// 账号会话仅在服务端提供完整列表时做缺失清理。
  String get _sessionScope => _webKey('sessions', '');

  void confirmAccount(String key) {
    if (!_accounts.any((a) => a.id == key)) return;
    final ids = _prefs.confirmedSessions(_sessionScope);
    if (ids.add(webSessionId(key))) {
      unawaited(_prefs.saveConfirmedSessions(_sessionScope, ids));
    }
  }

  void confirmOrder(String id) {
    if (_orders.any((o) => o.id == id) && _confirmedOrders.add(id)) {
      _cacheLists();
    }
  }

  void hydrateFromServer({
    required List<LocalAccount> accounts,
    required List<LocalOrderRecord> orders,
    int? accountsTotal,
    Set<String> removedOrderKeys = const {},
  }) {
    final ids = accounts.map((a) => webSessionId(a.id)).toSet();
    final complete =
        accountsTotal == ids.length && ids.length == accounts.length;
    if (complete) {
      for (final id
          in _prefs.confirmedSessions(_sessionScope).difference(ids)) {
        _browsing.removeWhere((key) => webSessionId(key) == id);
        WebSession.closeBrowser(id);
        unawaited(_clearWebSession(id));
      }
      unawaited(_prefs.saveConfirmedSessions(_sessionScope, ids));
    }
    final accountKeys = accounts.map((a) => a.id).toSet();
    _accounts.removeWhere((a) => complete || accountKeys.contains(a.id));
    _accounts.insertAll(0, accounts);
    _cancelAcks();
    _orders.removeWhere(
      (o) =>
          (complete && !accountKeys.contains(o.accountId)) ||
          (removedOrderKeys.contains(o.id) && _confirmedOrders.contains(o.id)),
    );
    final merged = {for (final o in _orders) o.id: o};
    for (final remote in orders) {
      final local = merged[remote.id];
      _confirmedOrders.add(remote.id);
      if (local != null &&
          local.tradeNo == remote.tradeNo &&
          local.accountId == remote.accountId &&
          local.amount == remote.amount &&
          local.channel == remote.channel &&
          (local.orderNo == remote.orderNo || remote.orderNo.isEmpty) &&
          remote.status != OrderRecordStatus.paid &&
          (local.status == OrderRecordStatus.paid ||
              (local.orderNo.isNotEmpty && remote.orderNo.isEmpty))) {
        if (remote.orderNo.isEmpty) onOrderUpsert?.call(local);
        continue;
      }
      merged[remote.id] = remote;
    }
    for (final o in merged.values) {
      if (removedOrderKeys.contains(o.id) && !_confirmedOrders.contains(o.id)) {
        onOrderUpsert?.call(o);
      }
    }
    _orders.replaceRange(0, _orders.length, merged.values);
    _orders.sort((a, b) => b.createdAt.compareTo(a.createdAt));
    _reconcileState(syncToServer: true);
    _cacheLists();
    _pollPendingOrders();
    for (final order in pendingNotifyOrders) {
      if (order.notifyCount < 100) unawaited(retryNotifyServer(order.id));
    }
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
    _cacheLists();
    notifyListeners();
  }

  void _reconcileState({required bool syncToServer}) {
    final now = DateTime.now();
    final dirtyOrders = <LocalOrderRecord>[];
    final dirtyAccounts = <LocalAccount>[];

    for (var i = 0; i < _orders.length; i++) {
      final o = _orders[i];
      if (o.status == OrderRecordStatus.pending && _isDueExpired(o, now)) {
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
      final dirtyAccounts = <LocalAccount>[];
      final dirtyOrders = <LocalOrderRecord>[];
      String? newStatsDate;

      final todayStr = _formatDateYmd(now);
      if (_lastStatsDate.isNotEmpty && _lastStatsDate != todayStr) {
        dirtyAccounts.addAll(_rolloverDailyStatsIfNeeded(now));
        newStatsDate = _lastStatsDate;
      }

      for (final acc in _accounts) {
        if (onCreateOrderInWebView != null && acc.isDueForAutoRecover(now)) {
          unawaited(testRecoverAccount(acc.id, automatic: true));
        }
      }

      for (var i = 0; i < _orders.length; i++) {
        final o = _orders[i];
        if (o.status != OrderRecordStatus.pending || !_isDueExpired(o, now)) {
          continue;
        }
        final expired = o.copyWith(status: OrderRecordStatus.expired);
        _orders[i] = expired;
        dirtyOrders.add(expired);

        final aIdx = _accounts.indexWhere((a) => a.id == o.accountId);
        if (aIdx >= 0) {
          final nextAcc = _accounts[aIdx].copyWith(
            activeUnpaidCount: _unpaidFor(o.accountId),
          );
          _accounts[aIdx] = nextAcc;
          dirtyAccounts.add(nextAcc);
        }
      }

      // 3. 每 20 秒查一次待支付与迟付窗口内的订单
      _pollTickCounter++;
      if (_pollTickCounter >= 20) {
        _pollTickCounter = 0;
        _pollPendingOrders();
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
      _clock.value = now;
      if (dirtyAccounts.isNotEmpty ||
          dirtyOrders.isNotEmpty ||
          newStatsDate != null) {
        _cacheLists();
        notifyListeners();
      }
    });
  }

  /// 自动查单持续窗口：订单创建后 10 分钟内每 20 秒查一次，不设额外迟付补查
  static const Duration orderQueryWindow = Duration(minutes: 10);

  /// 判断该订单当前是否正在执行查单请求
  bool isOrderQueryRunning(String orderId) =>
      _pollingOrderIds.contains(orderId);

  /// 判断该订单是否处于自动查单任务窗口内（未支付、有交易号且创建时间在 10 分钟内）
  bool hasAutoQueryTask(LocalOrderRecord order, {DateTime? now}) =>
      order.status != OrderRecordStatus.paid &&
      order.tradeNo.trim().isNotEmpty &&
      (now ?? DateTime.now()).isBefore(order.createdAt.add(orderQueryWindow));

  /// 按 20 秒一次轮询 10 分钟窗口内的未支付订单。
  void _pollPendingOrders() {
    final now = DateTime.now();
    _verifyPendingOrders(
      _orders
          .where((o) => hasAutoQueryTask(o, now: now))
          .toList(growable: false),
    );
  }

  /// 对给定订单各补查一次；重启回填后据此找回离线期间已支付的订单。
  void _verifyPendingOrders(List<LocalOrderRecord> targets) {
    final handler = onQueryOrder;
    if (handler == null) return;
    var startedAny = false;
    for (final o in targets) {
      if (!_pollingOrderIds.add(o.id)) continue;
      startedAny = true;
      final scope = _cacheScope;
      unawaited(
        Future.sync(() => handler(o))
            .then((paid) {
              if (!_pollingOrderIds.contains(o.id) ||
                  _cacheScope != scope ||
                  !_orders.any(
                    (row) => row.id == o.id && row.tradeNo == o.tradeNo,
                  )) {
                return;
              }
              if (paid) {
                markOrderPaid(o.id);
              }
            })
            .catchError((Object error) {
              if (_pollingOrderIds.contains(o.id) && _cacheScope == scope) {
                addLog(
                  category: LogCategory.order,
                  level: LogLevel.warn,
                  action: 'order.query',
                  message: '查单未确认，稍后重试 · ${o.id} · $error',
                  notify: false,
                );
              }
            })
            .whenComplete(() {
              if (_pollingOrderIds.remove(o.id)) {
                notifyListeners();
              }
            }),
      );
    }
    if (startedAny) notifyListeners();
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
    if (online) _reconnecting = false;
    notifyListeners();
  }

  /// 断线后进入自动重连时置为 true，重连成功由 setConnectionState 复位。
  void setReconnecting(bool value) {
    if (_reconnecting == value) return;
    _reconnecting = value;
    notifyListeners();
  }

  void setAvailableBalance(int balance) {
    if (_availableBalance == balance) return;
    _availableBalance = balance;
    notifyListeners();
  }

  void setSessionInfo({required String username, required String productName}) {
    // 登录用户名参与会话标识派生，只以登录时输入为准，不随服务端回传变化。
    final name = username.trim();
    if (_loginUsername.isEmpty && name.isNotEmpty) _loginUsername = name;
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
      var activeProduct = _activeProductKey;
      var token = '';
      var wsUrl = '';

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
      }

      _loggedIn = true;
      _serverEndpoint = ep;
      _loginUsername = user;
      _productName = activeProduct;
      _deviceName = dev;
      scriptManager.activeProduct = activeProduct;
      _restoreCache();
      if (token.isNotEmpty && wsUrl.isNotEmpty) {
        onSessionRestored?.call(wsUrl: wsUrl, token: token);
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
      final before = _deviceReady;
      setDeviceReady(ready);
      // 真正切换成功时 setDeviceReady 已推送设备状态，否则补推一次让服务端纠正。
      if (_deviceReady != before) return;
    }
    onDeviceStateChanged?.call();
  }

  void applyRemoteOrder(LocalOrderRecord order) {
    if (order.id.isEmpty) return;
    _confirmedOrders.add(order.id);
    if (order.status == OrderRecordStatus.paid) {
      _ackTimers.remove(order.id)?.cancel();
    }
    final index = _orders.indexWhere((o) => o.id == order.id);
    if (index < 0) {
      _orders.insert(0, order);
    } else {
      _orders[index] = order;
    }
    _reconcileState(syncToServer: true);
    _cacheLists();
    onDeviceStateChanged?.call();
    notifyListeners();
  }

  void removeRemoteOrder(String id) {
    _orders.removeWhere((o) => o.id == id);
    _reconcileState(syncToServer: true);
    _cacheLists();
    onDeviceStateChanged?.call();
    notifyListeners();
  }

  Future<void> logout() async {
    _loggedIn = false;
    _deviceReady = false;
    _readyBlockedNotified = false;
    _online = false;
    _reconnecting = false;
    _pingMs = 0;
    _notifyRetryTimer?.cancel();
    _notifyRetryTimer = null;
    _availableBalance = 0;
    for (final key in _browsing) {
      WebSession.closeBrowser(webSessionId(key));
    }
    _browsing.clear();
    _loginUsername = '';
    _productName = '';
    _cancelAcks();
    _verifiedExpired.clear();
    _confirmedOrders.clear();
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

  /// 旧版本保存的内置设备缺少平台与触点伪装参数，按默认值补齐。
  static DeviceProfile _withDefaultSpoof(DeviceProfile saved) {
    if (!saved.builtin || saved.platform.isNotEmpty) return saved;
    for (final p in DeviceProfile.defaults) {
      if (p.id != saved.id) continue;
      return saved.copyWith(
        platform: p.platform,
        maxTouchPoints: p.maxTouchPoints,
      );
    }
    return saved;
  }

  void addDevice({
    required String name,
    required String userAgent,
    required int screenWidth,
    required int screenHeight,
    double dpr = 2.0,
    String platform = '',
    int maxTouchPoints = 0,
  }) {
    final device = DeviceProfile(
      id: 'custom_${_uuid.v4().substring(0, 8)}',
      name: name.trim(),
      userAgent: userAgent.trim(),
      screenWidth: screenWidth,
      screenHeight: screenHeight,
      dpr: dpr,
      platform: platform.trim(),
      maxTouchPoints: maxTouchPoints,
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
    if (_loggedIn) _pollPendingOrders();
  }

  Future<void> setAutostart(bool enabled) async {
    await KeepAliveService.instance.setAutostartEnabled(enabled);
    _autostartEnabled = await KeepAliveService.instance.isAutostartEnabled();
    emitNotice(_autostartEnabled ? '已开启开机自启' : '已关闭开机自启', tone: BadgeTone.info);
    notifyListeners();
  }

  // ---- 接单服务 & 账号管理 ----

  void setDeviceReady(bool ready) {
    if (ready && versionBlocked) {
      emitNotice(
        '当前版本 v$appVersion 低于最低支持版本 v$_minVersion，请更新后再开启接单',
        tone: BadgeTone.danger,
      );
      return;
    }
    if (ready && capacity.readyAccountCount == 0) {
      // 服务端可能持续推送 ready=true，同一状态下只提示一次。
      if (!_readyBlockedNotified) {
        _readyBlockedNotified = true;
        emitNotice('当前没有可接单账号，请先开启账号接单并确保状态正常', tone: BadgeTone.warn);
      }
      return;
    }
    _readyBlockedNotified = false;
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

  /// 会话标识只由稳定的本机身份派生；服务端地址按 host 归一化，
  /// 避免尾斜杠、产品字段回写等变化导致历史会话被误判为孤儿清理。
  String _webKey(String kind, String key) => _uuid.v5(
    '71531067-6b29-4e46-9bf2-6e07ad38766c',
    jsonEncode([_identityEndpoint, _loginUsername, _deviceId, kind, key]),
  );

  String get _identityEndpoint {
    final raw = _serverEndpoint.trim();
    final uri = Uri.tryParse(raw);
    if (uri == null || uri.host.isEmpty) return raw;
    final port = uri.hasPort ? ':${uri.port}' : '';
    return '${uri.scheme.toLowerCase()}://${uri.host.toLowerCase()}$port';
  }

  String webSessionId(String accountId) => _webKey('account', accountId);

  BrowserFingerprint? savedFingerprint(String sessionId) =>
      _fingerprints[sessionId];

  /// 读取会话已绑定的固定指纹；若未创建则基于模板立即生成并持久化。
  BrowserFingerprint ensureFingerprint(
    String sessionId, {
    DeviceProfile? fallbackDevice,
  }) {
    final existing = _fingerprints[sessionId];
    if (existing != null) return existing;
    final base = fallbackDevice ?? _devices.first;
    final generated = FingerprintGenerator.generate(base);
    _fingerprints[sessionId] = generated;
    unawaited(_prefs.saveFingerprints(_fingerprints));
    return generated;
  }

  void saveFingerprint(String sessionId, BrowserFingerprint fingerprint) {
    _fingerprints[sessionId] = fingerprint;
    unawaited(_prefs.saveFingerprints(_fingerprints));
    notifyListeners();
  }

  void removeFingerprint(String sessionId) {
    if (_fingerprints.remove(sessionId) != null) {
      unawaited(_prefs.saveFingerprints(_fingerprints));
    }
  }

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
    BrowserFingerprint? fingerprint,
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

    final d = fingerprint?.toDeviceProfile() ?? device ?? _devices.first;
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
    final sessionId = webSessionId(id);
    if (fingerprint != null) {
      _fingerprints[sessionId] = fingerprint;
      unawaited(_prefs.saveFingerprints(_fingerprints));
    }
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
      platform: d.platform,
      maxTouchPoints: d.maxTouchPoints,
      avatarUrl: avatarUrl ?? '',
      userAgent: (fingerprint != null && fingerprint.userAgent.isNotEmpty)
          ? fingerprint.userAgent
          : (userAgent != null && userAgent.trim().isNotEmpty)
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
    _syncAccount(account);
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
    _syncAccount(updated);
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
    _syncAccount(updated);
    emitNotice('账号配置已保存', tone: BadgeTone.success);
    notifyListeners();
  }

  bool updateAccountDevice({
    required String accountId,
    required DeviceProfile device,
    BrowserFingerprint? fingerprint,
  }) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return false;
    final current = _accounts[idx];
    final effective = fingerprint?.toDeviceProfile() ?? device;
    final duplicate = _accounts.any(
      (a) =>
          a.id != accountId &&
          a.product == current.product &&
          a.externalId.isNotEmpty &&
          a.externalId == current.externalId &&
          a.deviceId == effective.id,
    );
    if (duplicate) {
      emitNotice(
        '${effective.name} 已存在相同账号（${current.externalId}）',
        tone: BadgeTone.danger,
      );
      return false;
    }
    if (fingerprint != null) {
      _fingerprints[webSessionId(accountId)] = fingerprint;
      unawaited(_prefs.saveFingerprints(_fingerprints));
    }
    final updated = current.copyWith(
      deviceId: effective.id,
      deviceName: effective.name,
      screenWidth: effective.screenWidth,
      screenHeight: effective.screenHeight,
      dpr: effective.dpr,
      platform: effective.platform,
      maxTouchPoints: effective.maxTouchPoints,
      userAgent: effective.userAgent,
    );
    _accounts[idx] = updated;
    _syncAccount(updated);
    notifyListeners();
    return true;
  }

  /// 建单结果只属于发起任务的会话，执行失败不推断账号状态。
  Future<WebViewCreateResult> _runCreate(
    LocalAccount account,
    int amount,
    PayChannel channel,
    bool extractSchema, {
    DateTime? deadline,
  }) async {
    final scope = _cacheScope;
    WebViewCreateResult result;
    try {
      result = await onCreateOrderInWebView!(
        account: account,
        amount: amount,
        ptcode: channel,
        extractSchema: channel.usesConfirm && extractSchema,
        deadline: deadline,
      );
    } catch (_) {
      result = const WebViewCreateResult(
        ok: false,
        localError: true,
        reason: '建单执行异常，请核对站点订单',
      );
    }
    if (_disposed || scope != _cacheScope) {
      return const WebViewCreateResult(ok: false, skipped: true);
    }
    return result;
  }

  /// 自动恢复保留人工接单开关。
  Future<bool> testRecoverAccount(
    String accountId, {
    bool automatic = false,
    int amount = 100,
    PayChannel channel = PayChannel.wechat,
    bool extractSchema = false,
  }) async {
    if (_disposed || amount <= 0) return false;
    if (_dispatchingAccountIds.contains(accountId) ||
        _testingAccountIds.contains(accountId)) {
      return false;
    }
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return false;
    final acc = _accounts[idx];

    if (onCreateOrderInWebView == null) {
      emitNotice('未挂载 WebView 建单执行器', tone: BadgeTone.danger);
      return false;
    }

    _testingAccountIds.add(accountId);
    _dispatchingAccountIds.add(accountId);
    if (!automatic) {
      emitNotice('正在对 ${acc.nickname} 自动测试建单…', tone: BadgeTone.info);
    }
    notifyListeners();
    try {
      final res = await _runCreate(acc, amount, channel, extractSchema);
      if (res.skipped) {
        if (automatic || _disposed) return false;
        emitNotice('测试建单未执行，账号会话已变化或排队超时', tone: BadgeTone.warn);
        return false;
      }
      if (automatic && (res.localError || res.unsupportedPtcode)) {
        final current = _accounts.indexWhere((a) => a.id == accountId);
        final now = DateTime.now();
        if (current >= 0 && _accounts[current].isDueForAutoRecover(now)) {
          final updated = _accounts[current].copyWith(
            recoverAt: now.add(
              Duration(hours: _config.accountRecoverHours.clamp(1, 168)),
            ),
          );
          _accounts[current] = updated;
          _syncAccount(updated);
        }
      }
      final order = recordOrderAttempt(
        accountId: acc.id,
        amount: amount,
        channel: channel,
        result: res,
        isTest: true,
        enableAcceptOnSuccess: !automatic,
      );
      return order != null;
    } finally {
      _testingAccountIds.remove(accountId);
      _dispatchingAccountIds.remove(accountId);
      if (!_disposed) notifyListeners();
    }
  }

  void setAccountAcceptStatus(String accountId, AcceptStatus status) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return;
    final current = _accounts[idx];
    if (current.acceptStatus == status) return;
    final updated = current.copyWith(acceptStatus: status);
    _accounts[idx] = updated;
    _syncAccount(updated);
    emitNotice(
      status == AcceptStatus.receiving ? '已开启账号接单' : '已暂停账号接单',
      tone: status == AcceptStatus.receiving
          ? BadgeTone.success
          : BadgeTone.neutral,
    );
    notifyListeners();
  }

  // ---- 本地码池 + 建单记录 ----

  /// 建单结果回写：成功入码池；失败区分本机浏览器异常与账号异常。
  LocalOrderRecord? recordOrderAttempt({
    required String accountId,
    required int amount,
    required PayChannel channel,
    required WebViewCreateResult result,
    bool isTest = false,
    bool enableAcceptOnSuccess = false,
    String orderNo = '',
    int? recoverDelaySeconds,
  }) {
    final idx = _accounts.indexWhere((a) => a.id == accountId);
    if (idx < 0) return null;
    final acc = _accounts[idx];
    final now = DateTime.now();

    if (result.ok) {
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
        tradeNo: result.tradeNo,
        payUrl: result.payUrl,
        schemaUrl: result.schemaUrl,
        orderNo: orderNo,
        expiresAt: now.add(
          Duration(minutes: _config.orderExpiryMinutes.clamp(1, 60)),
        ),
        createdAt: now,
      );
      _orders.insert(0, order);

      final updatedAcc = acc.copyWith(
        acceptStatus: enableAcceptOnSuccess
            ? AcceptStatus.receiving
            : acc.acceptStatus,
        accountStatus: AccountHealthStatus.normal,
        abnormalType: AccountAbnormalType.none,
        abnormalReason: '',
        clearRecoverAt: true,
        lastOrderAt: now,
        activeUnpaidCount: _unpaidFor(acc.id),
        todayOrderCount: acc.todayOrderCount + 1,
      );
      _accounts[idx] = updatedAcc;

      _syncAccount(updatedAcc);
      onOrderUpsert?.call(order);
      addLog(
        category: LogCategory.order,
        action: isTest ? 'order.test_create' : 'order.create',
        message:
            '${acc.nickname} 建单成功 ¥${formatAmount(amount)} [${channel.name}] 交易号:${result.tradeNo.isEmpty ? order.id : result.tradeNo}',
        payload: result.schemaUrl.isNotEmpty
            ? 'payUrl=${result.payUrl}\nschemaUrl=${result.schemaUrl}'
            : result.payUrl,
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

    if (result.unsupportedPtcode) {
      emitNotice(result.reason, tone: BadgeTone.warn);
      return null;
    }

    if (result.localError) {
      addLog(
        category: LogCategory.order,
        level: LogLevel.warn,
        action: 'order.create_local_error',
        message: '${acc.nickname} 建单未完成（本机浏览器异常）：${result.reason}',
        notify: false,
      );
      emitNotice(
        '${acc.nickname} 建单未完成：${result.reason}',
        tone: BadgeTone.warn,
      );
      notifyListeners();
      return null;
    }

    final type = result.abnormalType ?? AccountAbnormalType.risk;
    final reason = result.reason;
    final delaySec =
        recoverDelaySeconds ??
        (_config.accountRecoverHours.clamp(1, 168) * 3600);
    final updatedAcc = acc.copyWith(
      accountStatus: AccountHealthStatus.abnormal,
      abnormalType: type,
      abnormalReason: reason.isEmpty ? type.label : reason,
      recoverAt: type.autoRecoverable
          ? now.add(Duration(seconds: delaySec))
          : null,
      clearRecoverAt: !type.autoRecoverable,
    );
    _accounts[idx] = updatedAcc;

    _syncAccount(updatedAcc);
    addLog(
      category: LogCategory.account,
      level: LogLevel.error,
      action: 'account.abnormal.${type.name}',
      message:
          '${acc.nickname} 建单失败(${type.label})：${reason.isEmpty ? type.label : reason}',
      notify: false,
    );
    emitNotice(
      '${acc.nickname} 建单失败：${reason.isEmpty ? type.label : reason}',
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
    final accountIds = _accounts.map((a) => a.id).toSet();
    int? bestIdx;
    DateTime? earliestExpiry;
    for (var i = 0; i < _orders.length; i++) {
      final o = _orders[i];
      // 账号已被删除的残留订单不再对外使用。
      if (!accountIds.contains(o.accountId)) continue;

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
    _cacheLists();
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
    DateTime? deadline,
    bool Function()? isTimedOut,
    VoidCallback? onNotStarted,
    VoidCallback? onUnsupportedPtcode,
    VoidCallback? onLocalError,
  }) async {
    final reqNo = (orderNo != null && orderNo.trim().isNotEmpty)
        ? orderNo.trim()
        : 'REQ_${DateTime.now().millisecondsSinceEpoch}';

    // 平台侧同一订单号的重试直接复用上次结果，避免应答丢失后重复建单。
    for (final o in _orders) {
      if (o.orderNo != reqNo ||
          o.status != OrderRecordStatus.pending ||
          o.product != _activeProductKey) {
        continue;
      }
      if (accountKey != null && o.accountId != accountKey) continue;
      if (!_accounts.any((a) => a.id == o.accountId)) continue;
      return DispatchResult(order: o, fromPool: true);
    }

    final matched = claimFromPool(
      accountKey: accountKey,
      amount: amount,
      channel: channel,
      orderNo: reqNo,
    );
    if (matched != null) {
      return DispatchResult(order: matched, fromPool: true);
    }

    if (onCreateOrderInWebView == null) {
      onNotStarted?.call();
      emitNotice('未挂载 WebView 建单执行器', tone: BadgeTone.danger);
      return null;
    }

    final picked = _reserveAccount(amount: amount, accountKey: accountKey);
    if (picked == null) {
      onNotStarted?.call();
      emitNotice('码池无匹配订单，且当前无符合限额与条件的空闲账号', tone: BadgeTone.warn);
      return null;
    }

    try {
      final res = await _runCreate(
        picked,
        amount,
        channel,
        extractSchema,
        deadline: deadline,
      );
      if (res.skipped || res.notStarted) onNotStarted?.call();
      if (res.localError) onLocalError?.call();
      if (res.skipped) return null;
      if (res.unsupportedPtcode) onUnsupportedPtcode?.call();
      final timedOut = isTimedOut?.call() == true;
      final created = recordOrderAttempt(
        accountId: picked.id,
        amount: amount,
        channel: channel,
        result: res,
        orderNo: timedOut ? '' : reqNo,
      );
      if (created == null || timedOut) {
        if (created != null && timedOut) {
          addLog(
            category: LogCategory.order,
            action: 'order.timeout_to_pool',
            message:
                '超时建单延迟完成，已自动入码池 ¥${formatAmount(amount)} [${channel.name}] 交易号:${created.tradeNo.isEmpty ? created.id : created.tradeNo}',
            notify: false,
          );
        }
        return null;
      }
      return DispatchResult(order: created, fromPool: false);
    } finally {
      _dispatchingAccountIds.remove(picked.id);
    }
  }

  /// 批量通过真实无头 WebView 建单入本地码池
  Future<int> batchCreatePoolOrders({
    required int amount,
    required PayChannel channel,
    required int quantity,
    bool extractSchema = false,
  }) async {
    if (onCreateOrderInWebView == null) {
      emitNotice('未挂载 WebView 建单执行器', tone: BadgeTone.danger);
      return 0;
    }

    final count = quantity.clamp(1, 50);
    var created = 0;

    for (var i = 0; i < count; i++) {
      final picked = _reserveAccount(amount: amount);
      if (picked == null) {
        if (created == 0) {
          emitNotice('当前没有空闲就绪账号可执行批量建单', tone: BadgeTone.warn);
        }
        break;
      }
      try {
        final res = await _runCreate(picked, amount, channel, extractSchema);
        if (res.skipped) break;
        final ord = recordOrderAttempt(
          accountId: picked.id,
          amount: amount,
          channel: channel,
          result: res,
        );
        if (res.unsupportedPtcode || res.localError) break;
        if (ord != null) created++;
      } finally {
        _dispatchingAccountIds.remove(picked.id);
      }
    }

    if (created > 0) {
      emitNotice('已批量创建 $created 笔真实订单放入码池', tone: BadgeTone.success);
    }
    return created;
  }

  /// 响应服务端按 env 开关下发的预拉分配任务，在设备就绪时批量补齐码池。
  Future<int> handlePoolPrepull(List<Map<String, dynamic>> targets) async {
    if (_disposed ||
        !_loggedIn ||
        !_deviceReady ||
        onCreateOrderInWebView == null ||
        _prepulling ||
        versionBlocked ||
        targets.isEmpty) {
      return 0;
    }
    _prepulling = true;
    var created = 0;
    try {
      final now = DateTime.now();
      for (final t in targets) {
        final amount = (t['amount'] as num?)?.toInt() ?? 0;
        final channel = PayChannel.parse(t['ptcode']?.toString());
        if (amount <= 0 || channel == null) continue;

        final int missing;
        if (t['add_count'] != null) {
          missing = ((t['add_count'] as num?)?.toInt() ?? 0).clamp(0, 30);
        } else {
          final targetCount = ((t['target_count'] as num?)?.toInt() ?? 1).clamp(
            1,
            30,
          );
          final existing = _orders
              .where(
                (o) =>
                    o.product == _activeProductKey &&
                    o.isPoolAvailable(now) &&
                    o.amount == amount &&
                    o.channel == channel,
              )
              .length;
          missing = targetCount - existing;
        }
        if (missing <= 0) continue;

        for (var i = 0; i < missing; i++) {
          if (_disposed || !_loggedIn || !_deviceReady) {
            return created;
          }
          final picked = _reserveAccount(amount: amount);
          if (picked == null) return created;
          try {
            final res = await _runCreate(picked, amount, channel, false);
            if (res.skipped) break;
            final ord = recordOrderAttempt(
              accountId: picked.id,
              amount: amount,
              channel: channel,
              result: res,
            );
            if (res.unsupportedPtcode || res.localError) break;
            if (ord != null) created++;
          } finally {
            _dispatchingAccountIds.remove(picked.id);
          }
        }
      }
      if (created > 0) {
        addLog(
          category: LogCategory.order,
          action: 'pool.prepull',
          message: '自动预拉码池成功创建 $created 笔订单',
          notify: false,
        );
      }
      return created;
    } finally {
      _prepulling = false;
    }
  }

  /// 选中账号即预留，避免并发建单请求在等待期间重复命中同一账号。
  LocalAccount? _reserveAccount({int? amount, String? accountKey}) {
    final picked = pickAccountForDispatch(
      amount: amount,
      accountKey: accountKey,
    );
    if (picked != null) _dispatchingAccountIds.add(picked.id);
    return picked;
  }

  /// 二级调度器核心：按产品隔离 → 权重降序优先 → 同权重 LRU（最久未下单优先）
  LocalAccount? pickAccountForDispatch({int? amount, String? accountKey}) {
    final now = DateTime.now();
    final candidates = _accounts
        .where(
          (a) =>
              !_dispatchingAccountIds.contains(a.id) &&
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
    if (order.status == OrderRecordStatus.paid) return;

    // 已过期的订单也可能在临界时间完成支付，允许其回写为已支付。
    final updatedOrder = order.copyWith(
      status: OrderRecordStatus.paid,
      notifyStatus: order.orderNo.isEmpty
          ? NotifyServerStatus.none
          : NotifyServerStatus.pending,
    );
    _orders[oIdx] = updatedOrder;

    final aIdx = _accounts.indexWhere((a) => a.id == order.accountId);
    if (aIdx >= 0) {
      final acc = _accounts[aIdx];
      final updatedAcc = acc.copyWith(
        activeUnpaidCount: _unpaidFor(order.accountId),
        todayAmount: acc.todayAmount + order.amount,
        totalAmount: acc.totalAmount + order.amount,
        todayPaidCount: acc.todayPaidCount + 1,
      );
      _accounts[aIdx] = updatedAcc;
      onAccountUpsert?.call(updatedAcc);
    }
    if (updatedOrder.orderNo.isEmpty) onOrderUpsert?.call(updatedOrder);
    addLog(
      category: LogCategory.order,
      action: 'order.paid',
      message:
          '订单已支付 ¥${formatAmount(order.amount)} · 交易号:${order.tradeNo.isEmpty ? order.id : order.tradeNo}',
      notify: false,
    );
    emitNotice(
      updatedOrder.orderNo.isEmpty ? '订单已支付' : '订单已支付，等待通知服务器',
      tone: BadgeTone.success,
    );
    notifyListeners();
    _cacheLists();
    if (updatedOrder.orderNo.isNotEmpty) unawaited(retryNotifyServer(orderId));
  }

  void markOrderNotifyResult(String orderId, {required bool success}) {
    final oIdx = _orders.indexWhere((o) => o.id == orderId);
    if (oIdx < 0) return;
    final order = _orders[oIdx];
    if (order.status != OrderRecordStatus.paid) return;

    if (order.notifyStatus == NotifyServerStatus.success ||
        order.orderNo.isEmpty) {
      return;
    }
    if (_ackTimers.remove(orderId) case final timer?) {
      timer.cancel();
    } else if (!success) {
      return;
    }
    final nextCount = order.notifyCount;
    final updated = order.copyWith(
      notifyStatus: success
          ? NotifyServerStatus.success
          : NotifyServerStatus.failed,
      notifyCount: nextCount,
    );
    _orders[oIdx] = updated;
    if (success) _confirmedOrders.add(orderId);
    _cacheLists();
    addLog(
      category: LogCategory.order,
      level: success ? LogLevel.info : LogLevel.warn,
      action: 'order.notify',
      message:
          '订单 ${order.orderNo.isNotEmpty ? order.orderNo : order.id} 通知服务器${success ? "成功" : "失败"}（第 $nextCount 次）',
      notify: false,
    );
    emitNotice(
      success
          ? '服务端通知成功（第 $nextCount 次）'
          : nextCount < 100
          ? '服务端通知失败（第 $nextCount 次），稍后自动重试'
          : '自动通知已达上限，请手动重试',
      tone: success ? BadgeTone.success : BadgeTone.danger,
    );
    notifyListeners();
    if (!success && nextCount < 100) _scheduleNotifyRetry();
  }

  /// 通知失败后 30 秒自动重试，直到成功或达到 100 次上限。
  void _scheduleNotifyRetry() {
    if (_notifyRetryTimer != null || !_loggedIn) return;
    _notifyRetryTimer = Timer(const Duration(seconds: 30), () {
      _notifyRetryTimer = null;
      if (!_loggedIn) return;
      final targets = pendingNotifyOrders.where((o) => o.notifyCount < 100);
      for (final o in targets) {
        unawaited(retryNotifyServer(o.id));
      }
    });
  }

  Future<void> queryOrderStatus(String orderId) async {
    final oIdx = _orders.indexWhere((o) => o.id == orderId);
    if (oIdx < 0) return;
    final order = _orders[oIdx];
    if (order.status == OrderRecordStatus.paid) return;

    final handler = onQueryOrder;
    if (handler == null) {
      emitNotice('未挂载查单执行器，无法查询支付状态', tone: BadgeTone.warn);
      return;
    }
    final added = _pollingOrderIds.add(orderId);
    if (added) notifyListeners();
    emitNotice('正在查单…', tone: BadgeTone.info);
    final bool paid;
    try {
      paid = await handler(order);
    } catch (error) {
      emitNotice('查单未确认：$error', tone: BadgeTone.warn);
      return;
    } finally {
      if (added && _pollingOrderIds.remove(orderId)) {
        notifyListeners();
      }
    }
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
    if (order.status != OrderRecordStatus.paid ||
        order.orderNo.isEmpty ||
        _ackTimers.containsKey(orderId)) {
      return;
    }
    final handler = onNotifyOrder;
    if (handler == null || !_online) return;
    // 显式重推已确认的通知只验证幂等，不回退原确认状态。
    if (order.notifyStatus == NotifyServerStatus.success) {
      await handler(order);
      return;
    }
    final sending = order.copyWith(
      notifyCount: order.notifyCount + 1,
      notifyStatus: NotifyServerStatus.pending,
    );
    _orders[oIdx] = sending;
    final timer = Timer(
      const Duration(seconds: 10),
      () => markOrderNotifyResult(orderId, success: false),
    );
    _ackTimers[orderId] = timer;
    _cacheLists();
    try {
      if (await handler(sending)) return;
    } catch (_) {
      // 发送失败与超时共用重试策略。
    }
    if (_ackTimers[orderId] == timer) {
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
        await WebSession.serial('browser:$id', () => delete(id));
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
    removeFingerprint(id);
    _accounts.removeWhere((a) => a.id == accountId);
    unawaited(_clearWebSession(id));
    final ids = _prefs.confirmedSessions(_sessionScope)..remove(id);
    unawaited(_prefs.saveConfirmedSessions(_sessionScope, ids));
    _orders.removeWhere((o) => o.accountId == accountId);
    _cacheLists();
    if (_accounts.isEmpty && _deviceReady) {
      setDeviceReady(false);
    } else {
      onDeviceStateChanged?.call();
    }
    emitNotice('已移除账号', tone: BadgeTone.neutral);
    notifyListeners();
  }

  /// 语义化版本比较：a > b 返回 1，相等返回 0，a < b 返回 -1。
  static int compareVersion(String a, String b) {
    final va = _parseVersion(a);
    final vb = _parseVersion(b);
    for (var i = 0; i < va.length; i++) {
      if (va[i] != vb[i]) return va[i] > vb[i] ? 1 : -1;
    }
    return 0;
  }

  static List<int> _parseVersion(String raw) {
    final parts = raw
        .trim()
        .replaceFirst(RegExp(r'^[vV]'), '')
        .split(RegExp(r'[.+]'));
    return List<int>.generate(
      4,
      (i) => i < parts.length ? int.tryParse(parts[i].trim()) ?? 0 : 0,
    );
  }

  /// 收到服务端 WS 下发的 app.update 后记录最新版本信息（仅推送，不主动拉取）
  void applyAppUpdate(Map<String, dynamic> data) {
    final version = (data['latest_version'] ?? '').toString().trim();
    if (version.isEmpty) return;
    final minVersion = (data['min_version'] ?? '').toString().trim();
    final url = (data['update_url'] ?? '').toString().trim();
    final notes = (data['notes'] ?? '').toString().trim();
    if (version == _latestVersion &&
        minVersion == _minVersion &&
        url == _updateUrl &&
        notes == _updateNotes) {
      return;
    }
    _latestVersion = version;
    _minVersion = minVersion;
    _updateUrl = url;
    _updateNotes = notes;
    unawaited(
      _prefs.saveAppUpdate({
        'latest_version': version,
        'min_version': minVersion,
        'update_url': url,
        'notes': notes,
      }),
    );
    if (hasNewVersion) {
      addLog(
        category: LogCategory.system,
        action: 'system.update_available',
        message: '发现新版本 v$version（当前 v$appVersion）',
        notify: false,
      );
    }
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
    _disposed = true;
    _tickTimer?.cancel();
    _notifyRetryTimer?.cancel();
    _pollingOrderIds.clear();
    _cancelAcks();
    _clock.dispose();
    unawaited(_noticeController.close());
    super.dispose();
  }
}
