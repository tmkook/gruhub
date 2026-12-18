import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart'
    show TargetPlatform, debugPrint, defaultTargetPlatform;
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_inappwebview_platform_interface/flutter_inappwebview_platform_interface.dart'
    show ChannelController, InternalChannelController;
import 'package:path_provider/path_provider.dart';

import 'browser_fingerprint.dart';

/// 专业指纹注入脚本（Client Hints / WebGL / Canvas / Audio / WebRTC / iframe 防逃逸）
String fingerprintSpoofScript(BrowserFingerprint fingerprint) =>
    FingerprintScriptBuilder.build(fingerprint);

/// 模拟设备注入脚本（屏幕尺寸、平台与触点数量）；
/// 通过原型链覆盖并伪装 Function.prototype.toString 为 [native code]，避免在实例上留自有属性痕迹；
/// 全部缺省时返回空串表示不做伪装。
String deviceSpoofScript({
  int screenWidth = 0,
  int screenHeight = 0,
  double dpr = 2.0,
  String platform = '',
  int maxTouchPoints = 0,
}) {
  final parts = <String>[
    if (screenWidth > 0 && screenHeight > 0)
      '''
        const w = $screenWidth, h = $screenHeight, dpr = $dpr;
        if (window.screen) {
          defineProto(window.screen, 'width', w);
          defineProto(window.screen, 'height', h);
          defineProto(window.screen, 'availWidth', w);
          defineProto(window.screen, 'availHeight', h);
        }
        defineOwn(window, 'outerWidth', w);
        defineOwn(window, 'outerHeight', h);
        defineOwn(window, 'innerWidth', w);
        defineOwn(window, 'innerHeight', h);
        defineOwn(window, 'devicePixelRatio', dpr);''',
    if (platform.isNotEmpty)
      'defineProto(navigator, \'platform\', ${jsonEncode(platform)});',
    if (maxTouchPoints > 0)
      "defineProto(navigator, 'maxTouchPoints', $maxTouchPoints);",
  ];
  if (parts.isEmpty) return '';
  return '''
      (() => {
        const nativeStrings = new WeakMap();
        const origToString = Function.prototype.toString;
        const maskedToString = function toString() {
          return nativeStrings.has(this) ? nativeStrings.get(this) : origToString.call(this);
        };
        nativeStrings.set(maskedToString, 'function toString() { [native code] }');
        try {
          Object.defineProperty(Function.prototype, 'toString', {
            value: maskedToString,
            writable: true,
            configurable: true,
          });
        } catch {}
        const makeGetter = (prop, val) => {
          const fn = function() { return val; };
          try { Object.defineProperty(fn, 'name', { value: 'get ' + prop, configurable: true }); } catch {}
          nativeStrings.set(fn, 'function get ' + prop + '() { [native code] }');
          return fn;
        };
        const defineProto = (obj, prop, val) => {
          if (!obj) return;
          const proto = Object.getPrototypeOf(obj) || obj;
          const target = Object.prototype.hasOwnProperty.call(proto, prop) ? proto : obj;
          const desc = Object.getOwnPropertyDescriptor(target, prop);
          if (desc && desc.configurable === false) return;
          try {
            Object.defineProperty(target, prop, {
              get: makeGetter(prop, val),
              enumerable: desc ? desc.enumerable : true,
              configurable: true,
            });
          } catch {}
        };
        const defineOwn = (obj, prop, val) => {
          if (!obj) return;
          const desc = Object.getOwnPropertyDescriptor(obj, prop);
          if (desc && desc.configurable === false) return;
          try {
            Object.defineProperty(obj, prop, {
              get: makeGetter(prop, val),
              enumerable: desc ? desc.enumerable : true,
              configurable: true,
            });
          } catch {}
        };
        ${parts.join('\n        ')}
      })();
    ''';
}

/// 后台/无头视图伪装成可见且有焦点，挂在 Document.prototype 上避免在 document 实例留自有属性。
const visibilitySpoofScript = '''
  (() => {
    const nativeStrings = new WeakMap();
    const origToString = Function.prototype.toString;
    const maskedToString = function toString() {
      return nativeStrings.has(this) ? nativeStrings.get(this) : origToString.call(this);
    };
    nativeStrings.set(maskedToString, 'function toString() { [native code] }');
    try {
      Object.defineProperty(Function.prototype, 'toString', {
        value: maskedToString,
        writable: true,
        configurable: true,
      });
    } catch {}
    const docProto = Object.getPrototypeOf(document) || document;
    const defineDocGetter = (prop, value) => {
      const target = Object.prototype.hasOwnProperty.call(docProto, prop) ? docProto : document;
      const desc = Object.getOwnPropertyDescriptor(target, prop);
      if (desc && desc.configurable === false) return;
      const fn = function() { return value; };
      try { Object.defineProperty(fn, 'name', { value: 'get ' + prop, configurable: true }); } catch {}
      nativeStrings.set(fn, 'function get ' + prop + '() { [native code] }');
      try {
        Object.defineProperty(target, prop, {
          get: fn,
          enumerable: desc ? desc.enumerable : true,
          configurable: true,
        });
      } catch {}
    };
    defineDocGetter('hidden', false);
    defineDocGetter('visibilityState', 'visible');
    defineDocGetter('webkitHidden', false);
    defineDocGetter('webkitVisibilityState', 'visible');
    const hasFocusFn = function hasFocus() { return true; };
    nativeStrings.set(hasFocusFn, 'function hasFocus() { [native code] }');
    try {
      const desc = Object.getOwnPropertyDescriptor(docProto, 'hasFocus');
      if (!desc || desc.configurable !== false) {
        Object.defineProperty(docProto, 'hasFocus', {
          value: hasFocusFn,
          writable: true,
          enumerable: desc ? desc.enumerable : true,
          configurable: true,
        });
      }
    } catch {}
    const notify = () => {
      try { document.dispatchEvent(new Event('visibilitychange')); } catch {}
      try { window.dispatchEvent(new Event('focus')); } catch {}
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', notify, { once: true });
    } else {
      notify();
    }
  })();
''';

/// 按脚本提供的页面入口导航，忽略上一页迟到的加载结束事件。
class AdapterNavigation {
  Completer<bool>? _pending;
  Uri? _target;
  bool _failed = false;

  /// 强匹配：同源且路径一致，忽略 query 与 fragment。
  /// 登录页常在其他子域或路径，不匹配时仍需导航到目标页。
  static bool matches(Uri target, Uri? current) {
    if (current == null ||
        current.scheme != 'https' ||
        current.host.isEmpty ||
        current.userInfo.isNotEmpty) {
      return false;
    }
    return current.origin == target.origin && _path(current) == _path(target);
  }

  static String _path(Uri uri) => uri.path.isEmpty ? '/' : uri.path;

  /// 同源且无凭证；站内路由可能改写路径，用于判断已离开上一页。
  static bool sameOrigin(Uri target, Uri? current) =>
      current != null &&
      current.scheme == 'https' &&
      current.host.isNotEmpty &&
      current.userInfo.isEmpty &&
      current.origin == target.origin;

  Future<bool> open(InAppWebViewController web, Uri target) async {
    final pending = _pending = Completer<bool>();
    _target = target;
    try {
      final current = await web.getUrl();
      if (pending.isCompleted) return false;
      if (!_failed && matches(target, current) && !await web.isLoading()) {
        return !pending.isCompleted;
      }
      if (pending.isCompleted) return false;
      await web.loadUrl(urlRequest: URLRequest(url: WebUri(target.toString())));
      return await pending.future;
    } finally {
      if (_pending == pending) _pending = null;
    }
  }

  /// 只认落到目标页的加载结束事件，上一页迟到的回调不能提前结束等待。
  void finish({required bool loaded, Uri? url}) {
    final pending = _pending;
    if (pending == null || pending.isCompleted) return;
    final target = _target;
    final stale = url != null && target != null && !matches(target, url);
    if (loaded) {
      if (stale || url == null) return;
      pending.complete(true);
      return;
    }
    _failed = true;
    if (stale) return;
    pending.complete(false);
  }

  /// 读取脚本暴露的页面入口与默认参数，未注入时先注入。
  static Future<Map<String, dynamic>?> config(
    InAppWebViewController web,
    String scriptSource,
  ) async {
    Future<Object?> read() => web.evaluateJavascript(
      source: 'window.__GRUPAY_ADAPTER__?.config ?? null',
    );
    var raw = await read();
    if (raw == null && scriptSource.trim().isNotEmpty) {
      await web.evaluateJavascript(source: scriptSource);
      raw = await read();
    }
    if (raw is! Map) return null;
    return raw.map((key, value) => MapEntry(key.toString(), value));
  }

  /// 解析脚本配置中的页面地址，只接受无凭证的 HTTPS 地址。
  static Uri? pageUrl(Map<String, dynamic>? config, String key) {
    final raw = config?[key]?.toString().trim() ?? '';
    final uri = Uri.tryParse(raw);
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty) {
      return null;
    }
    return uri;
  }
}

/// Foreground and headless views share one persistent account store.
class WebSession {
  WebSession._(this.id, this.environment);

  static const _channel = MethodChannel('com.grupay.client/web_sessions');
  final String id;
  final WebViewEnvironment? environment;

  // Windows 插件 0.6.0 在 onCreateWindow 返回 false 后会自行加载目标。
  static Future<bool> openPopup(InAppWebViewController web, WebUri? url) async {
    if (defaultTargetPlatform != TargetPlatform.windows &&
        url != null &&
        url.scheme == 'https' &&
        url.host.isNotEmpty &&
        url.userInfo.isEmpty) {
      await web.loadUrl(urlRequest: URLRequest(url: url));
    }
    return false;
  }

  // flutter_inappwebview_windows 0.6.0 会把空响应当作 Map 解析，导致进程退出。
  static Future<PermissionResponse> Function(
    InAppWebViewController,
    PermissionRequest,
  )?
  get onPermissionRequest {
    if (defaultTargetPlatform != TargetPlatform.windows) return null;
    return (_, _) async =>
        PermissionResponse(action: PermissionResponseAction.DENY);
  }

  static const worker = MethodChannel('com.grupay.client/web_worker');
  static final _tails = <String, Future<void>>{};
  static final _closing = <String, void Function()>{};

  static Future<T> serial<T>(String key, Future<T> Function() action) async {
    final previous = _tails[key];
    final done = Completer<void>();
    _tails[key] = done.future;
    try {
      if (previous != null) await previous;
      return await action();
    } finally {
      if (identical(_tails[key], done.future)) _tails.remove(key);
      done.complete();
    }
  }

  static Future<bool> get legacy async =>
      Platform.isAndroid && await _channel.invokeMethod<bool>('legacy') == true;

  static void closeBrowser(String id) => _closing[id]?.call();

  static Future<T> withBrowser<T>(
    String id,
    void Function() close,
    Future<T> Function() show,
  ) async {
    _closing[id] = close;
    try {
      return await show();
    } finally {
      _closing.remove(id);
    }
  }

  static Future<Map<String, dynamic>> isolated(
    Map<String, dynamic> job, {
    Future<bool> Function(Map<String, dynamic>)? event,
  }) async {
    final ui = event != null;
    final id = job['id'] as String;
    if (ui) {
      worker.setMethodCallHandler(
        (call) async => jsonEncode(
          await event(
            jsonDecode(call.arguments as String) as Map<String, dynamic>,
          ),
        ),
      );
    }
    try {
      final response = await worker.invokeMethod<String>('run', {
        'id': id,
        'ui': ui,
        'job': jsonEncode(job),
      });
      final result = jsonDecode(response!) as Map<String, dynamic>;
      if (result['error'] != null) throw StateError(result['error'] as String);
      return result;
    } finally {
      if (ui) worker.setMethodCallHandler(null);
    }
  }

  static final _valid = RegExp(
    r'^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$',
  );
  static Future<Directory> _folder(String id) async {
    final dir = await getApplicationSupportDirectory();
    final sep = Platform.pathSeparator;
    return Directory('${dir.path}${sep}webview_partitions${sep}acct_$id');
  }

  // Windows 0.6.0 误用工厂 ID 绑定通道，原生 dispose 按新环境 ID 注册。
  factory WebSession.windows(String id, WebViewEnvironment environment) {
    final platform = environment.platform;
    if (platform is! ChannelController) return WebSession._(id, environment);
    final controller = platform as ChannelController;
    final name =
        'com.pichillilorenzo/flutter_webview_environment_${environment.id}';
    if (controller.channel?.name != name) {
      controller.channel?.setMethodCallHandler(null);
      controller.channel = MethodChannel(name);
      controller.initMethodCallHandler();
    }
    return WebSession._(id, environment);
  }

  static Future<WebSession> open(
    String id, {
    BrowserFingerprint? fingerprint,
  }) async {
    if (!_valid.hasMatch(id)) throw ArgumentError('无效浏览器会话标识');
    if (Platform.isWindows) {
      final availableVersion = await WebViewEnvironment.getAvailableVersion();
      if (availableVersion == null || availableVersion.trim().isEmpty) {
        throw UnsupportedError(
          '未检测到 Microsoft Edge WebView2 运行时，请先安装 WebView2 Runtime 后重试',
        );
      }
      final dir = await _folder(id);
      await dir.create(recursive: true);
      final proxyArg = fingerprint?.proxy.toBrowserArg();
      WebViewEnvironment environment;
      if (proxyArg != null) {
        try {
          environment = await WebViewEnvironment.create(
            settings: WebViewEnvironmentSettings(
              userDataFolder: dir.path,
              additionalBrowserArguments: proxyArg,
            ),
          );
        } catch (e) {
          debugPrint('WebViewEnvironment 代理参数创建失败，降级重试：$e');
          environment = await WebViewEnvironment.create(
            settings: WebViewEnvironmentSettings(userDataFolder: dir.path),
          );
        }
      } else {
        // 默认不传 additionalBrowserArguments，规避 flutter_inappwebview_windows 0.6.0
        // 在 Win10 上解析附加参数或同目录进程参数不一致导致的原生崩溃
        environment = await WebViewEnvironment.create(
          settings: WebViewEnvironmentSettings(userDataFolder: dir.path),
        );
      }
      if (environment.id.trim().isEmpty) {
        throw StateError('WebView2 环境初始化返回空标识，请确认已安装 WebView2 Runtime');
      }
      return WebSession.windows(id, environment);
    }
    await _prepare(id);
    return WebSession._(id, null);
  }

  /// 平台未实现会话通道时抛出 UnsupportedError，而不是 MissingPluginException。
  static Future<void> _prepare(String id) async {
    try {
      if (await _channel.invokeMethod<bool>('prepare', {'id': id}) == true) {
        return;
      }
    } on MissingPluginException {
      // 当前平台没有实现独立会话桥接。
    } on PlatformException catch (e) {
      throw UnsupportedError(e.message ?? '当前 WebView 不支持独立会话');
    }
    throw UnsupportedError('当前 WebView 不支持独立会话');
  }

  static Future<void> delete(String id) async {
    if (!_valid.hasMatch(id)) throw ArgumentError('无效浏览器会话标识');
    for (var attempt = 0; ; attempt++) {
      try {
        if (Platform.isWindows) {
          final folder = await _folder(id);
          if (await folder.exists()) await folder.delete(recursive: true);
        } else if (await (await legacy ? worker : _channel).invokeMethod<bool>(
              'delete',
              {'id': id},
            ) !=
            true) {
          throw StateError('删除会话失败');
        }
        return;
      } catch (_) {
        if (attempt >= 5) rethrow;
        await Future<void>.delayed(Duration(milliseconds: 100 << attempt));
      }
    }
  }

  InAppWebViewSettings settings(
    String userAgent, {
    bool intercept = false,
    bool interactive = false,
  }) => _SessionSettings(id, userAgent, intercept, interactive);

  Future<List<String>> cookies(String url) async {
    if (environment != null) {
      final manager = CookieManager.instance(webViewEnvironment: environment);
      final items = await manager.getCookies(url: WebUri(url));
      return items.map((c) => '${c.name}=${c.value ?? ""}').toList();
    }
    return (await _channel.invokeListMethod<String>('cookies', {
      'id': id,
      'url': url,
    }))!;
  }

  Future<void> setCookie(
    String url,
    String domain,
    String name,
    String value,
  ) async {
    final ok = environment != null
        ? await CookieManager.instance(webViewEnvironment: environment)
              .setCookie(
                url: WebUri(url),
                name: name,
                value: value,
                domain: domain,
                path: '/',
                isSecure: true,
              )
        : await _channel.invokeMethod<bool>('setCookie', {
            'id': id,
            'url': url,
            'domain': domain,
            'name': name,
            'value': value,
          });
    if (ok != true) throw StateError('写入会话 Cookie 失败');
  }

  // 清理通道失败不能覆盖已完成的建单或查单结果。
  static Future<void> disposeResource(Future<void> Function()? release) async {
    if (release == null) return;
    try {
      await release();
    } on MissingPluginException {
      debugPrint('WebView 释放失败：原生通道不可用');
    } on PlatformException catch (error) {
      debugPrint('WebView 释放失败：${error.code}');
    }
  }

  late final Future<void> _disposal = disposeResource(environment?.dispose);

  Future<void> dispose() => _disposal;
}

class _SessionSettings extends InAppWebViewSettings {
  _SessionSettings(this.id, String ua, bool intercept, bool interactive)
    : super(
        userAgent: ua,
        javaScriptEnabled: true,
        domStorageEnabled: true,
        useShouldOverrideUrlLoading: intercept,
        supportMultipleWindows: interactive,
        allowFileAccess: false,
        allowContentAccess: false,
        mixedContentMode: MixedContentMode.MIXED_CONTENT_NEVER_ALLOW,
        sharedCookiesEnabled: false,
      );

  final String id;

  @override
  Map<String, dynamic> toMap() => super.toMap()..['grupaySession'] = id;
}
