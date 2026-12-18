import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:grupay_client/services/browser_fingerprint.dart';
import 'package:grupay_client/services/site_script_manager.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/main.dart';
import 'package:grupay_client/models/client_models.dart';
import 'package:grupay_client/services/local_client_controller.dart';
import 'package:grupay_client/services/local_prefs_store.dart';

void main() {
  test('草稿按设备和登录用户隔离，重启保留，只有成功添加才更新入口', () async {
    final prefs = LocalPrefsStore.memory();
    final first = LocalClientController(prefs: prefs);
    await first.init();
    await first.signIn(
      endpoint: 'http://localhost:8080',
      username: 'one',
      password: 'test',
      deviceName: 'desktop',
    );
    final device = first.devices.singleWhere((d) => d.id == 'builtin_android');
    final draft = await first.draftAccountId(device.id);
    final other = await first.draftAccountId(first.devices.first.id);
    final storage = first.webSessionId(draft);
    expect(draft, isNot(other));
    expect(first.webSessionId(other), isNot(storage));
    first.dispose();

    final ctrl = LocalClientController(prefs: prefs);
    addTearDown(ctrl.dispose);
    await ctrl.init();
    expect(await ctrl.draftAccountId(device.id), draft);
    expect(ctrl.webSessionId(draft), storage);
    bool save(String id) => ctrl.saveLoggedInAccount(
      newAccountId: id,
      device: device,
      externalId: '123',
      nickname: 'demo',
      balance: 0,
    );
    expect(save(draft), isTrue);
    expect(ctrl.webSessionId(ctrl.accounts.single.id), storage);
    final next = await ctrl.draftAccountId(device.id);
    expect(next, isNot(draft));
    expect(save(next), isFalse);
    expect(await ctrl.draftAccountId(device.id), next);
    expect(await ctrl.draftAccountId(ctrl.devices.first.id), other);
    await ctrl.logout();
    await ctrl.signIn(
      endpoint: 'http://localhost:8080',
      username: 'two',
      password: 'test',
      deviceName: 'desktop',
    );
    expect(await ctrl.draftAccountId(device.id), isNot(next));
    expect(ctrl.webSessionId(draft), isNot(storage));
  });

  test('支付渠道严格按协议解析', () {
    expect(PayChannel.values.map((e) => e.name), [
      'bank',
      'wechat',
      'alipay',
      'cashier',
      'card',
      'unionpay',
      'transfer',
      'crypto',
      'other',
      'wallet',
      'ecny',
    ]);
    for (final channel in PayChannel.values) {
      expect(PayChannel.parse(channel.name), channel);
    }
    expect(PayChannel.parse('wx'), isNull);
    expect(PayChannel.parse(null), isNull);
  });

  test('产品脚本只允许恢复匹配产品和摘要的源码', () {
    final cache = jsonEncode({
      'product': 'douyin',
      'source': 'original',
      'sha256': sha256.convert(utf8.encode('original')).toString(),
    });
    final manager = SiteScriptManager()..activeProduct = 'douyin';
    manager.loadFromJsonString(cache.replaceFirst('original', 'modified'));
    expect(manager.activeSource, isEmpty);
    manager.loadFromJsonString(cache);
    expect(manager.activeSource, 'original');
    manager.activeProduct = 'another';
    expect(manager.activeSource, isEmpty);
  });

  group('LocalClientController + LocalPrefsStore + WS Sync', () {
    test('two-state model separates acceptStatus from accountStatus and auto-recovery', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      await ctrl.init();

      final saved = ctrl.saveLoggedInAccount(
        externalId: '100001',
        nickname: '测试号1',
        balance: 0,
      );
      expect(saved, true);
      final acc = ctrl.accounts.first;
      expect(acc.acceptStatus, AcceptStatus.paused);
      expect(acc.accountStatus, AccountHealthStatus.normal);
      expect(ctrl.capacity.readyAccountCount, 0);

      ctrl.recordOrderAttempt(
        accountId: acc.id,
        amount: 100,
        channel: PayChannel.wechat,
        result: const WebViewCreateResult(
          ok: true,
          tradeNo: 'DY_TEST_1',
          payUrl: 'https://tp-pay.snssdk.com/cashdesk?id=1',
        ),
        isTest: true,
        enableAcceptOnSuccess: true,
      );
      expect(ctrl.accounts.first.acceptStatus, AcceptStatus.receiving);
      expect(ctrl.accounts.first.accountStatus, AccountHealthStatus.normal);
      expect(ctrl.capacity.readyAccountCount, 1);
      expect(ctrl.capacity.freeSlots, 1); // 默认冷却 0（不限）

      final failed = ctrl.recordOrderAttempt(
        accountId: acc.id,
        amount: 100,
        channel: PayChannel.wechat,
        result: const WebViewCreateResult(
          ok: false,
          reason: '操作频繁',
          abnormalType: AccountAbnormalType.frequent,
        ),
        recoverDelaySeconds: 0,
      );
      expect(failed, isNull);
      expect(ctrl.orders.length, 1);
      expect(ctrl.accounts.first.acceptStatus, AcceptStatus.receiving);
      expect(ctrl.accounts.first.accountStatus, AccountHealthStatus.abnormal);
      expect(ctrl.accounts.first.abnormalType, AccountAbnormalType.frequent);
      expect(ctrl.dueAutoRecoverAccounts.length, 1);

      ctrl.setAccountAcceptStatus(acc.id, AcceptStatus.paused);
      ctrl.recordOrderAttempt(
        accountId: acc.id,
        amount: 100,
        channel: PayChannel.wechat,
        result: const WebViewCreateResult(
          ok: true,
          tradeNo: 'DY_RECOVER_1',
          payUrl: 'https://tp-pay.snssdk.com/cashdesk?id=2',
        ),
        isTest: true,
      );
      expect(ctrl.accounts.first.accountStatus, AccountHealthStatus.normal);
      expect(ctrl.accounts.first.acceptStatus, AcceptStatus.paused);
      ctrl.dispose();
    });

    test('enforces daily and total account limits during dispatch', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      await ctrl.init();
      ctrl.updateConfig(
        const SchedulerConfig(minCooldownSeconds: 0, maxUnpaidPerAccount: 5),
      );
      ctrl.saveLoggedInAccount(
        externalId: '100002',
        nickname: '限额测试号',
        balance: 0,
      );
      final accId = ctrl.accounts.first.id;
      ctrl.setAccountAcceptStatus(accId, AcceptStatus.receiving);
      ctrl.updateAccountSettings(
        accountId: accId,
        rechargeTarget: '',
        dailyLimit: 1000,
        totalLimit: 1500,
      );

      expect(ctrl.pickAccountForDispatch(amount: 600), isNotNull);
      final ord = ctrl.recordOrderAttempt(
        accountId: accId,
        amount: 600,
        channel: PayChannel.alipay,
        result: const WebViewCreateResult(
          ok: true,
          tradeNo: 'DY_LIM_1',
          payUrl: 'https://mclient.alipay.com/pay',
        ),
      );
      ctrl.markOrderPaid(ord!.id);
      expect(ctrl.accounts.first.todayAmount, 0);
      expect(ctrl.accounts.first.totalAmount, 0);
      expect(ctrl.accounts.first.todayOrderCount, 0);
      expect(ctrl.totalTodayAmount, 0);
      void sync(int amount, int count, {int? total}) {
        ctrl.applyStatsSnapshot({
          'device_stats': {'today_amount': amount + 100, 'yesterday_amount': 40},
          'accounts': [
            {
              'account_key': accId,
              'today_amount': amount,
              'today_order_count': count,
              'today_paid_count': count,
              'yesterday_amount': 25,
              'yesterday_order_count': 2,
              'yesterday_paid_count': 1,
              'total_amount': total ?? amount,
            },
          ],
        });
      }

      sync(600, 1);
      sync(600, 1);
      expect(ctrl.totalTodayAmount, 700);
      expect(ctrl.totalYesterdayAmount, 40);
      expect(ctrl.accounts.first.todayPaidCount, 1);
      expect(ctrl.accounts.first.yesterdayOrderCount, 2);
      expect(ctrl.accounts.first.todayAmount, 600);
      expect(ctrl.accounts.first.totalAmount, 600);

      expect(ctrl.pickAccountForDispatch(amount: 500), isNull);
      expect(ctrl.pickAccountForDispatch(amount: 400), isNotNull);

      final ord2 = ctrl.recordOrderAttempt(
        accountId: accId,
        amount: 400,
        channel: PayChannel.alipay,
        result: const WebViewCreateResult(
          ok: true,
          tradeNo: 'DY_LIM_2',
          payUrl: 'https://mclient.alipay.com/pay2',
        ),
      );
      ctrl.markOrderPaid(ord2!.id);
      expect(ctrl.accounts.first.todayAmount, 600);
      sync(1000, 2);
      expect(ctrl.accounts.first.isDailyLimitReached, true);
      expect(ctrl.capacity.readyAccountCount, 0);
      expect(
        () => ctrl.applyStatsSnapshot({
          'device_stats': {'today_amount': 0, 'yesterday_amount': 1000},
          'accounts': [{'account_key': accId, 'today_amount': 0}],
        }),
        throwsA(isA<TypeError>()),
      );
      expect(ctrl.totalTodayAmount, 1100);
      expect(ctrl.accounts.first.todayAmount, 1000);
      sync(0, 0, total: 1000);
      expect(ctrl.pickAccountForDispatch(amount: 500), isNotNull);
      expect(ctrl.pickAccountForDispatch(amount: 501), isNull);
      ctrl.dispose();
    });

    test('dispatches higher weight account first and testRecoverAccount puts order in pool', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      await ctrl.init();
      ctrl.updateConfig(
        const SchedulerConfig(minCooldownSeconds: 0, maxUnpaidPerAccount: 5),
      );
      ctrl.onCreateOrderInWebView =
          ({
            required account,
            required amount,
            required ptcode,
            required extractSchema,
            deadline,
          }) async => WebViewCreateResult(
            ok: true,
            tradeNo: 'TEST_${account.externalId}',
            payUrl: 'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?id=1',
          );

      ctrl.saveLoggedInAccount(
        externalId: 'low_1',
        nickname: '低权重号',
        balance: 0,
      );
      ctrl.saveLoggedInAccount(
        externalId: 'high_1',
        nickname: '高权重号',
        balance: 0,
      );
      final highAcc = ctrl.accounts.firstWhere((a) => a.externalId == 'high_1');
      final lowAcc = ctrl.accounts.firstWhere((a) => a.externalId == 'low_1');

      ctrl.updateAccountSettings(
        accountId: highAcc.id,
        rechargeTarget: '',
        dailyLimit: 0,
        totalLimit: 0,
        weight: 300,
      );
      ctrl.updateAccountSettings(
        accountId: lowAcc.id,
        rechargeTarget: '',
        dailyLimit: 0,
        totalLimit: 0,
        weight: 50,
      );

      expect(await ctrl.testRecoverAccount(lowAcc.id), true);
      expect(await ctrl.testRecoverAccount(highAcc.id), true);
      expect(ctrl.poolAvailableCount, 2);

      final picked = ctrl.pickAccountForDispatch(amount: 100);
      expect(picked?.id, highAcc.id);
      ctrl.dispose();
    });

    test('pool-first dispatch matches existing unexpired order before creating new one', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      await ctrl.init();
      expect(ctrl.devices.map((d) => d.id), contains('builtin_pwa'));
      ctrl.updateConfig(
        const SchedulerConfig(minCooldownSeconds: 0, maxUnpaidPerAccount: 3),
      );

      final iosDevice = ctrl.devices.firstWhere((p) => p.id == 'builtin_ios');
      ctrl.saveLoggedInAccount(
        device: iosDevice,
        externalId: '100003',
        nickname: '测试号',
        balance: 0,
      );
      final acc = ctrl.accounts.first;
      expect(acc.deviceName, iosDevice.name);
      expect(acc.screenWidth, 390);
      expect(acc.screenHeight, 844);

      ctrl.recordOrderAttempt(
        accountId: acc.id,
        amount: 100,
        channel: PayChannel.wechat,
        result: const WebViewCreateResult(
          ok: true,
          tradeNo: 'POOL_ORD_1',
          payUrl: 'https://tp-pay.snssdk.com/cashdesk?id=1',
        ),
        isTest: true,
        enableAcceptOnSuccess: true,
      );
      expect(ctrl.poolAvailableCount, 1);

      ctrl.onCreateOrderInWebView =
          ({
            required account,
            required amount,
            required ptcode,
            required extractSchema,
            deadline,
          }) async => const WebViewCreateResult(
            ok: true,
            tradeNo: 'DY_REAL_2',
            payUrl: 'https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?id=2',
          );

      final r1 = await ctrl.dispatchOrMatchPool(
        amount: 100,
        channel: PayChannel.wechat,
        orderNo: 'MCH_001',
      );
      expect(r1, isNotNull);
      expect(r1!.fromPool, true);
      expect(r1.order.tradeNo, 'POOL_ORD_1');
      expect(ctrl.poolAvailableCount, 0);

      final r2 = await ctrl.dispatchOrMatchPool(
        amount: 100,
        channel: PayChannel.wechat,
        orderNo: 'MCH_002',
      );
      expect(r2, isNotNull);
      expect(r2!.fromPool, false);
      expect(r2.order.tradeNo, 'DY_REAL_2');
      expect(ctrl.orders.length, 2);
      ctrl.dispose();
    });

    test('persists local prefs in JSON and syncs accounts/orders via WS hooks + server hydration', () async {
      final tmpDir = await Directory.systemTemp.createTemp(
        'grupay_prefs_test_',
      );
      final prefsPath = '${tmpDir.path}/client_prefs.json';
      try {
        final ctrl1 = LocalClientController(
          prefs: LocalPrefsStore(customPath: prefsPath),
        );
        await ctrl1.init();

        final syncedAccounts = <Map<String, dynamic>>[];
        final syncedOrders = <Map<String, dynamic>>[];
        final deletedAccountKeys = <String>[];
        ctrl1.onAccountUpsert = (a) => syncedAccounts.add(a.toSyncMap());
        ctrl1.onOrderUpsert = (o) => syncedOrders.add(o.toSyncMap());
        ctrl1.onAccountDelete = deletedAccountKeys.add;

        final fingerprint = FingerprintGenerator.generate(
          ctrl1.devices.firstWhere((d) => d.id == 'builtin_pwa'),
          seed: 42,
        ).copyWith(
          profileName: 'iPhone 16 Pro',
          userAgent: 'TestUA/1.0',
          screenWidth: 402,
          screenHeight: 874,
        );
        ctrl1.updateConfig(
          const SchedulerConfig(
            minCooldownSeconds: 45,
            maxUnpaidPerAccount: 5,
            accountRecoverHours: 12,
          ),
        );
        ctrl1.saveLoggedInAccount(
          fingerprint: fingerprint,
          externalId: '88880001',
          nickname: '云同步账号',
          balance: 0,
        );
        final accId = ctrl1.accounts.first.id;
        ctrl1.updateAccountSettings(
          accountId: accId,
          rechargeTarget: 'dy_target_1',
          dailyLimit: 50000,
          totalLimit: 500000,
          weight: 220,
        );
        ctrl1.recordOrderAttempt(
          accountId: accId,
          amount: 2000,
          channel: PayChannel.wechat,
          result: const WebViewCreateResult(
            ok: true,
            tradeNo: 'DY_SYNC_1',
            payUrl: 'https://wx.tenpay.com/pay/1',
            schemaUrl: 'weixin://wap/pay?prepayid=1',
          ),
          isTest: true,
          enableAcceptOnSuccess: true,
        );
        expect(syncedAccounts.isNotEmpty, true);
        expect(syncedOrders.length, 1);
        final lastAccSnapshot = syncedAccounts.last;
        final lastOrdSnapshot = syncedOrders.last;

        final savedDeviceId = ctrl1.deviceId;
        await ctrl1.flush();
        ctrl1.dispose();

        // Restart client: local prefs restored from JSON, accounts/orders hydrated from server.welcome
        final ctrl2 = LocalClientController(
          prefs: LocalPrefsStore(customPath: prefsPath),
        );
        await ctrl2.init();
        expect(ctrl2.deviceId, savedDeviceId);
        final restored = ctrl2.savedFingerprint(ctrl2.webSessionId(accId));
        expect(restored?.profileName, 'iPhone 16 Pro');
        expect(restored?.standalone, isTrue);
        expect(restored?.userAgent, 'TestUA/1.0');
        expect(ctrl2.config.minCooldownSeconds, 45);
        expect(ctrl2.accounts.isEmpty, true);

        ctrl2.hydrateFromServer(
          accounts: [LocalAccount.fromSyncMap(lastAccSnapshot)],
          orders: [LocalOrderRecord.fromSyncMap(lastOrdSnapshot)],
        );
        expect(ctrl2.accounts.length, 1);
        final loadedAcc = ctrl2.accounts.first;
        expect(loadedAcc.nickname, '云同步账号');
        expect(loadedAcc.weight, 220);
        expect(loadedAcc.acceptStatus, AcceptStatus.receiving);
        expect(loadedAcc.rechargeTarget, 'dy_target_1');
        expect(loadedAcc.dailyLimit, 50000);
        expect(loadedAcc.totalLimit, 500000);
        expect(ctrl2.orders.length, 1);
        expect(ctrl2.orders.first.tradeNo, 'DY_SYNC_1');
        expect(ctrl2.orders.first.schemaUrl, 'weixin://wap/pay?prepayid=1');

        // Remote weight push via account.sync
        ctrl2.applyRemoteAccount(loadedAcc.copyWith(weight: 999));
        expect(ctrl2.accounts.first.weight, 999);

        // Delete triggers onAccountDelete
        final removed = <String>[];
        ctrl2.onDeleteWebSession = (id) async {
          removed.add(id);
        };
        ctrl2.confirmAccount(loadedAcc.id);
        ctrl2.onAccountDelete = deletedAccountKeys.add;
        ctrl2.removeAccount(loadedAcc.id);
        expect(deletedAccountKeys, [loadedAcc.id]);
        expect(ctrl2.accounts, isNotEmpty);
        ctrl2.hydrateFromServer(accounts: [], orders: [], accountsTotal: 1);
        await ctrl2.flush();
        expect(removed, isEmpty);
        ctrl2.hydrateFromServer(accounts: [], orders: [], accountsTotal: 0);
        await ctrl2.flush();
        expect(removed, [ctrl2.webSessionId(loadedAcc.id)]);
        await ctrl2.flush();
        ctrl2.dispose();
      } finally {
        if (tmpDir.existsSync()) {
          tmpDir.deleteSync(recursive: true);
        }
      }
    });

    test('updateAccountDevice switches device profile and blocks duplicates', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      addTearDown(ctrl.dispose);
      await ctrl.init();

      final synced = <LocalAccount>[];
      ctrl.onAccountUpsert = synced.add;

      final mac = ctrl.devices.firstWhere((d) => d.id == 'builtin_macbook');
      final ios = ctrl.devices.firstWhere((d) => d.id == 'builtin_ios');
      final android = ctrl.devices.firstWhere((d) => d.id == 'builtin_android');

      expect(
        ctrl.saveLoggedInAccount(
          device: mac,
          externalId: 'uid_1',
          nickname: '号1',
          balance: 0,
        ),
        isTrue,
      );
      expect(
        ctrl.saveLoggedInAccount(
          device: android,
          externalId: 'uid_1',
          nickname: '号1-安卓',
          balance: 0,
        ),
        isTrue,
      );

      final macAcc = ctrl.accounts.firstWhere((a) => a.deviceId == mac.id);
      expect(
        ctrl.updateAccountDevice(accountId: macAcc.id, device: android),
        isFalse,
      );
      expect(
        ctrl.updateAccountDevice(accountId: macAcc.id, device: ios),
        isTrue,
      );
      final updated = ctrl.accounts.firstWhere((a) => a.id == macAcc.id);
      expect(updated.deviceId, ios.id);
      expect(updated.deviceName, ios.name);
      expect(updated.userAgent, ios.userAgent);
      expect(updated.screenWidth, ios.screenWidth);
      expect(updated.screenHeight, ios.screenHeight);
      expect(updated.platform, ios.platform);
      expect(updated.maxTouchPoints, ios.maxTouchPoints);
      expect(synced.last.deviceId, ios.id);
    });

    testWidgets(
      'renders LoginPage without manual product field and transitions to Home UI after signIn',
      (tester) async {
        final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
        await tester.pumpWidget(GruPayApp(controller: ctrl));
        await tester.pumpAndSettle();

        expect(find.text('GRUPAY 核销客户端'), findsOneWidget);
        expect(find.text('登录'), findsOneWidget);
        expect(find.text('关联产品'), findsNothing);

        await ctrl.signIn(
          endpoint: 'wss://pay.example.com/ws/client',
          username: 'agent_test',
          password: 'secret',
          deviceName: 'Test-Mac',
        );
        await tester.pumpAndSettle();
        await tester.pump(const Duration(seconds: 3));

        expect(find.text('首页'), findsWidgets);
        expect(find.text('可用余额'), findsOneWidget);
        expect(find.text('账号列表 (0)'), findsOneWidget);

        ctrl.dispose();
      },
    );

    test('handlePoolPrepull executes server-dispatched prepull when device is ready', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      addTearDown(ctrl.dispose);
      await ctrl.init();
      await ctrl.signIn(
        endpoint: 'ws://127.0.0.1:8080',
        username: 'prepull_user',
        password: 'secret',
        deviceName: 'Test-Mac',
      );
      ctrl.saveLoggedInAccount(
        externalId: 'prep_1',
        nickname: '预拉号',
        balance: 0,
      );
      ctrl.setAccountAcceptStatus(ctrl.accounts.first.id, AcceptStatus.receiving);

      var createCalls = 0;
      ctrl.onCreateOrderInWebView = ({
        required account,
        required amount,
        required ptcode,
        required extractSchema,
        deadline,
      }) async {
        createCalls++;
        return WebViewCreateResult(
          ok: true,
          tradeNo: 'PREP_$createCalls',
          payUrl: 'cashdesk://$createCalls',
        );
      };

      final targets = [
        {'amount': 100, 'ptcode': 'wechat', 'target_count': 2},
      ];

      // 设备未开启接单时不执行服务端预拉
      expect(await ctrl.handlePoolPrepull(targets), 0);
      expect(createCalls, 0);

      // 开启设备接单后直接响应服务端预拉指令（无需客户端开关）
      ctrl.setDeviceReady(true);
      expect(await ctrl.handlePoolPrepull(targets), 2);
      expect(createCalls, 2);
      expect(ctrl.poolAvailableCount, 2);

      // 码池已有足够订单时不再重复创建
      expect(await ctrl.handlePoolPrepull(targets), 0);
      expect(createCalls, 2);

      // 服务端定量分配 add_count 时，按分配数量补充
      expect(
        await ctrl.handlePoolPrepull([
          {'amount': 200, 'ptcode': 'alipay', 'add_count': 1},
        ]),
        1,
      );
      expect(createCalls, 3);
    });

    test('timed-out late order completion automatically enters local pool', () async {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      addTearDown(ctrl.dispose);
      await ctrl.init();
      ctrl.saveLoggedInAccount(
        externalId: 'late_1',
        nickname: '延迟入池号',
        balance: 0,
      );
      ctrl.setAccountAcceptStatus(ctrl.accounts.first.id, AcceptStatus.receiving);

      ctrl.onCreateOrderInWebView = ({
        required account,
        required amount,
        required ptcode,
        required extractSchema,
        deadline,
      }) async => const WebViewCreateResult(
        ok: true,
        tradeNo: 'LATE_TRADE_1',
        payUrl: 'cashdesk://late-1',
      );

      final res = await ctrl.dispatchOrMatchPool(
        amount: 300,
        channel: PayChannel.wechat,
        orderNo: 'ABANDONED_ORDER_1',
        isTimedOut: () => true,
      );
      expect(res, isNull);
      expect(ctrl.poolAvailableCount, 1);
      expect(ctrl.orders.first.tradeNo, 'LATE_TRADE_1');
      expect(ctrl.orders.first.orderNo, isEmpty);
    });
  });
}
