import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/models/client_models.dart';
import 'package:grupay_client/services/local_client_controller.dart';
import 'package:grupay_client/services/local_prefs_store.dart';
import 'package:grupay_client/services/ws_client_service.dart';

Future<void> waitFor(bool Function() ready) async {
  for (var i = 0; i < 200; i++) {
    if (ready()) return;
    await Future<void>.delayed(const Duration(milliseconds: 15));
  }
  fail('等待 WS 同步超时');
}

void main() {
  test('客户端与 Bun 管理接口双向同步', () async {
    final server = await Process.start(
      'bun',
      ['src/index.ts'],
      workingDirectory: '../client-server',
      environment: {
        'DB_PATH': ':memory:',
        'PORT': '0',
        'API_KEY': 'test-key',
        'DEFAULT_USER_PASSWORD': 'test-pass',
        'DEFAULT_PRODUCT': 'douyin',
      },
    );
    addTearDown(() async {
      server.kill();
      await server.exitCode;
    });
    server.stderr.transform(utf8.decoder).listen(stderr.write);
    final startup = await server.stdout.transform(utf8.decoder).first;
    final base = RegExp(r'http://127\.0\.0\.1:\d+').firstMatch(startup)![0]!;
    final client = HttpClient();
    addTearDown(() => client.close(force: true));
    Future<dynamic> api(
      String path, [
      String method = 'GET',
      Map<String, dynamic>? body,
    ]) async {
      final req = await client.openUrl(method, Uri.parse('$base/api/$path'));
      req.headers.set('authorization', 'Bearer test-key');
      req.headers.contentType = ContentType.json;
      if (body != null) req.write(jsonEncode(body));
      final response = await req.close();
      final result = jsonDecode(await utf8.decoder.bind(response).join());
      expect(response.statusCode, 200, reason: '$path $result');
      return result;
    }

    final prefs = LocalPrefsStore.memory();
    final ctrl = LocalClientController(prefs: prefs);
    final ws = WsClientService(ctrl)..attach();
    addTearDown(() {
      ws.dispose();
      ctrl.dispose();
    });
    await ctrl.init();
    ctrl.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async => const WebViewCreateResult(
          ok: true,
          tradeNo: 'trade1',
          payUrl: 'https://example.test/pay',
        );
    ctrl.onQueryOrder = (order) async => order.tradeNo == 'trade1';
    expect(
      await ctrl.signIn(
        endpoint: base,
        username: 'admin',
        password: 'test-pass',
        deviceName: 'test',
      ),
      isTrue,
    );
    await waitFor(() => ctrl.logs.any((log) => log.action == 'ws.hydrate'));
    await api('device/${ctrl.deviceId}/send', 'POST', {
      'type': 'order.create.req',
      'data': {
        'req_id': 'invalid-amount',
        'order_no': 'bad',
        'amount': '100',
        'ptcode': 'wechat',
      },
    });
    await waitFor(
      () => ctrl.logs.any(
        (log) =>
            log.action == 'ws.out.order.create.ack' &&
            log.payload.contains('派单参数无效'),
      ),
    );
    expect(ctrl.orders, isEmpty);
    final previous = prefs.loadSession()!['token'];
    await ctrl.changePassword('test-pass', 'changed');
    expect(prefs.loadSession()!['token'], isNot(previous));
    await waitFor(
      () => ctrl.logs.where((log) => log.action == 'ws.hydrate').length == 2,
    );
    ctrl.saveLoggedInAccount(externalId: '42', nickname: 'Demo', balance: 0);
    final key = ctrl.accounts.single.id;
    final device = 'device/${ctrl.deviceId}';
    await waitFor(
      () => ctrl.logs.any((log) => log.message.contains('account.upsert')),
    );
    await api(device, 'PUT', {'name': 'renamed'});
    await waitFor(() => ctrl.deviceName == 'renamed');
    expect(prefs.loadSession()!['deviceName'], 'renamed');
    Future<void> recover() async {
      final result = await api('account/$key/test', 'POST');
      expect(result['data']['ok'], isTrue);
    }

    await recover();
    expect(ctrl.poolAvailableCount, 1);
    await waitFor(() => ctrl.accounts.single.todayOrderCount == 1);
    final accountMessage = ctrl.logs.firstWhere((l) => l.action == 'ws.out.account.upsert');
    expect(accountMessage.payload, isNot(contains('today_amount')));
    expect(accountMessage.payload, isNot(contains('total_amount')));
    final candidate = ctrl.orders.single;
    expect(
      await ctrl.dispatchOrMatchPool(
        amount: candidate.amount,
        channel: candidate.channel,
        accountKey: 'different-account',
        orderNo: 'WRONG',
      ),
      isNull,
    );
    expect(ctrl.poolAvailableCount, 1);
    await api('user/1/balance', 'POST', {'balance': 500});
    await api('account/$key', 'PUT', {'accept_status': 'ready'});
    await waitFor(() => ctrl.availableBalance == 500);
    await api(device, 'PUT', {'ready': true});
    await waitFor(() => ctrl.deviceReady);
    final callback = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    addTearDown(() => callback.close(force: true));
    final callbacks = <dynamic>[];
    callback.listen((req) async {
      callbacks.add(jsonDecode(await utf8.decoder.bind(req).join()));
      req.response.statusCode = callbacks.length == 1 ? 500 : 200;
      await req.response.close();
    });
    await api('order', 'POST', {
      'order_no': 'M001',
      'amount': 100,
      'ptcode': 'wechat',
      'notify_url': 'http://127.0.0.1:${callback.port}/notify',
    });
    await waitFor(() => ctrl.availableBalance == 400);
    expect((await api('ledger?kind=hold'))['total'], 1);
    await api(device, 'PUT', {'ready': false});
    await waitFor(() => !ctrl.deviceReady);
    expect((await api('order/M001/query', 'POST'))['data']['paid'], isTrue);
    await waitFor(
      () =>
          ctrl.orders.single.status == OrderRecordStatus.paid &&
          callbacks.isNotEmpty,
    );
    await waitFor(() => ctrl.totalTodayAmount == 100);
    expect(ctrl.accounts.single.todayAmount, 100);
    await api('order/M001/mark-paid', 'POST');
    expect(callbacks.length, 1);
    expect(ctrl.availableBalance, 400);
    expect((await api('ledger?kind=charge'))['total'], 1);
    await api('notify/retry', 'POST');
    expect(callbacks.length, 2);
    expect(callbacks.last['order_no'], 'M001');
    final paid = (await api('order/M001'))['data'];
    expect(paid['notify_count'], 2);
    expect(paid['notify_status'], 'success');
    await api('notify/retry', 'POST');
    expect(callbacks.length, 2);
    await api('order/M001/notify', 'POST');
    expect(callbacks.length, 3);
    await recover();
    final pool = ctrl.orders.firstWhere((o) => o.orderNo.isEmpty);
    await api('order/${pool.id}/mark-paid', 'POST');
    await waitFor(
      () => ctrl.orders.every((o) => o.status == OrderRecordStatus.paid),
    );
    await waitFor(() => ctrl.totalTodayAmount == 200);
    expect(ctrl.accounts.single.totalAmount, 200);
    expect((await api('order?limit=1&offset=1'))['total'], 2);
    await api('order/${pool.id}', 'DELETE');
    await waitFor(() => ctrl.orders.length == 1 && ctrl.totalTodayAmount == 100);
    expect(ctrl.accounts.single.todayOrderCount, 1);
    expect(ctrl.accounts.single.todayPaidCount, 1);
    expect(ctrl.accounts.single.totalAmount, 200);
    final deleted = <String>[];
    ctrl.onDeleteWebSession = (id) async {
      deleted.add(id);
    };
    final session = ctrl.webSessionId(key);
    await api('account/$key', 'DELETE');
    await waitFor(() => ctrl.accounts.isEmpty && ctrl.orders.isEmpty);
    await waitFor(() => deleted.isNotEmpty && ctrl.totalTodayAmount == 0);
    expect(deleted, [session]);
    expect((await api('order'))['total'], 0);
    ctrl.saveLoggedInAccount(externalId: '43', nickname: 'Local', balance: 0);
    ctrl.removeAccount(ctrl.accounts.single.id);
    await waitFor(() => ctrl.accounts.isEmpty);
    expect((await api('account'))['total'], 0);
    final beforeReset = prefs.loadSession()!;
    await api('user/1', 'PUT', {'status': 'disabled'});
    await waitFor(() => !ctrl.loggedIn);
    await api('user/1', 'PUT', {'status': 'active'});
    await api('user/1/reset-password', 'POST');
    await prefs.saveSession(beforeReset);
    final restored = LocalClientController(prefs: prefs);
    final restoredWs = WsClientService(restored)..attach();
    addTearDown(() {
      restoredWs.dispose();
      restored.dispose();
    });
    await restored.init();
    await waitFor(() => !restored.loggedIn);
    expect(prefs.loadSession(), isNull);
  });
}
