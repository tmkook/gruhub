import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_inappwebview_windows/flutter_inappwebview_windows.dart';
import 'package:flutter_test/flutter_test.dart';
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
    final nav = AccountHomeNavigation();
    final web = _Browser(WebUri('https://creator.example.com/'));
    final home = Uri.parse('https://www.example.com/');
    final pending = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    expect(web.url.toString(), home.toString());
    nav.finish(loaded: true);
    nav.started();
    nav.finish(loaded: true);
    expect(await pending, isTrue);
    expect(await nav.open(web, home), isTrue);
    expect(web.loads, 1);
  });

  test('抖音手机首页跳转后可识别，已在 /home 时不再加载根路径', () async {
    final nav = AccountHomeNavigation();
    final home = Uri.parse('https://www.douyin.com/');
    final web = _Browser(WebUri('https://other.example.com/'));
    final pending = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    nav.started();
    web.url = WebUri('https://www.douyin.com/home?from=mobile#top');
    nav.finish(loaded: true);
    expect(await pending, isTrue);
    expect(AccountHomeNavigation.matches(home, web.url), isTrue);
    expect(await nav.open(web, home), isTrue);
    web.url = WebUri('https://www.douyin.com/home/');
    expect(await nav.open(web, home), isTrue);
    expect(web.loads, 1);
    for (final url in [
      'https://douyin.com/',
      'https://m.douyin.com/home',
      'https://www.douyin.com/other/path?from=app#top',
      'https://creator.douyin.com/',
    ]) {
      web.url = WebUri(url);
      expect(AccountHomeNavigation.matches(home, web.url), isTrue);
      expect(await nav.open(web, home), isTrue);
      expect(web.loads, 1);
    }
    for (final url in [
      'https://notdouyin.com/home',
      'https://user@www.douyin.com/home',
      'https://www.douyin.com.evil.test/home',
      'http://www.douyin.com/home',
    ]) {
      expect(AccountHomeNavigation.matches(home, Uri.parse(url)), isFalse);
    }
    expect(
      AccountHomeNavigation.matches(home.resolve('/custom?x=1#id'), web.url),
      isTrue,
    );
  });

  test('首页主文档失败终止添加，拒绝其他站点', () async {
    final nav = AccountHomeNavigation();
    final web = _Browser(WebUri('https://creator.example.com/'));
    final home = Uri.parse('https://www.example.com/');
    final pending = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    nav.started();
    nav.finish(loaded: false);
    nav.finish(loaded: true);
    expect(await pending, isFalse);
    final retry = nav.open(web, home);
    await Future<void>.delayed(Duration.zero);
    expect(web.loads, 2);
    nav.started();
    nav.finish(loaded: true);
    expect(await retry, isTrue);
    expect(
      AccountHomeNavigation.matches(home, Uri.parse('https://www.example.com')),
      isTrue,
    );
    for (final url in [
      'https://creator.example.com/',
      'https://www.example.com.evil.test/',
      'http://www.example.com/',
    ]) {
      expect(AccountHomeNavigation.matches(home, Uri.parse(url)), isFalse);
    }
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
}
