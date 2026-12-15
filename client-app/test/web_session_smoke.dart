// Run in a native debug build with -t test/web_session_smoke.dart.
// Uses only inline HTML at an unresolvable test origin.
import 'dart:async';
import 'dart:io';

import 'package:flutter/widgets.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:grupay_client/services/web_session.dart';
import 'package:grupay_client/services/android_web_worker.dart';
import 'package:uuid/uuid.dart';

const url = 'https://session.invalid/';

Future<void> check(
  WebSession session,
  String expected,
  String local,
  String write, {
  bool foreground = false,
}) async {
  final ready = Completer<InAppWebViewController>();
  final data = InAppWebViewInitialData(
    data: '<html><body>local</body></html>',
    baseUrl: WebUri(url),
  );
  void loaded(InAppWebViewController web, WebUri? _) {
    if (!ready.isCompleted) ready.complete(web);
  }

  HeadlessInAppWebView? view;
  try {
    if (foreground) {
      runApp(
        Directionality(
          textDirection: TextDirection.ltr,
          child: InAppWebView(
            webViewEnvironment: session.environment,
            onPermissionRequest: WebSession.onPermissionRequest,
            initialSettings: session.settings('', interactive: true),
            initialData: data,
            onLoadStop: loaded,
          ),
        ),
      );
    } else {
      view = HeadlessInAppWebView(
        webViewEnvironment: session.environment,
        onPermissionRequest: WebSession.onPermissionRequest,
        initialSettings: session.settings(''),
        initialData: data,
        onLoadStop: loaded,
      );
      await view.run();
    }
    final web = await ready.future.timeout(const Duration(seconds: 12));
    final state = await web.evaluateJavascript(
      source:
          '''[document.cookie,localStorage.getItem('test') || ''].join('|')''',
    );
    if (state != '$expected|$local') {
      throw StateError(
        'Unexpected WebView data: $state, expected $expected|$local',
      );
    }
    if (write.isNotEmpty) {
      await web.evaluateJavascript(
        source:
            """document.cookie='id=$write; Secure; Path=/; Max-Age=3600';localStorage.setItem('test','$write');""",
      );
      final cookies = await session.cookies(url);
      if (!cookies.contains('id=$write')) {
        throw StateError('Cookie store mismatch: $cookies');
      }
      if (foreground) {
        // 保持前台页面打开，验证另一个无头视图能同时读取当前账号。
        await check(await WebSession.open(session.id), 'id=$write', write, '');
      }
    }
  } finally {
    if (foreground) {
      runApp(const SizedBox.shrink());
      await WidgetsBinding.instance.endOfFrame;
    }
    await view?.dispose();
    await session.dispose();
  }
}

@pragma('vm:entry-point')
Future<void> webSessionWorker() => runWebWorker(
  check: (job) async {
    await check(
      await WebSession.open(job['id']),
      job['expected'],
      job['local'],
      job['write'],
      foreground: job['foreground'] == true,
    );
  },
);

Future<void> testView(String id, String expected, String write) async {
  final cookie = expected.isEmpty ? '' : 'id=$expected';
  if (await WebSession.legacy) {
    final ui = write == 'A' || expected == 'A2';
    await WebSession.isolated({
      'foreground': ui,
      'id': id,
      'action': 'check',
      'expected': cookie,
      'local': expected,
      'write': write,
    }, event: ui ? (_) async => true : null);
  } else {
    await check(
      await WebSession.open(id),
      cookie,
      expected,
      write,
      foreground: write == 'A',
    );
  }
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SizedBox.shrink());
  await WidgetsBinding.instance.endOfFrame;
  try {
    final a = const Uuid().v4(), b = const Uuid().v4();
    await testView(a, '', 'A');
    await testView(b, '', 'B');
    await testView(a, 'A', 'A2');
    await testView(b, 'B', '');
    await testView(a, 'A2', '');
    await WebSession.delete(a);
    await testView(a, '', '');
    await testView(b, 'B', '');
    await WebSession.delete(a);
    await WebSession.delete(b);
    stdout.writeln(
      'PASS isolated A/B, same-account writeback, delete A, preserve B',
    );
    exit(0);
  } catch (e, trace) {
    stderr.writeln('$e\n$trace');
    exit(1);
  }
}
