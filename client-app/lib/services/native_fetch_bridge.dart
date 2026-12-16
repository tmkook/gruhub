import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import 'browser_fingerprint.dart';

/// 注入到浏览器的 Dart 原生 HTTP 桥接（window.nativeFetch）：
/// - 跨 Windows / macOS / Android 统一绕过浏览器 CORS 与 Forbidden Header（如 Referer / User-Agent）限制；
/// - 遇到非 http(s) 重定向（如 weixin:// / alipays://）自动停止并在 redirectUrl 中返回；
/// - 强制仅允许 HTTPS 且屏蔽私网/本机地址，避免 SSRF；
/// - 挂为 window 的不可枚举只读属性，不污染站点遍历。
class NativeFetchBridge {
  static const String handlerName = '__grupay_native_fetch__';
  static const int _maxRedirects = 5;
  static const int _maxBodyBytes = 2 * 1024 * 1024;
  static const Set<String> _allowedMethods = {
    'GET',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'HEAD',
  };

  /// 在 AT_DOCUMENT_START 注入主框架，向页面提供不可枚举的 window.nativeFetch(url, options)
  static const String injectionScript = r'''
(() => {
  if (typeof window.nativeFetch === 'function') return;
  const nativeFetch = async function nativeFetch(url, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const headers = {};
    if (opts.headers && typeof opts.headers === 'object') {
      if (typeof Headers !== 'undefined' && opts.headers instanceof Headers) {
        opts.headers.forEach((v, k) => { headers[String(k)] = String(v); });
      } else {
        for (const [k, v] of Object.entries(opts.headers)) {
          if (v !== undefined && v !== null) headers[String(k)] = String(v);
        }
      }
    }
    const bridge = window.flutter_inappwebview;
    if (!bridge || typeof bridge.callHandler !== 'function') {
      throw new Error('nativeFetch bridge unavailable');
    }
    const res = await bridge.callHandler('__grupay_native_fetch__', {
      url: String(url || ''),
      method: opts.method ? String(opts.method).toUpperCase() : 'GET',
      headers,
      body: opts.body == null ? null : String(opts.body),
      timeoutMs: typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 10000,
      followRedirects: opts.followRedirects !== false,
    });
    if (!res || typeof res !== 'object') {
      throw new Error('nativeFetch returned empty response');
    }
    if (res.error) {
      throw new Error(String(res.error));
    }
    const bodyText = typeof res.bodyText === 'string' ? res.bodyText : '';
    const status = Number(res.status || 0);
    return {
      ok: Boolean(res.ok),
      status,
      url: String(res.url || url || ''),
      redirectUrl: String(res.redirectUrl || ''),
      headers: (res.headers && typeof res.headers === 'object') ? res.headers : {},
      bodyText,
      async text() { return bodyText; },
      async json() { return JSON.parse(bodyText); },
    };
  };
  try {
    Object.defineProperty(window, 'nativeFetch', {
      value: nativeFetch,
      writable: false,
      configurable: false,
      enumerable: false,
    });
  } catch {
    window.nativeFetch = nativeFetch;
  }
})();
''';

  /// 为指定 WebView 注册 Dart 原生 HTTP 处理器
  static void attach(
    InAppWebViewController controller, {
    required String Function() userAgentProvider,
    ProxyConfig? Function()? proxyProvider,
  }) {
    controller.addJavaScriptHandler(
      handlerName: handlerName,
      callback: (args) async {
        final raw = args.isNotEmpty && args.first is Map
            ? Map<String, dynamic>.from(args.first as Map)
            : const <String, dynamic>{};
        return execute(
          raw,
          defaultUserAgent: userAgentProvider(),
          proxy: proxyProvider?.call(),
        );
      },
    );
  }

  /// 校验目标 URL 是否安全（仅允许公网 HTTPS，禁止私网/本机地址）
  static Uri validateHttpsUrl(String raw) {
    final trimmed = raw.trim();
    final uri = Uri.tryParse(trimmed);
    if (uri == null ||
        uri.scheme.toLowerCase() != 'https' ||
        uri.host.isEmpty ||
        uri.userInfo.isNotEmpty) {
      throw const FormatException('nativeFetch 仅允许有效的 HTTPS 地址');
    }
    if (_isPrivateOrLocalHost(uri.host)) {
      throw const FormatException('nativeFetch 禁止访问本机或内网地址');
    }
    return uri;
  }

  static bool _isPrivateOrLocalHost(String rawHost) {
    final host = rawHost.toLowerCase().replaceAll('[', '').replaceAll(']', '');
    if (host == 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local')) {
      return true;
    }
    final ip = InternetAddress.tryParse(host);
    if (ip == null) return false;
    if (ip.isLoopback || ip.isLinkLocal || ip.isMulticast) return true;
    if (ip.type == InternetAddressType.IPv4) {
      final b = ip.rawAddress;
      if (b[0] == 0 || b[0] == 10 || b[0] == 127) return true;
      if (b[0] == 169 && b[1] == 254) return true;
      if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;
      if (b[0] == 192 && b[1] == 168) return true;
      if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true;
    } else if (ip.type == InternetAddressType.IPv6) {
      final b = ip.rawAddress;
      if ((b[0] & 0xfe) == 0xfc) return true; // fc00::/7 ULA
      if (b[0] == 0xfe && (b[1] & 0xc0) == 0x80) return true; // fe80::/10
    }
    return false;
  }

  /// 执行原生 HTTP 请求，返回可序列化给 JS 的响应 Map
  static Future<Map<String, dynamic>> execute(
    Map<String, dynamic> request, {
    String defaultUserAgent = '',
    ProxyConfig? proxy,
  }) async {
    final client = HttpClient();
    try {
      var currentUri = validateHttpsUrl(request['url']?.toString() ?? '');
      var method = (request['method']?.toString() ?? 'GET')
          .trim()
          .toUpperCase();
      if (!_allowedMethods.contains(method)) {
        return {'error': '不支持的 HTTP 方法：$method'};
      }
      final rawTimeout = (request['timeoutMs'] as num?)?.toInt() ?? 10000;
      final timeout = Duration(milliseconds: rawTimeout.clamp(1000, 25000));
      final followRedirects = request['followRedirects'] != false;
      final rawHeaders = request['headers'];
      final headers = <String, String>{};
      if (rawHeaders is Map) {
        rawHeaders.forEach((k, v) {
          final key = k.toString().trim();
          if (key.isNotEmpty && v != null) {
            headers[key] = v.toString();
          }
        });
      }
      var body = request['body']?.toString();

      client.connectionTimeout = timeout;
      client.autoUncompress = true;
      if (proxy != null &&
          proxy.enabled &&
          proxy.host.trim().isNotEmpty &&
          proxy.port > 0 &&
          proxy.type == 'http') {
        final proxyHost = proxy.host.trim();
        final proxyPort = proxy.port;
        client.findProxy = (_) => 'PROXY $proxyHost:$proxyPort';
      }

      for (var hop = 0; hop <= _maxRedirects; hop++) {
        final req = await client.openUrl(method, currentUri).timeout(timeout);
        req.followRedirects = false;

        var hasUa = false;
        headers.forEach((k, v) {
          final lower = k.toLowerCase();
          if (lower == 'host' || lower == 'content-length') return;
          if (lower == 'user-agent') hasUa = true;
          req.headers.set(k, v);
        });
        if (!hasUa && defaultUserAgent.isNotEmpty) {
          req.headers.set(HttpHeaders.userAgentHeader, defaultUserAgent);
        }

        if (body != null &&
            body.isNotEmpty &&
            method != 'GET' &&
            method != 'HEAD') {
          final bytes = utf8.encode(body);
          req.headers.contentLength = bytes.length;
          req.add(bytes);
        }

        final resp = await req.close().timeout(timeout);
        final status = resp.statusCode;
        final respHeaders = <String, String>{};
        resp.headers.forEach((name, values) {
          respHeaders[name.toLowerCase()] = values.join(', ');
        });

        final location = resp.headers.value(HttpHeaders.locationHeader)?.trim();
        final isRedirect =
            status == 301 ||
            status == 302 ||
            status == 303 ||
            status == 307 ||
            status == 308;

        if (isRedirect && location != null && location.isNotEmpty) {
          final resolved = currentUri.resolve(location);
          final scheme = resolved.scheme.toLowerCase();
          // 遇到非 http(s) 协议（如 weixin:// / alipays://）或不跟随重定向时直接返回
          if (!followRedirects || (scheme != 'https' && scheme != 'http')) {
            await resp.drain<void>().catchError((_) {});
            return {
              'ok': status >= 200 && status < 400,
              'status': status,
              'url': currentUri.toString(),
              'redirectUrl': resolved.toString(),
              'headers': respHeaders,
              'bodyText': '',
            };
          }
          if (hop < _maxRedirects && scheme == 'https') {
            await resp.drain<void>().catchError((_) {});
            currentUri = validateHttpsUrl(resolved.toString());
            if (status == 301 || status == 302 || status == 303) {
              method = 'GET';
              body = null;
            }
            continue;
          }
        }

        final bodyText = await _readBodyText(resp, timeout);
        return {
          'ok': status >= 200 && status < 300,
          'status': status,
          'url': currentUri.toString(),
          'redirectUrl': '',
          'headers': respHeaders,
          'bodyText': bodyText,
        };
      }

      return {'error': 'nativeFetch 重定向次数过多'};
    } on TimeoutException {
      return {'error': 'nativeFetch 请求超时'};
    } on FormatException catch (e) {
      return {'error': e.message};
    } catch (e) {
      return {'error': 'nativeFetch 请求失败：$e'};
    } finally {
      client.close(force: true);
    }
  }

  static Future<String> _readBodyText(
    HttpClientResponse resp,
    Duration timeout,
  ) async {
    final chunks = <int>[];
    var total = 0;
    await for (final chunk in resp.timeout(timeout)) {
      final remaining = _maxBodyBytes - total;
      if (remaining <= 0) break;
      if (chunk.length <= remaining) {
        chunks.addAll(chunk);
        total += chunk.length;
      } else {
        chunks.addAll(chunk.sublist(0, remaining));
        total += remaining;
        break;
      }
    }
    return utf8.decode(chunks, allowMalformed: true);
  }
}
