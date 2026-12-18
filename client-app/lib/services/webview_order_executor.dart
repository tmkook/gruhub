import 'dart:async';
import 'dart:collection';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../models/client_models.dart';
import 'browser_fingerprint.dart';
import 'browser_task_manager.dart';
import 'local_client_controller.dart';
import 'native_fetch_bridge.dart';
import 'web_session.dart';

/// 统一浏览器建单与查单执行器：
/// - 主路径（Windows / macOS / 现代 Android）直接复用「任务」页中的常驻真实浏览器标签页（无 HeadlessInAppWebView）；
/// - 仅在极老 Android（WebSession.legacy 独立进程模式）下保留进程隔离回退路径。
class WebViewOrderExecutor {
  WebViewOrderExecutor(this.controller, {this.taskManager});

  final LocalClientController controller;
  final BrowserTaskManager? taskManager;

  void attach() {
    controller.onDeleteWebSession = (id) async {
      taskManager?.closeTab(id);
      await WebSession.delete(id);
    };
    controller.onCreateOrderInWebView = createOrder;
    controller.onQueryOrder = queryOrder;
  }

  static List<UserScript> _spoofScripts(
    LocalAccount acc, {
    BrowserFingerprint? fingerprint,
  }) {
    final spoof = fingerprint != null
        ? fingerprintSpoofScript(fingerprint)
        : deviceSpoofScript(
            screenWidth: acc.screenWidth,
            screenHeight: acc.screenHeight,
            dpr: acc.dpr,
            platform: acc.platform,
            maxTouchPoints: acc.maxTouchPoints,
          );
    return [
      if (spoof.isNotEmpty)
        UserScript(
          source: spoof,
          injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
          forMainFrameOnly: false,
        ),
      UserScript(
        source: visibilitySpoofScript,
        injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
        forMainFrameOnly: false,
      ),
    ];
  }

  static UnmodifiableListView<UserScript> _createScripts(
    LocalAccount acc,
    String scriptSource, {
    BrowserFingerprint? fingerprint,
  }) {
    return UnmodifiableListView<UserScript>([
      ..._spoofScripts(acc, fingerprint: fingerprint),
      UserScript(
        source: NativeFetchBridge.injectionScript,
        injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
        forMainFrameOnly: true,
      ),
      UserScript(
        source: scriptSource,
        injectionTime: UserScriptInjectionTime.AT_DOCUMENT_END,
        forMainFrameOnly: true,
      ),
    ]);
  }

  Future<WebViewCreateResult> createOrder({
    required LocalAccount account,
    required int amount,
    required PayChannel ptcode,
    required bool extractSchema,
    DateTime? deadline,
  }) async {
    final manager = taskManager;
    if (manager != null && !await WebSession.legacy) {
      return manager.createOrder(
        account: account,
        amount: amount,
        ptcode: ptcode,
        extractSchema: extractSchema,
        deadline: deadline,
      );
    }
    final result = await _executeLegacy(account, {
      'action': 'create',
      'amount': amount,
      'ptcode': ptcode.name,
      'extract': extractSchema,
      if (deadline != null) 'deadlineMs': deadline.millisecondsSinceEpoch,
    });
    return WebViewCreateResult.fromMap(result);
  }

  Future<bool> queryOrder(LocalOrderRecord order) async {
    if (order.tradeNo.trim().isEmpty) throw StateError('缺少交易号');
    final manager = taskManager;
    if (manager != null && !await WebSession.legacy) {
      return manager.queryOrder(order);
    }
    final acc = controller.accounts
        .where((a) => a.id == order.accountId)
        .firstOrNull;
    if (acc == null) throw StateError('查单账号不可用');
    final result = await _executeLegacy(acc, {
      'action': 'query',
      'tradeNo': order.tradeNo,
      'amount': order.amount,
    });
    if (result['paid'] is! bool) {
      throw StateError(result['reason']?.toString() ?? '查单未执行');
    }
    return result['paid'] as bool;
  }

  Future<Map<String, dynamic>> _executeLegacy(
    LocalAccount account,
    Map<String, dynamic> request,
  ) {
    final id = controller.webSessionId(account.id);
    final started = DateTime.now();
    final deadlineMs = (request['deadlineMs'] as num?)?.toInt();
    final fallbackDevice = controller.devices
        .where((d) => d.id == account.deviceId)
        .firstOrNull;
    final fp = controller.ensureFingerprint(id, fallbackDevice: fallbackDevice);

    Future<Map<String, dynamic>> run(bool legacy) async {
      final expired = deadlineMs != null
          ? DateTime.now().millisecondsSinceEpoch >= deadlineMs
          : DateTime.now().difference(started).inSeconds >= 8;
      if (controller.webSessionId(account.id) != id ||
          !controller.accounts.any((a) => a.id == account.id) ||
          expired) {
        return {'skipped': true, 'notStarted': true};
      }
      final job = {
        ...request,
        'id': id,
        'account': account.toSyncMap(),
        'fingerprint': fp.toJson(),
        'script': controller.scriptManager.activeSource,
      };
      if (legacy) return WebSession.isolated(job);
      return execute(job);
    }

    return WebSession.serial(id, () async {
      try {
        return await (await WebSession.legacy
            ? WebSession.serial('android-worker', () => run(true))
            : run(false));
      } catch (e) {
        return {'ok': false, 'reason': '浏览器任务异常：$e', 'local': true};
      }
    });
  }

  /// 仅用于 Android legacy 独立进程 worker 回退执行
  static Future<Map<String, dynamic>> execute(Map<String, dynamic> job) async {
    final account = LocalAccount.fromSyncMap(job['account']);
    final script = job['script'] as String;
    if (script.trim().isEmpty) throw StateError('未加载产品脚本');
    final rawFp = job['fingerprint'];
    final fp = rawFp is Map
        ? BrowserFingerprint.fromJson(Map<String, dynamic>.from(rawFp))
        : null;
    final session = await WebSession.open(job['id'], fingerprint: fp);
    try {
      if (job['action'] == 'query') {
        return {
          'paid': await _queryLegacy(
            session,
            account,
            script,
            job['tradeNo'],
            job['amount'],
            fingerprint: fp,
          ),
        };
      }
      final result = await _createLegacy(
        session,
        account,
        script,
        job['amount'],
        PayChannel.values.byName(job['ptcode']),
        job['extract'],
        deadlineMs: (job['deadlineMs'] as num?)?.toInt(),
        fingerprint: fp,
      );
      return result.toMap();
    } finally {
      await session.dispose();
    }
  }

  static Future<Uri?> _payUrl(
    InAppWebViewController web,
    String scriptSource,
  ) async => AdapterNavigation.pageUrl(
    await AdapterNavigation.config(web, scriptSource),
    'pay',
  );

  /// 确保当前页面已注入 window.nativeFetch 与最新版本的产品适配脚本（支持热更新即时生效）
  static Future<void> ensureRuntimeInjected(
    InAppWebViewController web,
    String scriptSource, {
    String? scriptDigest,
  }) async {
    final hasNative = await web.evaluateJavascript(
      source: "typeof window.nativeFetch === 'function'",
    );
    if (hasNative != true) {
      await web.evaluateJavascript(source: NativeFetchBridge.injectionScript);
    }
    if (scriptSource.trim().isEmpty) return;
    final digest = (scriptDigest != null && scriptDigest.isNotEmpty)
        ? scriptDigest
        : '${scriptSource.length}:${scriptSource.hashCode}';
    final currentDigest = await web.evaluateJavascript(
      source: 'window.__GRUPAY_ADAPTER__ ? (window.__GRUPAY_SCRIPT_DIGEST__ || "") : null',
    );
    if (currentDigest != digest) {
      await web.evaluateJavascript(source: scriptSource);
      await web.callAsyncJavaScript(
        functionBody: 'window.__GRUPAY_SCRIPT_DIGEST__ = digest;',
        arguments: {'digest': digest},
      );
    }
  }

  // 页面跳转会替换 JS 上下文。只重试就绪检查，不重放建单。
  static Future<WebViewCreateResult?> waitForOrderPage(
    InAppWebViewController web,
    String scriptSource, {
    String? scriptDigest,
  }) async {
    for (var i = 0; i <= 10; i++) {
      if (i > 0) await Future<void>.delayed(const Duration(milliseconds: 400));
      await ensureRuntimeInjected(
        web,
        scriptSource,
        scriptDigest: scriptDigest,
      );
      final ready = await web.evaluateJavascript(
        source: """
          (() => {
            const adapter = window.__GRUPAY_ADAPTER__;
            if (!adapter) return null;
            return Boolean(adapter.isReady?.() && adapter.createOrder);
          })()
        """,
      );
      if (ready == true) return null;
    }
    return const WebViewCreateResult(
      ok: false,
      localError: true,
      notStarted: true,
      reason: '充值页建单接口未就绪，请检查充值页是否加载完整',
    );
  }

  // 手动测试和自动派单共享同一条建单路径（收银台确认与 Schema 提取均由产品脚本通过 window.nativeFetch 完成）。
  static Future<WebViewCreateResult> createOnPage(
    InAppWebViewController web, {
    required int amount,
    required PayChannel ptcode,
    required bool extractSchema,
    int? deadlineMs,
  }) async {
    bool expired() => deadlineMs != null &&
        DateTime.now().millisecondsSinceEpoch >= deadlineMs;
    if (expired()) return _expiredBeforeCreate;
    // 派单超时后仍接收已开始的建单结果，由控制器处理迟到订单。
    var timedOut = false;
    return _executeOnPage(
      web,
      amount,
      ptcode,
      extractSchema,
      () => timedOut || expired(),
      () => timedOut,
    ).timeout(const Duration(seconds: 15), onTimeout: () {
      timedOut = true;
      return const WebViewCreateResult(
        ok: false,
        reason: '建单超时，请先核对站点订单',
        localError: true,
      );
    });
  }

  static const _expiredBeforeCreate = WebViewCreateResult(
    ok: false,
    localError: true,
    notStarted: true,
    reason: '建单前已超时，未发起站点下单',
  );

  static Future<WebViewCreateResult> _executeOnPage(
    InAppWebViewController web,
    int amount,
    PayChannel ptcode,
    bool extractSchema,
    bool Function() expired,
    bool Function() timedOut,
  ) async {
    final hasNative = await web.evaluateJavascript(
      source: "typeof window.nativeFetch === 'function'",
    );
    if (hasNative != true) {
      await web.evaluateJavascript(source: NativeFetchBridge.injectionScript);
    }

    if (expired()) return _expiredBeforeCreate;
    final res = await web.callAsyncJavaScript(
      functionBody: r'''
        const adapter = window.__GRUPAY_ADAPTER__;
        if (!adapter?.isReady?.() || typeof adapter.createOrder !== 'function') {
          return { ok: false, local: true, reason: '充值页建单接口未就绪' };
        }
        return await adapter.createOrder({price, ptcode, extractSchema});
      ''',
      arguments: {
        'price': amount,
        'ptcode': ptcode.name,
        'extractSchema': extractSchema,
      },
    );
    final v = res?.value;
    if (v is! Map) {
      return const WebViewCreateResult(
        ok: false,
        localError: true,
        reason: '未收到有效建单结果，请先核对站点订单',
      );
    }
    final tradeNo = v['orderId']?.toString().trim() ?? '';
    var payUrl = v['payUrl']?.toString() ?? '';
    var schemaUrl = v['schemaUrl']?.toString() ?? '';
    if (v['ok'] != true || tradeNo.isEmpty || payUrl.isEmpty) {
      final reason = v['reason']?.toString() ?? '建单结果缺少订单号或支付链接';
      if (v['local'] == true) {
        return WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: reason,
        );
      }
      if (v['code'] == 'UNSUPPORTED_PTCODE' && tradeNo.isEmpty) {
        return WebViewCreateResult(
          ok: false,
          reason: reason,
          unsupportedPtcode: true,
        );
      }
      final type = AccountAbnormalType.values.asNameMap()[v['abnormalType']];
      if (type == null || type == AccountAbnormalType.none) {
        final stage = tradeNo.isEmpty ? '建单结果未确认' : '已返回订单号，支付链接未就绪';
        return WebViewCreateResult(
          ok: false,
          localError: true,
          reason: '$stage：$reason，请先核对站点订单',
        );
      }
      return WebViewCreateResult(ok: false, reason: reason, abnormalType: type);
    }

    // 兜底：若脚本返回 needsConfirm: true（例如脚本未在 createOrder 内自动确认），
    // 在当前页直接调用 adapter.confirmOrder，绝不静默返回未确认的收银台地址。
    if (v['needsConfirm'] == true) {
      if (timedOut()) {
        return const WebViewCreateResult(
          ok: false,
          localError: true,
          reason: '收银台确认前已超时，请先核对站点订单',
        );
      }
      final confirmRes = await web.callAsyncJavaScript(
        functionBody: r'''
          const adapter = window.__GRUPAY_ADAPTER__;
          if (!adapter || typeof adapter.confirmOrder !== 'function') {
            return { ok: false, reason: '产品脚本未提供 confirmOrder 接口' };
          }
          return await adapter.confirmOrder({ cashdeskUrl, ptcode });
        ''',
        arguments: {'cashdeskUrl': payUrl, 'ptcode': ptcode.name},
      );
      final cv = confirmRes?.value;
      final confirmedUrl = cv is Map ? (cv['payUrl']?.toString() ?? '') : '';
      if (cv is! Map ||
          cv['ok'] != true ||
          confirmedUrl.isEmpty ||
          cv['needsConfirm'] == true) {
        final rawReason = cv is Map ? (cv['reason']?.toString() ?? '') : '';
        final reason = rawReason.isNotEmpty
            ? '收银台确认失败：$rawReason，请先核对站点订单'
            : '收银台未完成确认，请先核对站点订单';
        final type = cv is Map
            ? AccountAbnormalType.values.asNameMap()[cv['abnormalType']]
            : null;
        return WebViewCreateResult(
          ok: false,
          localError: type == null || type == AccountAbnormalType.none,
          abnormalType: type,
          reason: reason,
        );
      }
      payUrl = confirmedUrl;
      final confirmedSchema = cv['schemaUrl']?.toString() ?? '';
      if (confirmedSchema.isNotEmpty) {
        schemaUrl = confirmedSchema;
      }
    }

    return WebViewCreateResult(
      ok: true,
      tradeNo: tradeNo,
      payUrl: payUrl,
      schemaUrl: schemaUrl,
    );
  }

  static Future<WebViewCreateResult> _createLegacy(
    WebSession session,
    LocalAccount account,
    String scriptSource,
    int amount,
    PayChannel ptcode,
    bool extractSchema, {
    int? deadlineMs,
    BrowserFingerprint? fingerprint,
  }) async {
    bool isExpired() =>
        deadlineMs != null &&
        DateTime.now().millisecondsSinceEpoch >= deadlineMs;
    const preCreateTimeout = WebViewCreateResult(
      ok: false,
      reason: '单账号建单前已超时，未发起站点下单',
      localError: true,
      notStarted: true,
    );
    if (isExpired()) return preCreateTimeout;

    HeadlessInAppWebView? headless;
    InAppWebViewController? web;
    final opened = Completer<void>();
    final navigation = AdapterNavigation();
    var suppressNav = false;
    String? loadError;

    try {
      final ua = (fingerprint != null && fingerprint.userAgent.isNotEmpty)
          ? fingerprint.userAgent
          : account.userAgent;
      headless = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialUrlRequest: URLRequest(url: WebUri('about:blank')),
        initialUserScripts: _createScripts(
          account,
          scriptSource,
          fingerprint: fingerprint,
        ),
        initialSettings: session.settings(ua, intercept: true),
        onWebViewCreated: (c) {
          web = c;
          NativeFetchBridge.attach(
            c,
            userAgentProvider: () => ua,
            proxyProvider: () => fingerprint?.proxy,
          );
        },
        shouldOverrideUrlLoading: (c, action) async {
          final uri = action.request.url;
          if (uri == null) return NavigationActionPolicy.CANCEL;
          if (suppressNav) return NavigationActionPolicy.CANCEL;
          return NavigationActionPolicy.ALLOW;
        },
        onReceivedError: (c, request, error) {
          if (request.isForMainFrame != true) return;
          loadError ??= error.description;
          navigation.finish(loaded: false, url: request.url);
          if (!opened.isCompleted) opened.complete();
        },
        onLoadStop: (c, url) {
          navigation.finish(loaded: true, url: url);
          if (!opened.isCompleted) opened.complete();
        },
      );

      await headless.run();
      await opened.future.timeout(const Duration(seconds: 5), onTimeout: () {});
      if (isExpired()) return preCreateTimeout;
      if (web == null) {
        return const WebViewCreateResult(
          ok: false,
          reason: '浏览器初始化失败',
          localError: true,
          notStarted: true,
        );
      }

      final payPage = await _payUrl(web!, scriptSource);
      if (isExpired()) return preCreateTimeout;
      if (payPage == null) {
        return const WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: '产品脚本未提供充值页地址，请重新登录客户端',
        );
      }
      loadError = null;
      final loaded = await navigation
          .open(web!, payPage)
          .timeout(
            const Duration(seconds: 8),
            onTimeout: () {
              navigation.finish(loaded: false);
              return false;
            },
          );
      if (isExpired()) return preCreateTimeout;
      if (!loaded) {
        return WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: '充值页加载失败：${loadError ?? '超时'}，请检查站点登录状态',
        );
      }

      final failure = await waitForOrderPage(web!, scriptSource);
      if (isExpired()) return preCreateTimeout;
      if (failure != null) return failure;

      suppressNav = true;
      return await createOnPage(
        web!,
        amount: amount,
        ptcode: ptcode,
        extractSchema: extractSchema,
        deadlineMs: deadlineMs,
      );
    } catch (e) {
      return WebViewCreateResult(
        ok: false,
        reason: '建单异常：$e',
        localError: true,
      );
    } finally {
      await WebSession.disposeResource(headless?.dispose);
    }
  }

  static Future<bool> _queryLegacy(
    WebSession session,
    LocalAccount acc,
    String scriptSource,
    String tradeNo,
    int amount, {
    BrowserFingerprint? fingerprint,
  }) async {
    HeadlessInAppWebView? headless;
    InAppWebViewController? web;
    final opened = Completer<void>();
    final navigation = AdapterNavigation();

    try {
      final ua = (fingerprint != null && fingerprint.userAgent.isNotEmpty)
          ? fingerprint.userAgent
          : acc.userAgent;
      headless = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialUrlRequest: URLRequest(url: WebUri('about:blank')),
        initialSettings: session.settings(ua),
        initialUserScripts: UnmodifiableListView(
          _spoofScripts(acc, fingerprint: fingerprint),
        ),
        onWebViewCreated: (c) => web = c,
        onLoadStop: (c, url) {
          navigation.finish(loaded: true, url: url);
          if (!opened.isCompleted) opened.complete();
        },
      );
      await headless.run();
      await opened.future.timeout(
        const Duration(seconds: 12),
        onTimeout: () {},
      );
      if (web == null) throw StateError('查单页面不可用');

      final payPage = await _payUrl(web!, scriptSource);
      if (payPage == null) throw StateError('产品脚本未提供充值页地址');
      final loaded = await navigation
          .open(web!, payPage)
          .timeout(
            const Duration(seconds: 15),
            onTimeout: () {
              navigation.finish(loaded: false);
              return false;
            },
          );
      if (!loaded) throw StateError('查单页面加载失败');

      await web!.evaluateJavascript(source: scriptSource);
      final res = await web!
          .callAsyncJavaScript(
            functionBody: r'''
          if (!window.__GRUPAY_ADAPTER__ || typeof window.__GRUPAY_ADAPTER__.queryOrder !== 'function') {
            return { ok: false };
          }
          return await window.__GRUPAY_ADAPTER__.queryOrder({ tradeNo, amount });
        ''',
            arguments: {'tradeNo': tradeNo, 'amount': amount},
          )
          .timeout(const Duration(seconds: 6));
      final v = res?.value;
      if (v is! Map || v['ok'] == false || v['paid'] is! bool) {
        throw StateError('站点未返回有效查单结果');
      }
      return v['paid'] as bool;
    } finally {
      await WebSession.disposeResource(headless?.dispose);
    }
  }
}
