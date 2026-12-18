import 'dart:async';
import 'dart:io';

import 'package:flutter_inappwebview/flutter_inappwebview.dart' show InAppWebViewController, ContentWorld, CallAsyncJavaScriptResult;
import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/services/webview_order_executor.dart';
import 'package:material_ui/material_ui.dart';
import 'package:grupay_client/ui/order_dialog.dart';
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

class _OrderPage extends Fake implements InAppWebViewController {
  final states = <bool?>[];
  int injections = 0;
  final response = <String, dynamic>{};
  String? digest;
  Completer<void>? pendingOrder;

  @override
  Future<CallAsyncJavaScriptResult?> callAsyncJavaScript({
    required String functionBody,
    Map<String, dynamic> arguments = const <String, dynamic>{},
    ContentWorld? contentWorld,
  }) async {
    if (arguments.containsKey('digest')) digest = arguments['digest'] as String;
    if (arguments.containsKey('price')) await pendingOrder?.future;
    return CallAsyncJavaScriptResult(value: response);
  }

  @override
  Future<dynamic> evaluateJavascript({
    required String source,
    ContentWorld? contentWorld,
  }) async {
    if (source.contains('window.nativeFetch')) return true;
    if (source.contains('window.__GRUPAY_SCRIPT_DIGEST__')) return digest;
    if (source == 'site-script') {
      injections++;
      return null;
    }
    return states.isEmpty ? false : states.removeAt(0);
  }
}

void main() {
  testWidgets('充值页跳转后补装脚本，等待接口就绪', (tester) async {
    final web = _OrderPage()..states.addAll([false, null, true]);
    final result = WebViewOrderExecutor.waitForOrderPage(web, 'site-script');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    await tester.pump(const Duration(milliseconds: 500));
    expect(await result, isNull);
    expect(web.injections, 1);
  });

  testWidgets('充值页未就绪保留账号状态，明确的登录失效仍会停用接单', (tester) async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final id = c.accounts.single.id;
    c.setAccountAcceptStatus(id, AcceptStatus.receiving);
    final pending = WebViewOrderExecutor.waitForOrderPage(_OrderPage(), 'site-script');
    await tester.pump();
    for (var i = 0; i < 16; i++) {
      await tester.pump(const Duration(milliseconds: 500));
    }
    final failure = (await pending)!;
    expect(failure.localError, isTrue);
    void record(WebViewCreateResult result) {
      c.recordOrderAttempt(
        accountId: id,
        amount: 10000,
        channel: PayChannel.alipay,
        result: WebViewCreateResult.fromMap(result.toMap()),
      );
    }
    record(failure);
    expect(c.accounts.single.accountStatus, AccountHealthStatus.normal);
    expect(c.accounts.single.acceptStatus, AcceptStatus.receiving);
    expect(c.accounts.single.abnormalType, AccountAbnormalType.none);
    record(const WebViewCreateResult(ok: false, abnormalType: AccountAbnormalType.authExpired));
    expect(c.accounts.single.abnormalType, AccountAbnormalType.authExpired);
    expect(c.accounts.single.accountStatus, AccountHealthStatus.abnormal);
    expect(c.orders, isEmpty);
  });

  testWidgets('网页建单最多等待 15 秒，过期派单不发起建单', (tester) async {
    final web = _OrderPage()..pendingOrder = Completer<void>();
    Future<WebViewCreateResult> createOnPage([int? end]) =>
        WebViewOrderExecutor.createOnPage(
          web,
          amount: 100,
          ptcode: PayChannel.wechat,
          extractSchema: false,
          deadlineMs: end,
        );
    expect((await createOnPage(1)).notStarted, isTrue);
    var finished = false;
    final pending = createOnPage().whenComplete(() => finished = true);
    await tester.pump(const Duration(seconds: 14));
    expect(finished, isFalse);
    await tester.pump(const Duration(seconds: 1));
    expect(finished, isTrue);
    final result = await pending;
    expect(result.localError, isTrue);
    expect(result.notStarted, isFalse);
    web.pendingOrder!.complete();
  });

  testWidgets('收银台异常不误报违规，明确违规按恢复时间自动测试', (tester) async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final web = _OrderPage();
    Future<WebViewCreateResult> attempt() async {
      final result = await WebViewOrderExecutor.createOnPage(
        web, amount: 100, ptcode: PayChannel.wechat, extractSchema: false,
      );
      c.recordOrderAttempt(
        accountId: c.accounts.single.id,
        amount: 100,
        channel: PayChannel.wechat,
        result: result,
        recoverDelaySeconds: 0,
      );
      return result;
    }

    web.response.addAll({'ok': false, 'orderId': 'T', 'reason': '支付链接缺失'});
    final failed = await attempt();
    expect(failed.localError, isTrue);
    expect(failed.notStarted, isFalse);
    expect(c.accounts.single.abnormalType, AccountAbnormalType.none);
    web.response.addAll({'reason': '违规操作', 'abnormalType': 'risk'});
    expect((await attempt()).localError, isFalse);
    final account = c.accounts.single;
    expect(account.abnormalType, AccountAbnormalType.risk);
    expect(account.recoverAt, isNotNull);
    final due = account.recoverAt!;
    expect(account.isDueForAutoRecover(due.subtract(const Duration(seconds: 1))), isFalse);
    expect(account.isDueForAutoRecover(due), isTrue);
    expect(c.orders, isEmpty);

    var attempts = 0;
    c.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async {
          attempts++;
          return const WebViewCreateResult(
            ok: true,
            tradeNo: 'RECOVERED',
            payUrl: 'https://example.test/pay',
          );
        };
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 2));
    expect(attempts, 1);
    expect(c.accounts.single.accountStatus, AccountHealthStatus.normal);
    expect(c.accounts.single.acceptStatus, account.acceptStatus);
    expect(c.orders.single.tradeNo, 'RECOVERED');
  });

  testWidgets('自动恢复执行异常后遵守恢复间隔，不逐秒建单', (tester) async {
    final c = await login(LocalPrefsStore.memory());
    try {
      var attempts = 0;
      c.onCreateOrderInWebView =
          ({
            required account,
            required amount,
            required ptcode,
            required extractSchema,
            deadline,
          }) async {
            attempts++;
            throw StateError('WebView closed');
          };
      c.recordOrderAttempt(
        accountId: c.accounts.single.id,
        amount: 100,
        channel: PayChannel.wechat,
        result: const WebViewCreateResult(
          ok: false,
          abnormalType: AccountAbnormalType.frequent,
        ),
        recoverDelaySeconds: 0,
      );
      await tester.pump(const Duration(seconds: 1));
      await tester.pump(const Duration(seconds: 5));
      expect(attempts, 1);
      expect(c.accounts.single.abnormalType, AccountAbnormalType.frequent);
      expect(c.dueAutoRecoverAccounts, isEmpty);
    } finally {
      c.dispose();
    }
  });

  test('控制器销毁后建单回调不更新界面或创建订单', () async {
    final c = await login(LocalPrefsStore.memory());
    final pending = Completer<WebViewCreateResult>();
    c.onCreateOrderInWebView = ({
      required account,
      required amount,
      required ptcode,
      required extractSchema,
      deadline,
    }) => pending.future;
    final task = c.testRecoverAccount(c.accounts.single.id);
    c.dispose();
    pending.complete(const WebViewCreateResult(ok: true, tradeNo: 'late'));
    expect(await task, isFalse);
    expect(c.orders, isEmpty);
  });

  test('自动恢复与人工恢复互斥，执行器抛错后释放占用并保留接单开关', () async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final id = c.accounts.single.id;
    var attempts = 0;
    c.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async {
          if (++attempts == 1) throw StateError('WebView closed');
          return const WebViewCreateResult(
            ok: true,
            tradeNo: 'T',
            payUrl: 'https://example.test',
          );
        };
    final first = c.testRecoverAccount(id, automatic: true);
    expect(await c.testRecoverAccount(id), isFalse);
    expect(await first, isFalse);
    expect(c.accounts.single.accountStatus, AccountHealthStatus.normal);
    expect(await c.testRecoverAccount(id, automatic: true), isTrue);
    expect(c.accounts.single.acceptStatus, AcceptStatus.paused);
    expect(attempts, 2);
    expect(c.orders, hasLength(1));
  });

  test('脚本拒绝渠道后停止批量建单，不修改账号健康状态', () async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final id = c.accounts.single.id;
    c.setAccountAcceptStatus(id, AcceptStatus.receiving);
    var attempts = 0;
    c.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async {
          attempts++;
          expect(ptcode, PayChannel.bank);
          const result = WebViewCreateResult(
            ok: false,
            unsupportedPtcode: true,
            reason: '抖音暂不支持该支付方式',
          );
          return WebViewCreateResult.fromMap(result.toMap());
        };
    final notice = c.notices.firstWhere((n) => n.tone == BadgeTone.warn);
    expect(
      await c.batchCreatePoolOrders(
        amount: 100,
        channel: PayChannel.bank,
        quantity: 3,
      ),
      0,
    );
    expect((await notice).message, '抖音暂不支持该支付方式');
    expect(attempts, 1);
    expect(c.accounts.single.accountStatus, AccountHealthStatus.normal);
    expect(c.orders, isEmpty);
  });

  testWidgets('手动恢复仅建一笔，切换收银台清空 Schema，取消不提交', (tester) async {
    final results = <OrderOptions>[];
    String? accountName;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Builder(
            builder: (context) => TextButton(
              onPressed: () async {
                final result = await showOrderDialog(
                  context,
                  accountName: accountName,
                );
                if (result != null) results.add(result);
              },
              child: const Text('恢复'),
            ),
          ),
        ),
      ),
    );
    Future<void> tap(String label) async {
      await tester.tap(find.text(label));
      await tester.pumpAndSettle();
    }

    await tap('恢复');
    expect(find.text('1'), findsOneWidget);
    await tap('开始建单');
    expect(results.removeLast().quantity, 1);
    accountName = 'test';
    await tap('恢复');
    expect(find.text('100'), findsOneWidget);
    expect(find.byType(TextFormField), findsOneWidget);
    await tap('取消');
    expect(results, isEmpty);
    await tap('恢复');
    await tester.enterText(find.byType(TextFormField), '250');
    await tap('提取 Schema（weixin:// / alipay://）');
    await tap('微信（wechat）');
    expect(find.text('支付宝（alipay）'), findsWidgets);
    await tester.tap(find.text('网银（bank）').last);
    await tester.pumpAndSettle();
    await tap('开始建单');
    expect(results.removeLast().channel, PayChannel.bank);
    await tap('恢复');
    await tester.enterText(find.byType(TextFormField), '250');
    await tap('提取 Schema（weixin:// / alipay://）');
    await tap('微信（wechat）');
    await tester.tap(find.text('收银台（cashier）').last);
    await tester.pumpAndSettle();
    final tile = tester.widget<CheckboxListTile>(find.byType(CheckboxListTile));
    expect(tile.value, isFalse);
    expect(tile.onChanged, isNull);
    await tap('开始建单');
    expect(results.single, (
      amount: 250,
      quantity: 1,
      channel: PayChannel.cashier,
      extractSchema: false,
    ));
  });

  test('恢复使用所选金额和渠道入池，收银台关闭 Schema，远程默认微信', () async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final id = c.accounts.single.id;
    final calls = <(int, PayChannel, bool)>[];
    c.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async {
          expect(account.id, id);
          calls.add((amount, ptcode, extractSchema));
          return WebViewCreateResult(
            ok: true,
            tradeNo: 'T${calls.length}',
            payUrl: 'https://example.test',
          );
        };
    for (final channel in [PayChannel.alipay, PayChannel.cashier]) {
      expect(
        await c.testRecoverAccount(
          id,
          amount: 250,
          channel: channel,
          extractSchema: true,
        ),
        isTrue,
      );
      expect(c.orders.first.channel, channel);
      expect(c.orders.first.amount, 250);
    }
    expect(await c.testRecoverAccount(id), isTrue);
    expect(calls, [
      (250, PayChannel.alipay, true),
      (250, PayChannel.cashier, false),
      (100, PayChannel.wechat, false),
    ]);
  });

  test('恢复排队超时提示未执行，不重试或改变账号状态', () async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final account = c.accounts.single;
    var attempts = 0;
    c.onCreateOrderInWebView =
        ({
          required account,
          required amount,
          required ptcode,
          required extractSchema,
          deadline,
        }) async {
          attempts++;
          return const WebViewCreateResult(ok: false, skipped: true);
        };
    final notice = c.notices.firstWhere((n) => n.tone == BadgeTone.warn);
    expect(await c.testRecoverAccount(account.id), isFalse);
    expect((await notice).message, contains('排队超时'));
    expect(attempts, 1);
    expect(c.isAccountTesting(account.id), isFalse);
    expect(c.accounts.single.accountStatus, account.accountStatus);
    expect(c.orders, isEmpty);
  });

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
    restored.applyRemoteOrder(order);
    restored.applyRemoteOrder(order.copyWith(status: OrderRecordStatus.expired));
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

  test('长有效期订单按到期时间继续查单，迟付窗口为五分钟', () async {
    final c = await login(LocalPrefsStore.memory());
    addTearDown(c.dispose);
    final order = create(c);
    final expiry = order.createdAt.add(const Duration(hours: 1));
    final longOrder = LocalOrderRecord.fromSyncMap({
      ...order.toSyncMap(),
      'expires_at': expiry.millisecondsSinceEpoch,
    });
    expect(c.hasAutoQueryTask(longOrder, now: expiry), isTrue);
    expect(c.hasAutoQueryTask(longOrder, now: expiry.add(const Duration(minutes: 4))), isTrue);
    expect(c.hasAutoQueryTask(longOrder, now: expiry.add(const Duration(minutes: 5))), isFalse);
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
