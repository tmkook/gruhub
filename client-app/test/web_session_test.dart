import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_inappwebview_windows/flutter_inappwebview_windows.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/models/client_models.dart';
import 'package:grupay_client/services/web_session.dart';

class _Controller extends Fake implements InAppWebViewController {}

class _Browser extends _Controller {
  _Browser(this.url);
  WebUri url;
  int loads = 0;

  @override
  Future<WebUri?> getUrl() async => url;

  @override
  Future<bool> isLoading() async => false;

  @override
  Future<void> loadUrl({
    required URLRequest urlRequest,
    Uri? iosAllowingReadAccessTo,
    WebUri? allowingReadAccessTo,
  }) async {
    loads++;
    url = urlRequest.url!;
  }
}

void main() {
  test('添加账号复用当前浏览器，等待首页加载完成，重试不刷新首页', () async {
    final nav = AdapterNavigation();
    final web = _Browser(WebUri('https://creator.example.com/'));
    final home = Uri.parse('https://www.example.com/');
    final pending = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    expect(web.url.toString(), home.toString());
    // 上一页迟到的加载结束事件不能提前结束等待。
    var settled = false;
    unawaited(pending.whenComplete(() => settled = true));
    nav.finish(loaded: true, url: Uri.parse('https://creator.example.com/'));
    await Future<void>.delayed(Duration.zero);
    expect(settled, isFalse);
    nav.finish(loaded: true, url: home);
    expect(await pending, isTrue);
    expect(await nav.open(web, home), isTrue);
    expect(web.loads, 1);
  });

  test('识别首页强匹配路径，query 与 fragment 不参与', () async {
    final nav = AdapterNavigation();
    final home = Uri.parse('https://www.douyin.com/');
    final web = _Browser(WebUri('https://other.example.com/'));
    final pending = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    web.url = WebUri('https://www.douyin.com/?from=mobile#top');
    nav.finish(loaded: true, url: web.url);
    expect(await pending, isTrue);
    expect(AdapterNavigation.matches(home, web.url), isTrue);
    expect(await nav.open(web, home), isTrue);
    web.url = WebUri('https://www.douyin.com/?recommend=1');
    expect(await nav.open(web, home), isTrue);
    expect(web.loads, 1);
    for (final url in [
      'https://notdouyin.com/',
      'https://user@www.douyin.com/',
      'https://www.douyin.com.evil.test/',
      'http://www.douyin.com/',
      'https://www.douyin.com/home',
      'https://www.douyin.com/other/path?from=app#top',
      'https://creator.douyin.com/',
      'https://m.douyin.com/',
      'https://douyin.com/',
    ]) {
      expect(AdapterNavigation.matches(home, Uri.parse(url)), isFalse);
    }
    expect(
      AdapterNavigation.matches(home.resolve('/?x=1#id'), web.url),
      isTrue,
    );
  });

  test('登录子域不算识别首页，必须导航到配置的首页后再识别', () async {
    final home = Uri.parse('https://www.douyin.com/');
    for (final url in [
      'https://creator.douyin.com/',
      'https://douyin.com/',
      'https://m.douyin.com/home',
    ]) {
      final nav = AdapterNavigation();
      final web = _Browser(WebUri(url));
      expect(AdapterNavigation.matches(home, web.url), isFalse);
      final pending = nav.open(web, home);
      await Future<void>.delayed(Duration.zero);
      expect(web.url.toString(), home.toString());
      expect(web.loads, 1);
      nav.finish(loaded: true, url: home);
      expect(await pending, isTrue);
    }
  });

  test('首页主文档失败终止添加，拒绝其他站点', () async {
    final nav = AdapterNavigation();
    final web = _Browser(WebUri('https://creator.example.com/'));
    final home = Uri.parse('https://www.example.com/');
    final pending = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    nav.finish(loaded: false);
    expect(await pending, isFalse);
    final retry = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    expect(web.loads, 2);
    nav.finish(loaded: true, url: home);
    expect(await retry, isTrue);
    expect(
      AdapterNavigation.matches(home, Uri.parse('https://www.example.com')),
      isTrue,
    );
    for (final url in [
      'https://creator.example.com/',
      'https://www.example.com.evil.test/',
      'http://www.example.com/',
    ]) {
      expect(AdapterNavigation.matches(home, Uri.parse(url)), isFalse);
    }
  });

  test('脚本页面入口只接受无凭证的 HTTPS 地址', () {
    expect(
      AdapterNavigation.pageUrl({
        'pay': 'https://www.douyin.com/pay',
      }, 'pay'),
      Uri.parse('https://www.douyin.com/pay'),
    );
    expect(AdapterNavigation.pageUrl({'pay': 'https://x.test/pay'}, 'home'), isNull);
    for (final raw in [
      'http://www.douyin.com/pay',
      'https://user@www.douyin.com/pay',
      'javascript:alert(1)',
      '',
    ]) {
      expect(AdapterNavigation.pageUrl({'pay': raw}, 'pay'), isNull);
    }
  });

  test('站内路由改写路径时仍判定为同源，跨站与伪协议不算', () {
    final target = Uri.parse('https://www.douyin.com/home');
    for (final url in [
      'https://www.douyin.com/',
      'https://www.douyin.com/discover?x=1',
      'https://www.douyin.com/home',
    ]) {
      expect(AdapterNavigation.sameOrigin(target, Uri.parse(url)), isTrue);
    }
    for (final url in [
      'https://creator.douyin.com/',
      'https://douyin.com.evil.test/home',
      'http://www.douyin.com/home',
      'https://user@www.douyin.com/home',
    ]) {
      expect(AdapterNavigation.sameOrigin(target, Uri.parse(url)), isFalse);
    }
    expect(AdapterNavigation.sameOrigin(target, null), isFalse);
  });

  testWidgets('Windows 并发创建 WebView2，逆序重复释放时每个环境只销毁一次', (tester) async {
    final messenger = tester.binding.defaultBinaryMessenger;
    const prefix = 'com.pichillilorenzo/flutter_webview_environment';
    final calls = <String>[];
    final created = <String>[];
    messenger.setMockMethodCallHandler(const MethodChannel(prefix), (
      call,
    ) async {
      expect(call.method, 'create');
      final id = call.arguments['id'] as String;
      created.add(id);
      messenger.setMockMethodCallHandler(MethodChannel('${prefix}_$id'), (
        call,
      ) async {
        expect(call.method, 'dispose');
        calls.add(id);
        return null;
      });
      return null;
    });
    final sessions = await Future.wait(
      List.generate(50, (i) async {
        final platform = await WindowsWebViewEnvironment.static().create();
        final env = WebViewEnvironment.fromPlatform(platform: platform);
        return WebSession.windows('account-$i', env);
      }),
    );
    for (final session in sessions.reversed) {
      await Future.wait([session.dispose(), session.dispose()]);
      await session.dispose();
    }
    expect(created.toSet(), hasLength(50));
    expect(calls, created.reversed.toList());
  });

  test('原生清理失败保留任务结果和原始错误', () async {
    Future<String> run({bool fail = false}) async {
      try {
        if (fail) throw StateError('查单未完成');
        return 'trade-1';
      } finally {
        await WebSession.disposeResource(() async {
          if (fail) throw PlatformException(code: 'closed');
          throw MissingPluginException();
        });
      }
    }

    expect(await run(), 'trade-1');
    await expectLater(run(fail: true), throwsStateError);
  });

  tearDown(() => debugDefaultTargetPlatformOverride = null);

  test('Windows 新窗口只由插件加载，其他平台只手动打开 HTTPS', () async {
    final web = _Browser(WebUri('https://example.test'));
    final target = WebUri('https://example.test/pay');
    debugDefaultTargetPlatformOverride = TargetPlatform.windows;
    expect(await WebSession.openPopup(web, target), isFalse);
    expect(web.loads, 0);
    debugDefaultTargetPlatformOverride = TargetPlatform.iOS;
    await WebSession.openPopup(web, WebUri('http://example.test'));
    expect(web.loads, 0);
    await WebSession.openPopup(web, target);
    expect(web.loads, 1);
  });

  test('Windows 抖音传感器权限请求返回原生可解析的拒绝响应', () async {
    debugDefaultTargetPlatformOverride = TargetPlatform.windows;
    final request = PermissionRequest.fromMap({
      'origin': 'https://live.douyin.com/',
      'resources': [5],
    })!;
    final response = await WebSession.onPermissionRequest!(
      _Controller(),
      request,
    );
    const codec = StandardMethodCodec();
    final result = codec.decodeEnvelope(
      codec.encodeSuccessEnvelope(response.toMap()),
    );
    expect(result, {'action': 0, 'resources': []});
  });

  test('其他平台保留原有网页权限处理', () {
    for (final platform in [
      TargetPlatform.android,
      TargetPlatform.macOS,
      TargetPlatform.iOS,
    ]) {
      debugDefaultTargetPlatformOverride = platform;
      expect(WebSession.onPermissionRequest, isNull);
    }
  });

  test('设备伪装按 UA 注入屏幕尺寸、平台与触点', () {
    expect(deviceSpoofScript(), '');
    final mac = deviceSpoofScript(platform: 'MacIntel');
    expect(mac, contains('defineProto(navigator, \'platform\', "MacIntel");'));
    expect(mac, isNot(contains('maxTouchPoints')));
    final android = deviceSpoofScript(
      screenWidth: 412,
      screenHeight: 915,
      dpr: 2.625,
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
    );
    expect(android, contains('const w = 412, h = 915, dpr = 2.625;'));
    expect(android, contains("defineProto(window.screen, 'width', w);"));
    expect(
      android,
      contains('defineProto(navigator, \'platform\', "Linux armv8l");'),
    );
    expect(android, contains("defineProto(navigator, 'maxTouchPoints', 5);"));
  });

  test('内置设备的平台与触点同 UA 一致，配置可持久化', () {
    final byId = {for (final p in DeviceProfile.defaults) p.id: p};
    expect(byId['builtin_system']!.platform, '');
    expect(byId['builtin_system']!.maxTouchPoints, 0);
    expect(byId['builtin_macbook']!.platform, 'MacIntel');
    expect(byId['builtin_macbook']!.maxTouchPoints, 0);
    expect(byId['builtin_windows']!.platform, 'Win32');
    expect(byId['builtin_android']!.platform, 'Linux armv8l');
    expect(byId['builtin_android']!.maxTouchPoints, 5);
    expect(byId['builtin_ios']!.platform, 'iPhone');
    expect(byId['builtin_ios']!.maxTouchPoints, 5);
    final saved = DeviceProfile.fromJson(byId['builtin_ios']!.toJson());
    expect(saved.platform, 'iPhone');
    expect(saved.maxTouchPoints, 5);
  });
}
