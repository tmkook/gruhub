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

/// 模拟设备屏幕尺寸注入脚本；尺寸缺省时返回空串表示不做伪装。
String screenSpoofScript(int width, int height, double dpr) {
  if (width <= 0 || height <= 0) return '';
  return '''
      (() => {
        const w = $width, h = $height, dpr = $dpr;
        const define = (obj, prop, val) => {
          try { Object.defineProperty(obj, prop, { get: () => val, configurable: true }); } catch {}
        };
        if (window.screen) {
          define(window.screen, 'width', w);
          define(window.screen, 'height', h);
          define(window.screen, 'availWidth', w);
          define(window.screen, 'availHeight', h);
        }
        define(window, 'outerWidth', w);
        define(window, 'outerHeight', h);
        define(window, 'innerWidth', w);
        define(window, 'innerHeight', h);
        define(window, 'devicePixelRatio', dpr);
      })();
    ''';
}

/// 在当前浏览器等待账号识别首页，忽略上一页迟到的加载结束事件。
class AccountHomeNavigation {
  Completer<bool>? _pending;
  bool _started = false;
  bool _failed = false;

  static String homeDomain(Uri home) {
    final host = home.host.toLowerCase();
    if (host.endsWith('.douyin.com')) return 'douyin.com';
    return host;
  }

  static bool matches(Uri home, Uri? current) {
    if (current == null ||
        current.scheme != 'https' ||
        current.host.isEmpty ||
        current.userInfo.isNotEmpty) {
      return false;
    }
    final domain = homeDomain(home);
    final host = current.host.toLowerCase();
    return host == domain || host.endsWith('.$domain');
  }

  Future<bool> open(InAppWebViewController web, Uri home) async {
    final pending = _pending = Completer<bool>();
    _started = false;
    try {
      final current = await web.getUrl();
      if (pending.isCompleted) return false;
      if (!_failed && matches(home, current) && !await web.isLoading()) {
        return !pending.isCompleted;
      }
      if (pending.isCompleted) return false;
      await web.loadUrl(urlRequest: URLRequest(url: WebUri(home.toString())));
      return await pending.future;
    } finally {
      if (_pending == pending) _pending = null;
    }
  }

  void started() {
    _started = true;
    _failed = false;
  }

  void finish({required bool loaded}) {
    if (!loaded) _failed = true;
    final pending = _pending;
    if (pending == null || pending.isCompleted || (loaded && !_started)) return;
    pending.complete(loaded);
  }
}

/// Foreground and headless views share one persistent account store.
class WebSession {
  WebSession._(this.id, this.environment);

  static const _channel = MethodChannel('com.grupay.client/web_sessions');
  final String id;
  final WebViewEnvironment? environment;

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
    return Directory('${dir.path}/webview_partitions/acct_$id');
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

  static Future<WebSession> open(String id) async {
    if (!_valid.hasMatch(id)) throw ArgumentError('无效浏览器会话标识');
    if (Platform.isWindows) {
      final dir = await _folder(id);
      await dir.create(recursive: true);
      final environment = await WebViewEnvironment.create(
        settings: WebViewEnvironmentSettings(userDataFolder: dir.path),
      );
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
