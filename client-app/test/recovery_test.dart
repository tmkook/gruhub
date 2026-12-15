import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/models/client_models.dart';
import 'package:grupay_client/services/local_client_controller.dart';
import 'package:grupay_client/services/local_prefs_store.dart';
import 'package:grupay_client/services/web_session.dart';

Future<LocalClientController> login(LocalPrefsStore prefs) async {
  final c = LocalClientController(prefs: prefs);
  await c.init();
  await c.signIn(
    endpoint: 'http://localhost:8787',
    username: 'alice',
    password: 'test',
    deviceName: 'test',
  );
  c.saveLoggedInAccount(externalId: 'uid', nickname: 'test', balance: 0);
  return c;
}

LocalOrderRecord create(LocalClientController c) => c.recordOrderAttempt(
  accountId: c.accounts.single.id,
  amount: 100,
  channel: PayChannel.wechat,
  orderNo: 'M1',
  result: const WebViewCreateResult(
    ok: true,
    tradeNo: 'T1',
    payUrl: 'https://example.test',
  ),
)!;

void main() {
  testWidgets('支付通知丢失 ACK 后超时重试，成功回执保持幂等', (tester) async {
    final c = await login(LocalPrefsStore.memory());
    try {
      final o = create(c);
      var sent = 0;
      c.setConnectionState(online: true);
      c.onNotifyOrder = (_) async {
        sent++;
        return true;
      };
      c.markOrderPaid(o.id);
      await c.retryNotifyServer(o.id);
      expect(sent, 1);
      await tester.pump(const Duration(seconds: 10));
      expect(c.orders.single.notifyStatus, NotifyServerStatus.failed);
      await tester.pump(const Duration(seconds: 30));
      expect(sent, 2);
      c.markOrderNotifyResult(o.id, success: true);
      c.markOrderNotifyResult(o.id, success: false);
      await tester.pump(const Duration(seconds: 45));
      expect(sent, 2);
      expect(c.orders.single.notifyStatus, NotifyServerStatus.success);
    } finally {
      c.dispose();
    }
  });

  test('重启恢复已付任务，旧快照无法回退状态，明确删除后清理', () async {
    final dir = await Directory.systemTemp.createTemp('grupay-recovery-');
    addTearDown(() => dir.delete(recursive: true));
    LocalPrefsStore store() =>
        LocalPrefsStore(customPath: '${dir.path}/prefs.json');
    final c = await login(store());
    final order = create(c);
    c.markOrderPaid(order.id);
    await c.flush();
    c.dispose();
    final restored = LocalClientController(prefs: store());
    addTearDown(restored.dispose);
    await restored.init();
    expect(restored.orders.single.status, OrderRecordStatus.paid);
    final accounts = restored.accounts;
    expect(accounts.single.externalId, 'uid');
    var sent = 0;
    restored.onNotifyOrder = (_) async {
      sent++;
      return true;
    };
    restored.setConnectionState(online: true);
    restored.hydrateFromServer(
      accounts: accounts,
      orders: [order],
      accountsTotal: 1,
    );
    expect(restored.orders.single.status, OrderRecordStatus.paid);
    expect(sent, 1);
    restored.hydrateFromServer(
      accounts: accounts,
      orders: [],
      accountsTotal: 1,
      removedOrderKeys: {order.id},
    );
    expect(restored.orders, isEmpty);
    await restored.flush();
  });

  test('浏览期间后台查询不阻塞，离线过期单仅在确定未付后停止补查', () async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final o = create(c);
    final expired = LocalOrderRecord.fromSyncMap({
      ...o.toSyncMap(),
      'expires_at': 1,
      'status': 'expired',
    });
    var attempts = 0;
    c.onQueryOrder = (order) async {
      attempts++;
      return WebSession.serial(c.webSessionId(order.accountId), () async {
        if (attempts == 1) throw StateError('暂时不可用');
        return false;
      });
    };
    await c.browse(o.accountId, (_) async {
      c.hydrateFromServer(accounts: c.accounts, orders: [expired]);
      await Future<void>.delayed(Duration.zero);
      expect(attempts, 1);
      c.handleAppResumed();
      await Future<void>.delayed(Duration.zero);
      c.handleAppResumed();
      expect(attempts, 2);
    });
  });
}
