import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../models/client_models.dart';
import 'browser_fingerprint.dart';
import 'local_client_controller.dart';
import 'web_session.dart';
import 'webview_order_executor.dart';

/// 单个浏览器标签页的运行句柄（供任务管理器直接在同一真实 WebView 上执行建单与查单）
class BrowserTabHandle {
  InAppWebViewController? webController;
  WebSession? session;
  final AdapterNavigation navigation = AdapterNavigation();
  final Completer<void> ready = Completer<void>();
  Future<bool>? _ensuringPage;

  /// 建单/查单期间短暂禁止页面意外跳转
  void Function(bool suppressed)? setSuppressNavigation;

  /// 更新标签页的忙碌态提示（例如“建单中…” / “查单中…”）
  void Function(String? taskLabel)? setTaskLabel;

  /// 通知标签页刷新指纹与脚本
  Future<void> Function(BrowserFingerprint next)? applyFingerprint;

  /// 标签页发生用户操作或页面导航时刷新活跃时间
  VoidCallback? onTouch;

  /// 后台建单/查单是否已接管页面导航（避免与自动打开入口页重复 loadUrl）
  bool autoOpenEntry = true;

  bool get isEnsuringPage => _ensuringPage != null;

  /// 同标签页并发请求共享一次页面加载（避免重复 loadUrl）
  Future<bool> ensurePage(
    InAppWebViewController web,
    Uri target, {
    Duration timeout = const Duration(seconds: 12),
  }) {
    final existing = _ensuringPage;
    if (existing != null) return existing;
    final future = navigation
        .open(web, target)
        .timeout(
          timeout,
          onTimeout: () {
            navigation.finish(loaded: false);
            return false;
          },
        );
    _ensuringPage = future;
    return future.whenComplete(() {
      if (identical(_ensuringPage, future)) _ensuringPage = null;
    });
  }

  void markReady(InAppWebViewController controller, WebSession session) {
    webController = controller;
    this.session = session;
    if (!ready.isCompleted) ready.complete();
  }

  void failReady(Object error) {
    if (!ready.isCompleted) ready.completeError(error);
  }
}

/// 单个常驻指纹浏览器标签页模型
class BrowserTaskTab {
  BrowserTaskTab({
    required this.sessionId,
    required this.accountKey,
    required this.deviceProfile,
    required this.fingerprint,
    this.account,
    this.autoOpenEntry = true,
  }) : lastActiveAt = DateTime.now() {
    handle.onTouch = touch;
  }

  final String sessionId;
  final String accountKey;
  LocalAccount? account;
  DeviceProfile deviceProfile;
  BrowserFingerprint fingerprint;
  final bool autoOpenEntry;

  final BrowserTabHandle handle = BrowserTabHandle();
  DateTime lastActiveAt;
  int _createCount = 0;
  int _queryCount = 0;

  String? get busyTask =>
      _createCount > 0 ? '建单中…' : (_queryCount > 0 ? '查单中…' : null);
  bool get isBusy => _createCount > 0 || _queryCount > 0;
  bool get isAccountSaved => account != null;

  void beginCreate() {
    _createCount++;
    touch();
    handle.setTaskLabel?.call(busyTask);
  }

  void endCreate() {
    if (_createCount > 0) _createCount--;
    touch();
    handle.setTaskLabel?.call(busyTask);
  }

  void beginQuery() {
    _queryCount++;
    touch();
    handle.setTaskLabel?.call(busyTask);
  }

  void endQuery() {
    if (_queryCount > 0) _queryCount--;
    touch();
    handle.setTaskLabel?.call(busyTask);
  }

  String get title {
    final acc = account;
    if (acc != null && acc.nickname.trim().isNotEmpty) {
      return acc.nickname;
    }
    return '新会话 · ${fingerprint.profileName}';
  }

  void touch() => lastActiveAt = DateTime.now();
}

/// 统一真实浏览器任务管理器（替代 HeadlessInAppWebView）：
/// - 管理「任务」页中的所有真实 InAppWebView 标签页；
/// - 同一 sessionId 仅存在一个常驻浏览器实例，前台人工操作与后台建单/查单 100% 共用；
/// - 内置 LRU 闲置回收上限，兼顾多账号内存控制。
class BrowserTaskManager extends ChangeNotifier {
  BrowserTaskManager(
    this.controller, {
    this.maxResidentTabs = 12,
    this.idleTimeout = const Duration(minutes: 10),
    this.idleCheckInterval = const Duration(seconds: 30),
  }) {
    controller.addListener(_syncWithController);
    if (idleTimeout > Duration.zero && idleCheckInterval > Duration.zero) {
      _idleTimer = Timer.periodic(idleCheckInterval, (_) {
        evictIdleExpiredTabs();
      });
    }
  }

  final LocalClientController controller;
  final int maxResidentTabs;
  final Duration idleTimeout;
  final Duration idleCheckInterval;

  final List<BrowserTaskTab> _tabs = [];
  String? _activeSessionId;
  Timer? _idleTimer;

  /// 当外部入口（如首页点“打开”或“添加账号”）打开标签页时通知壳切换至「任务」Tab
  VoidCallback? onRequestSwitchToTasksTab;

  List<BrowserTaskTab> get tabs => List.unmodifiable(_tabs);
  String? get activeSessionId => _activeSessionId;

  BrowserTaskTab? get activeTab {
    if (_tabs.isEmpty) return null;
    if (_activeSessionId != null) {
      for (final t in _tabs) {
        if (t.sessionId == _activeSessionId) return t;
      }
    }
    return _tabs.first;
  }

  BrowserTaskTab? tabBySessionId(String sessionId) {
    for (final t in _tabs) {
      if (t.sessionId == sessionId) return t;
    }
    return null;
  }

  void _syncWithController() {
    if (!controller.loggedIn) {
      if (_tabs.isNotEmpty) {
        _tabs.clear();
        _activeSessionId = null;
        notifyListeners();
      }
      return;
    }
    var changed = false;
    final accById = {for (final a in controller.accounts) a.id: a};
    // 同步已保存账号的最新元数据，并关闭已被删除账号对应的标签页
    for (var i = _tabs.length - 1; i >= 0; i--) {
      final tab = _tabs[i];
      final latest = accById[tab.accountKey];
      if (tab.account != null && latest == null) {
        _tabs.removeAt(i);
        changed = true;
      } else if (latest != null && !identical(tab.account, latest)) {
        tab.account = latest;
        changed = true;
      }
    }
    if (_activeSessionId != null && tabBySessionId(_activeSessionId!) == null) {
      _activeSessionId = _tabs.isNotEmpty ? _tabs.first.sessionId : null;
      changed = true;
    }
    if (changed) notifyListeners();
  }

  /// 打开或激活一个账号/草稿会话标签页
  BrowserTaskTab openOrFocusTab({
    required String accountKey,
    required String sessionId,
    required DeviceProfile deviceProfile,
    required BrowserFingerprint fingerprint,
    LocalAccount? account,
    bool activate = true,
    bool switchShellTab = false,
    bool autoOpenEntry = true,
  }) {
    var existing = tabBySessionId(sessionId);
    if (existing != null) {
      existing.touch();
      if (account != null) existing.account = account;
      if (activate) {
        _activeSessionId = sessionId;
      }
      notifyListeners();
      if (switchShellTab) onRequestSwitchToTasksTab?.call();
      return existing;
    }

    _evictIdleTabsIfNeeded();
    final tab = BrowserTaskTab(
      sessionId: sessionId,
      accountKey: accountKey,
      deviceProfile: deviceProfile,
      fingerprint: fingerprint,
      account: account,
      autoOpenEntry: autoOpenEntry,
    );
    tab.handle.autoOpenEntry = autoOpenEntry;
    _tabs.add(tab);
    if (activate || _activeSessionId == null) {
      _activeSessionId = sessionId;
    }
    notifyListeners();
    if (switchShellTab) onRequestSwitchToTasksTab?.call();
    return tab;
  }

  void activateTab(String sessionId) {
    final tab = tabBySessionId(sessionId);
    if (tab == null) return;
    tab.touch();
    if (_activeSessionId != sessionId) {
      _activeSessionId = sessionId;
      notifyListeners();
    }
  }

  void closeTab(String sessionId) {
    final idx = _tabs.indexWhere((t) => t.sessionId == sessionId);
    if (idx < 0) return;
    _tabs.removeAt(idx);
    if (_activeSessionId == sessionId) {
      _activeSessionId = _tabs.isEmpty
          ? null
          : _tabs[idx.clamp(0, _tabs.length - 1)].sessionId;
    }
    notifyListeners();
  }

  /// 自动回收超过 [idleTimeout] 无操作的非忙碌标签页
  int evictIdleExpiredTabs({DateTime? now}) {
    if (idleTimeout <= Duration.zero || _tabs.isEmpty) return 0;
    final cutoff = (now ?? DateTime.now()).subtract(idleTimeout);
    var removed = 0;
    for (var i = _tabs.length - 1; i >= 0; i--) {
      final tab = _tabs[i];
      if (tab.isBusy) continue;
      if (!tab.lastActiveAt.isAfter(cutoff)) {
        _tabs.removeAt(i);
        removed++;
      }
    }
    if (removed > 0) {
      if (_activeSessionId != null &&
          tabBySessionId(_activeSessionId!) == null) {
        _activeSessionId = _tabs.isNotEmpty ? _tabs.first.sessionId : null;
      }
      notifyListeners();
    }
    return removed;
  }

  void _evictIdleTabsIfNeeded() {
    while (_tabs.length >= maxResidentTabs) {
      BrowserTaskTab? victim;
      for (final t in _tabs) {
        if (t.sessionId == _activeSessionId || t.isBusy) continue;
        if (victim == null || t.lastActiveAt.isBefore(victim.lastActiveAt)) {
          victim = t;
        }
      }
      if (victim == null) break;
      _tabs.remove(victim);
    }
  }

  /// 在该账号对应的常驻真实浏览器标签页中执行自动建单（无串行锁；同账号防重入由派单层 _dispatchingAccountIds 保障）
  Future<WebViewCreateResult> createOrder({
    required LocalAccount account,
    required int amount,
    required PayChannel ptcode,
    required bool extractSchema,
    DateTime? deadline,
  }) async {
    final sessionId = controller.webSessionId(account.id);
    final scriptSource = controller.scriptManager.activeSource;
    if (scriptSource.trim().isEmpty) {
      return const WebViewCreateResult(
        ok: false,
        reason: '未加载产品脚本',
        localError: true,
        notStarted: true,
      );
    }
    final deadlineMs = deadline?.millisecondsSinceEpoch;
    bool isExpired() =>
        deadlineMs != null &&
        DateTime.now().millisecondsSinceEpoch >= deadlineMs;

    const preCreateTimeout = WebViewCreateResult(
      ok: false,
      reason: '单账号建单前已超时，未发起站点下单',
      localError: true,
      notStarted: true,
    );

    if (isExpired() || !controller.accounts.any((a) => a.id == account.id)) {
      return const WebViewCreateResult(
        ok: false,
        skipped: true,
        notStarted: true,
      );
    }

    final fallbackDevice = controller.devices
        .where((d) => d.id == account.deviceId)
        .firstOrNull;
    final fp = controller.ensureFingerprint(
      sessionId,
      fallbackDevice: fallbackDevice,
    );
    final tab = openOrFocusTab(
      accountKey: account.id,
      sessionId: sessionId,
      deviceProfile: fallbackDevice ?? fp.toDeviceProfile(),
      fingerprint: fp,
      account: account,
      activate: false,
      autoOpenEntry: false,
    );

    tab.beginCreate();
    notifyListeners();

    try {
      await tab.handle.ready.future.timeout(const Duration(seconds: 10));
      if (isExpired()) return preCreateTimeout;
      final web = tab.handle.webController;
      final session = tab.handle.session;
      if (web == null || session == null) {
        return const WebViewCreateResult(
          ok: false,
          reason: '浏览器任务标签页未就绪',
          localError: true,
          notStarted: true,
        );
      }

      final payPage = AdapterNavigation.pageUrl(
        await AdapterNavigation.config(web, scriptSource),
        'pay',
      );
      if (isExpired()) return preCreateTimeout;
      if (payPage == null) {
        return const WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: '产品脚本未提供充值页地址，请重新登录客户端',
        );
      }

      final loaded = await tab.handle.ensurePage(
        web,
        payPage,
        timeout: const Duration(seconds: 10),
      );
      if (isExpired()) return preCreateTimeout;
      if (!loaded) {
        return const WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: '充值页加载超时，请检查站点登录状态',
        );
      }

      final failure = await WebViewOrderExecutor.waitForOrderPage(
        web,
        scriptSource,
        scriptDigest: controller.scriptManager.activeDigest,
      );
      if (isExpired()) return preCreateTimeout;
      if (failure != null) return failure;

      tab.handle.setSuppressNavigation?.call(true);
      try {
        return await WebViewOrderExecutor.createOnPage(
          web,
          amount: amount,
          ptcode: ptcode,
          extractSchema: extractSchema,
        ).timeout(
          const Duration(seconds: 15),
          onTimeout: () => const WebViewCreateResult(
            ok: false,
            reason: '站点建单执行超过 15 秒超时',
            localError: true,
          ),
        );
      } finally {
        tab.handle.setSuppressNavigation?.call(false);
      }
    } catch (e) {
      return WebViewCreateResult(
        ok: false,
        reason: '浏览器建单异常：$e',
        localError: true,
      );
    } finally {
      tab.endCreate();
      notifyListeners();
    }
  }

  /// 在该账号对应的常驻真实浏览器标签页中并发执行查单（无串行锁，不阻塞建单）
  Future<bool> queryOrder(LocalOrderRecord order) async {
    if (order.tradeNo.trim().isEmpty) throw StateError('缺少交易号');
    final account = controller.accounts
        .where((a) => a.id == order.accountId)
        .firstOrNull;
    if (account == null) throw StateError('查单账号不可用');
    final scriptSource = controller.scriptManager.activeSource;
    if (scriptSource.trim().isEmpty) throw StateError('未加载产品脚本');
    final sessionId = controller.webSessionId(account.id);

    final fallbackDevice = controller.devices
        .where((d) => d.id == account.deviceId)
        .firstOrNull;
    final fp = controller.ensureFingerprint(
      sessionId,
      fallbackDevice: fallbackDevice,
    );
    final tab = openOrFocusTab(
      accountKey: account.id,
      sessionId: sessionId,
      deviceProfile: fallbackDevice ?? fp.toDeviceProfile(),
      fingerprint: fp,
      account: account,
      activate: false,
      autoOpenEntry: false,
    );

    tab.beginQuery();
    notifyListeners();

    try {
      await tab.handle.ready.future.timeout(const Duration(seconds: 12));
      final web = tab.handle.webController;
      if (web == null) throw StateError('查单页面不可用');

      final payPage = AdapterNavigation.pageUrl(
        await AdapterNavigation.config(web, scriptSource),
        'pay',
      );
      if (payPage == null) throw StateError('产品脚本未提供充值页地址');

      final currentUrl = await web.getUrl();
      final alreadySameOrigin =
          AdapterNavigation.sameOrigin(payPage, currentUrl) &&
          !await web.isLoading();
      if (!alreadySameOrigin) {
        final loaded = await tab.handle.ensurePage(
          web,
          payPage,
          timeout: const Duration(seconds: 15),
        );
        if (!loaded) throw StateError('查单页面加载失败');
      }

      await WebViewOrderExecutor.ensureRuntimeInjected(
        web,
        scriptSource,
        scriptDigest: controller.scriptManager.activeDigest,
      );

      final res = await web
          .callAsyncJavaScript(
            functionBody: r'''
        if (!window.__GRUPAY_ADAPTER__ || typeof window.__GRUPAY_ADAPTER__.queryOrder !== 'function') {
          return { ok: false };
        }
        return await window.__GRUPAY_ADAPTER__.queryOrder({ tradeNo, amount });
      ''',
            arguments: {'tradeNo': order.tradeNo, 'amount': order.amount},
          )
          .timeout(const Duration(seconds: 6));
      final v = res?.value;
      if (v is! Map || v['ok'] == false || v['paid'] is! bool) {
        throw StateError('站点未返回有效查单结果');
      }
      return v['paid'] as bool;
    } finally {
      tab.endQuery();
      notifyListeners();
    }
  }

  @override
  void dispose() {
    _idleTimer?.cancel();
    _idleTimer = null;
    controller.removeListener(_syncWithController);
    super.dispose();
  }
}
