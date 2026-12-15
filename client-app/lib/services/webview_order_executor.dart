import 'dart:async';
import 'dart:collection';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../models/client_models.dart';
import 'local_client_controller.dart';
import 'web_session.dart';

/// 后台真实无头 WebView 执行器（负责 WS 建单、20 秒/手动查单、异常到期自动测试恢复）
class WebViewOrderExecutor {
  WebViewOrderExecutor(this.controller);

  final LocalClientController controller;

  void attach() {
    controller.onDeleteWebSession = WebSession.delete;
    controller.onCreateOrderInWebView = createOrder;
    controller.onQueryOrder = queryOrder;
  }

  static List<UserScript> _spoofScripts(LocalAccount acc) {
    final spoof = deviceSpoofScript(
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
        ),
      UserScript(
        source: visibilitySpoofScript,
        injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
      ),
    ];
  }

  static final List<UserScript> _visibleScripts = [
    UserScript(
      source: visibilitySpoofScript,
      injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
    ),
  ];

  static UnmodifiableListView<UserScript> _createScripts(
    LocalAccount acc,
    String scriptSource,
  ) {
    return UnmodifiableListView<UserScript>([
      ..._spoofScripts(acc),
      // 与前台一致，充值页跳转后在新文档中重新安装适配器。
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
  }) async {
    final result = await _execute(account, {
      'action': 'create',
      'amount': amount,
      'ptcode': ptcode.name,
      'extract': extractSchema,
    });
    return WebViewCreateResult.fromMap(result);
  }

  Future<bool> queryOrder(LocalOrderRecord order) async {
    if (order.tradeNo.trim().isEmpty) throw StateError('缺少交易号');
    final acc = controller.accounts
        .where((a) => a.id == order.accountId)
        .firstOrNull;
    if (acc == null) throw StateError('查单账号不可用');
    final result = await _execute(acc, {
      'action': 'query',
      'tradeNo': order.tradeNo,
      'amount': order.amount,
    });
    if (result['paid'] is! bool) {
      throw StateError(result['reason']?.toString() ?? '查单未执行');
    }
    return result['paid'] as bool;
  }

  Future<Map<String, dynamic>> _execute(
    LocalAccount account,
    Map<String, dynamic> request,
  ) {
    final id = controller.webSessionId(account.id);
    final started = DateTime.now();
    Future<Map<String, dynamic>> run(bool legacy) async {
      if (controller.webSessionId(account.id) != id ||
          !controller.accounts.any((a) => a.id == account.id) ||
          DateTime.now().difference(started).inSeconds >= 10) {
        return {'skipped': true};
      }
      final job = {
        ...request,
        'id': id,
        'account': account.toSyncMap(),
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

  static Future<Map<String, dynamic>> execute(Map<String, dynamic> job) async {
    final account = LocalAccount.fromSyncMap(job['account']);
    final script = job['script'] as String;
    if (script.trim().isEmpty) throw StateError('未加载产品脚本');
    final session = await WebSession.open(job['id']);
    try {
      if (job['action'] == 'query') {
        return {
          'paid': await _query(
            session,
            account,
            script,
            job['tradeNo'],
            job['amount'],
          ),
        };
      }
      final result = await _create(
        session,
        account,
        script,
        job['amount'],
        PayChannel.values.byName(job['ptcode']),
        job['extract'],
      );
      return result.toMap();
    } finally {
      await session.dispose();
    }
  }

  /// 充值页入口由脚本 config 提供，客户端不内置产品页面知识。
  static Future<Uri?> _payUrl(
    InAppWebViewController web,
    String scriptSource,
  ) async => AdapterNavigation.pageUrl(
    await AdapterNavigation.config(web, scriptSource),
    'pay',
  );

  static Future<WebViewCreateResult> _create(
    WebSession session,
    LocalAccount account,
    String scriptSource,
    int amount,
    PayChannel ptcode,
    bool extractSchema,
  ) async {
    HeadlessInAppWebView? headless;
    InAppWebViewController? web;
    final opened = Completer<void>();
    final navigation = AdapterNavigation();
    var suppressNav = false;
    String? loadError;

    try {
      headless = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialUrlRequest: URLRequest(url: WebUri('about:blank')),
        initialUserScripts: _createScripts(account, scriptSource),
        initialSettings: session.settings(account.userAgent, intercept: true),
        onWebViewCreated: (c) => web = c,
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
      // 空白页只用于注入脚本并读取产品页面入口。
      await opened.future.timeout(const Duration(seconds: 15), onTimeout: () {});
      if (web == null) {
        return const WebViewCreateResult(
          ok: false,
          reason: '无头浏览器初始化失败',
          localError: true,
          notStarted: true,
        );
      }

      final payPage = await _payUrl(web!, scriptSource);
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
          .timeout(const Duration(seconds: 20), onTimeout: () {
            navigation.finish(loaded: false);
            return false;
          });
      if (!loaded) {
        return WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: '充值页加载失败：${loadError ?? '超时'}，请检查站点登录状态',
        );
      }

      final failure = await waitForOrderPage(web!, scriptSource);
      if (failure != null) return failure;

      suppressNav = true;
      return await createOnPage(
        web!,
        amount: amount,
        ptcode: ptcode,
        extractSchema: extractSchema,
        userAgent: account.userAgent,
        referer: payPage.toString(),
        scriptSource: scriptSource,
        session: session,
      );
    } catch (e) {
      return WebViewCreateResult(
        ok: false,
        reason: '无头建单异常：$e',
        localError: true,
      );
    } finally {
      await WebSession.disposeResource(headless?.dispose);
    }
  }

  // 页面跳转会替换 JS 上下文。只重试就绪检查，不重放建单。
  static Future<WebViewCreateResult?> waitForOrderPage(
    InAppWebViewController web,
    String scriptSource,
  ) async {
    for (var i = 0; i <= 16; i++) {
      if (i > 0) await Future<void>.delayed(const Duration(milliseconds: 500));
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
      if (ready == null && i < 16) {
        await web.evaluateJavascript(source: scriptSource);
      }
    }
    return const WebViewCreateResult(
      ok: false,
      localError: true,
      notStarted: true,
      reason: '充值页建单接口未就绪，请检查充值页是否加载完整',
    );
  }

  // 手动测试和后台派单共享同一条建单、确认和链接提取路径。
  static Future<WebViewCreateResult> createOnPage(
    InAppWebViewController web, {
    required int amount,
    required PayChannel ptcode,
    required bool extractSchema,
    required String userAgent,
    required String referer,
    required String scriptSource,
    required WebSession session,
  }) async {
    final res = await web.callAsyncJavaScript(
      functionBody: r'''
        const adapter = window.__GRUPAY_ADAPTER__;
        if (!adapter?.isReady?.() || typeof adapter.createOrder !== 'function') {
          return { ok: false, local: true, reason: '充值页建单接口未就绪' };
        }
        return await adapter.createOrder({price, ptcode});
      ''',
      arguments: {'price': amount, 'ptcode': ptcode.name},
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
        // 脚本页面守卫：站点侧未发起建单，可安全改派。
        return WebViewCreateResult(
          ok: false,
          localError: true,
          notStarted: true,
          reason: reason,
        );
      }
      if (v['code'] == 'UNSUPPORTED_PTCODE' && tradeNo.isEmpty) {
        return WebViewCreateResult(ok: false, reason: reason, unsupportedPtcode: true);
      }
      return WebViewCreateResult(
        ok: false,
        reason: reason,
        abnormalType: AccountAbnormalType.values.asNameMap()[v['abnormalType']] ??
            AccountAbnormalType.risk,
      );
    }
    // 是否需要在收银台确认由脚本按渠道判断；收银台在 PC 上确认后返回二维码编码内容。
    if (v['needsConfirm'] == true) {
      final result = await _confirmOnCashdeskOrigin(
        cashdeskUrl: payUrl,
        ptcode: ptcode,
        scriptSource: scriptSource,
        userAgent: userAgent,
        session: session,
      );
      if (!result.ok) return result;
      payUrl = result.payUrl;
      schemaUrl = result.schemaUrl;
    }
    if (ptcode.usesConfirm && extractSchema && schemaUrl.isEmpty) {
      schemaUrl = await _extractSchemaFromPayUrl(
        payUrl,
        referer: referer,
        userAgent: userAgent,
        session: session,
      );
    }
    return WebViewCreateResult(
      ok: true,
      tradeNo: tradeNo,
      payUrl: payUrl,
      schemaUrl: schemaUrl,
    );
  }

  /// 当收银台位于独立域名时，在收银台同源无头 WebView 中执行脚本的 confirmOrder
  static Future<WebViewCreateResult> _confirmOnCashdeskOrigin({
    required String cashdeskUrl,
    required PayChannel ptcode,
    required String scriptSource,
    required String userAgent,
    required WebSession session,
  }) async {
    HeadlessInAppWebView? headless;
    InAppWebViewController? web;
    final loaded = Completer<void>();

    try {
      headless = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialUrlRequest: URLRequest(url: WebUri(cashdeskUrl)),
        initialSettings: session.settings(userAgent, intercept: true),
        initialUserScripts: UnmodifiableListView(_visibleScripts),
        shouldOverrideUrlLoading: (c, action) async {
          final scheme = action.request.url?.scheme.toLowerCase();
          // 只放行站点页面，weixin:// 等深链交回脚本提取，不交给系统外部应用。
          return scheme == 'https' || scheme == 'http'
              ? NavigationActionPolicy.ALLOW
              : NavigationActionPolicy.CANCEL;
        },
        onWebViewCreated: (c) => web = c,
        onLoadStop: (c, url) {
          if (!loaded.isCompleted) loaded.complete();
        },
      );
      await headless.run();
      await loaded.future.timeout(const Duration(seconds: 15));
      if (web == null) {
        return const WebViewCreateResult(
          ok: false,
          reason: '收银台无头页面初始化失败',
          localError: true,
        );
      }

      await web!.evaluateJavascript(source: scriptSource);
      final res = await web!.callAsyncJavaScript(
        functionBody: r'''
          if (!window.__GRUPAY_ADAPTER__ || typeof window.__GRUPAY_ADAPTER__.confirmOrder !== 'function') {
            return { ok: false, reason: '当前站点脚本未实现 confirmOrder' };
          }
          return await window.__GRUPAY_ADAPTER__.confirmOrder({ cashdeskUrl, ptcode });
        ''',
        arguments: {'cashdeskUrl': cashdeskUrl, 'ptcode': ptcode.name},
      );
      final v = res?.value;
      if (v is Map && v['ok'] == true) {
        return WebViewCreateResult(
          ok: true,
          payUrl: v['payUrl']?.toString() ?? '',
          schemaUrl: v['schemaUrl']?.toString() ?? '',
        );
      }
      final reason =
          (v is Map ? v['reason']?.toString() : null) ?? '收银台 confirm 失败';
      return WebViewCreateResult(ok: false, reason: reason);
    } catch (e) {
      return WebViewCreateResult(
        ok: false,
        reason: '收银台 confirm 异常：$e',
        localError: true,
      );
    } finally {
      await WebSession.disposeResource(headless?.dispose);
    }
  }

  static Future<String> _extractSchemaFromPayUrl(
    String payUrl, {
    required String referer,
    required String userAgent,
    required WebSession session,
  }) async {
    final trimmed = payUrl.trim();
    if (trimmed.isEmpty) return '';
    final lower = trimmed.toLowerCase();
    if (lower.startsWith('weixin://') ||
        lower.startsWith('alipay://') ||
        lower.startsWith('alipays://')) {
      return trimmed;
    }

    final completer = Completer<String>();
    HeadlessInAppWebView? headless;
    void finish(String val) {
      if (!completer.isCompleted) completer.complete(val);
    }

    try {
      headless = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialUrlRequest: URLRequest(
          url: WebUri(trimmed),
          headers: {'Referer': referer},
        ),
        initialSettings: session.settings(userAgent, intercept: true),
        initialUserScripts: UnmodifiableListView(_visibleScripts),
        shouldOverrideUrlLoading: (c, action) async {
          final raw = action.request.url?.toString() ?? '';
          final scheme = action.request.url?.scheme.toLowerCase() ?? '';
          if (scheme == 'weixin' || scheme == 'alipay' || scheme == 'alipays') {
            // 先让导航拦截结果返回原生端，再结束任务并释放视图。
            Timer.run(() => finish(raw));
            return NavigationActionPolicy.CANCEL;
          }
          return NavigationActionPolicy.ALLOW;
        },
        onLoadStop: (c, url) async {
          if (completer.isCompleted) return;
          try {
            final res = await c.evaluateJavascript(
              source: r'''
              (() => {
                const html = document.documentElement ? document.documentElement.innerHTML : '';
                const m = html.match(/(weixin:\/\/wap\/pay[^\s"'<>]+|alipays?:\/\/[^\s"'<>]+)/i);
                return m ? m[1] : '';
              })()
            ''',
            );
            final found = res?.toString().trim() ?? '';
            if (found.isNotEmpty) finish(found);
          } catch (_) {}
        },
      );
      await headless.run();
      return await completer.future.timeout(
        const Duration(seconds: 10),
        onTimeout: () => '',
      );
    } catch (_) {
      return '';
    } finally {
      await WebSession.disposeResource(headless?.dispose);
    }
  }

  static Future<bool> _query(
    WebSession session,
    LocalAccount acc,
    String scriptSource,
    String tradeNo,
    int amount,
  ) async {
    HeadlessInAppWebView? headless;
    InAppWebViewController? web;
    final opened = Completer<void>();
    final navigation = AdapterNavigation();

    try {
      headless = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialUrlRequest: URLRequest(url: WebUri('about:blank')),
        initialSettings: session.settings(acc.userAgent),
        initialUserScripts: UnmodifiableListView(_spoofScripts(acc)),
        onWebViewCreated: (c) => web = c,
        onLoadStop: (c, url) {
          navigation.finish(loaded: true, url: url);
          if (!opened.isCompleted) opened.complete();
        },
      );
      await headless.run();
      await opened.future.timeout(const Duration(seconds: 12), onTimeout: () {});
      if (web == null) throw StateError('查单页面不可用');

      final payPage = await _payUrl(web!, scriptSource);
      if (payPage == null) throw StateError('产品脚本未提供充值页地址');
      final loaded = await navigation
          .open(web!, payPage)
          .timeout(const Duration(seconds: 15), onTimeout: () {
            navigation.finish(loaded: false);
            return false;
          });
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
