import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/models/client_models.dart';
import 'package:grupay_client/services/local_client_controller.dart';
import 'package:grupay_client/services/local_prefs_store.dart';
import 'package:grupay_client/services/ws_client_service.dart';

Future<void> until(bool Function() done, String step) async {
  for (var attempt = 0; attempt < 500; attempt++) {
    if (done()) return;
    await Future<void>.delayed(const Duration(milliseconds: 20));
  }
  fail('等待$step超时');
}

void main() {
  const port = int.fromEnvironment('LOCAL_CLIENT_PORT');
  if (port == 0) return;
  test('平台派单、客户端查单和签名支付通知', () async {
    final controller = LocalClientController(prefs: LocalPrefsStore.memory());
    final socket = WsClientService(controller)..attach();
    addTearDown(() {
      socket.dispose();
      controller.dispose();
    });
    await controller.init();
    controller.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async {
          expect(account.externalId, 'local-site');
          expect(amount, 1000);
          return const WebViewCreateResult(
            ok: true,
            tradeNo: 'FLUTTER-LOCAL',
            payUrl: 'https://example.test/flutter',
          );
        };
    controller.onQueryOrder = (order) async => order.tradeNo == 'FLUTTER-LOCAL';
    expect(
      await controller.signIn(
        endpoint: 'http://127.0.0.1:$port',
        username: 'tester',
        password: 'sample-test',
        deviceName: 'local-flutter',
      ),
      isTrue,
    );
    await until(
      () => controller.logs.any((l) => l.action == 'ws.hydrate'),
      '同步',
    );
    expect(controller.availableBalance, 1000);
    controller.saveLoggedInAccount(
      externalId: 'local-site',
      nickname: 'Local',
      balance: 0,
    );
    controller.setAccountAcceptStatus(
      controller.accounts.single.id,
      AcceptStatus.receiving,
    );
    controller.setDeviceReady(true);
    await until(() => controller.orders.isNotEmpty, '平台订单');
    final order = controller.orders.single;
    expect(order.orderNo, isNotEmpty);
    expect(controller.availableBalance, 0);
    await controller.queryOrderStatus(order.id);
    await until(
      () => controller.logs.any((l) => l.action == 'ws.in.order.paid.ack'),
      '支付确认',
    );
    await controller.retryNotifyServer(order.id);
    await until(
      () =>
          controller.logs
              .where((l) => l.action == 'ws.in.order.paid.ack')
              .length ==
          2,
      '重复通知确认',
    );
    await until(() => controller.totalTodayAmount == 1000, '设备统计同步');
    expect(controller.accounts.single.todayPaidCount, 1);
    expect(controller.accounts.single.totalAmount, 1000);
    expect(controller.availableBalance, 0);
  });
}
