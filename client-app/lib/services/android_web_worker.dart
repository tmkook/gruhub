import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import '../ui/isolated_webview_page.dart';
import '../ui/theme.dart';
import 'browser_fingerprint.dart';
import 'web_session.dart';
import 'webview_order_executor.dart';

/// Entry for a private Android process. No WS, preferences or timers are started.
Future<void> runWebWorker({
  Future<void> Function(Map<String, dynamic>)? check,
}) async {
  WidgetsFlutterBinding.ensureInitialized();
  const channel = WebSession.worker;
  Future<void> done(Map<String, dynamic> result) =>
      channel.invokeMethod<void>('done', jsonEncode(result));
  try {
    final job = jsonDecode(
      (await channel.invokeMethod<String>('request'))!,
    ) as Map<String, dynamic>;
    if (check != null && job['action'] == 'check') {
      await check(job);
      await done({'ok': true});
    } else if (job['action'] == 'browser') {
      // 同一目录只能由一个 Android 进程持有，前台打开时在此引擎创建独立无头视图。
      channel.setMethodCallHandler((call) async {
        if (call.method != 'headless') throw UnsupportedError(call.method);
        final request =
            jsonDecode(call.arguments as String) as Map<String, dynamic>;
        if (request['id'] != job['id'] ||
            !{'create', 'query'}.contains(request['action'])) {
          throw StateError('会话或任务不匹配');
        }
        return jsonEncode(await WebViewOrderExecutor.execute(request));
      });
      final navigator = GlobalKey<NavigatorState>();
      runApp(
        MaterialApp(
          navigatorKey: navigator,
          theme: buildGruPayTheme(),
          home: const SizedBox.shrink(),
        ),
      );
      await WidgetsBinding.instance.endOfFrame;
      final rawDevices = job['devices'];
      final deviceProfiles = rawDevices is List
          ? rawDevices
                .whereType<Map>()
                .map((m) => DeviceProfile.fromJson(Map<String, dynamic>.from(m)))
                .toList(growable: false)
          : DeviceProfile.defaults;
      final rawFp = job['fingerprint'];
      final fp = rawFp is Map
          ? BrowserFingerprint.fromJson(Map<String, dynamic>.from(rawFp))
          : null;
      final route = MaterialPageRoute<bool>(
        builder: (_) => IsolatedWebViewPage(
          id: job['id'],
          script: job['script'],
          deviceProfile: DeviceProfile.fromJson(job['device']),
          fingerprint: fp,
          deviceProfiles: deviceProfiles,
          account: job['account'] == null
              ? null
              : LocalAccount.fromSyncMap(job['account']),
          onEvent: (event) async =>
              await channel.invokeMethod<String>('event', jsonEncode(event)) ==
              'true',
        ),
      );
      await navigator.currentState!.push(route);
      await route.completed;
      await done({'ok': true});
    } else {
      await done(await WebViewOrderExecutor.execute(job));
    }
  } catch (error) {
    await done({'error': error.toString()});
  }
}
