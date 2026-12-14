import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:path_provider/path_provider.dart';

/// Foreground and headless views share one persistent account store.
class WebSession {
  WebSession._(this.id, this.environment);

  static const _channel = MethodChannel('com.grupay.client/web_sessions');
  final String id;
  final WebViewEnvironment? environment;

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

  static Future<WebSession> open(String id) async {
    if (!_valid.hasMatch(id)) throw ArgumentError('无效浏览器会话标识');
    if (Platform.isWindows) {
      final dir = await _folder(id);
      await dir.create(recursive: true);
      return WebSession._(
        id,
        await WebViewEnvironment.create(
          settings: WebViewEnvironmentSettings(userDataFolder: dir.path),
        ),
      );
    }
    if (await _channel.invokeMethod<bool>('prepare', {'id': id}) != true) {
      throw UnsupportedError('当前 WebView 不支持独立会话');
    }
    return WebSession._(id, null);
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

  Future<void> dispose() async => environment?.dispose();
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
