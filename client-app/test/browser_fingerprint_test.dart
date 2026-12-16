import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/models/client_models.dart';
import 'package:grupay_client/services/browser_fingerprint.dart';
import 'package:grupay_client/services/browser_task_manager.dart';
import 'package:grupay_client/services/local_client_controller.dart';
import 'package:grupay_client/services/local_prefs_store.dart';

void main() {
  group('ProxyConfig', () {
    test('直连与未启用时不生成代理参数，HTTP/SOCKS5 正确生成 --proxy-server', () {
      expect(const ProxyConfig().toBrowserArg(), isNull);
      expect(
        const ProxyConfig(
          enabled: false,
          type: 'http',
          host: '1.2.3.4',
          port: 8080,
        ).toBrowserArg(),
        isNull,
      );
      expect(
        const ProxyConfig(
          enabled: true,
          type: 'http',
          host: '1.2.3.4',
          port: 8080,
        ).toBrowserArg(),
        '--proxy-server=http://1.2.3.4:8080',
      );
      expect(
        const ProxyConfig(
          enabled: true,
          type: 'socks5',
          host: '10.0.0.2',
          port: 1080,
        ).toBrowserArg(),
        '--proxy-server=socks5://10.0.0.2:1080',
      );
    });
  });

  group('FingerprintGenerator & BrowserFingerprint', () {
    test('相同模板与相同种子生成完全一致的指纹，不同种子生成差异化指纹', () {
      final win = DeviceProfile.defaults.firstWhere(
        (d) => d.id == 'builtin_windows',
      );
      final fp1 = FingerprintGenerator.generate(win, seed: 0x12345678);
      final fp2 = FingerprintGenerator.generate(win, seed: 0x12345678);
      final fp3 = FingerprintGenerator.generate(win, seed: 0x87654321);

      expect(fp1.toJson(), fp2.toJson());
      expect(fp1.seed, isNot(fp3.seed));
      expect(fp1.osFamily, 'windows');
      expect(fp1.platform, 'Win32');
      expect(fp1.brands, isNotEmpty);
      expect(fp1.webglRenderer, contains('Direct3D11'));
      expect(fp1.availHeight, lessThan(fp1.screenHeight));

      final restored = BrowserFingerprint.fromJson(fp1.toJson());
      expect(restored.toJson(), fp1.toJson());
    });

    test('各系统模板生成的指纹特征内部强一致', () {
      final byId = {for (final d in DeviceProfile.defaults) d.id: d};

      final sys = FingerprintGenerator.generate(
        byId['builtin_system']!,
        seed: 1,
      );
      expect(sys.isSystemDefault, isTrue);
      expect(FingerprintScriptBuilder.build(sys), isEmpty);

      final mac = FingerprintGenerator.generate(
        byId['builtin_macbook']!,
        seed: 2,
      );
      expect(mac.osFamily, 'macos');
      expect(mac.platform, 'MacIntel');
      expect(mac.webglRenderer, contains('Apple'));

      final android = FingerprintGenerator.generate(
        byId['builtin_android']!,
        seed: 3,
      );
      expect(android.osFamily, 'android');
      expect(android.mobile, isTrue);
      expect(android.maxTouchPoints, 5);
      expect(android.brands, isNotEmpty);

      final ios = FingerprintGenerator.generate(byId['builtin_ios']!, seed: 4);
      expect(ios.osFamily, 'ios');
      expect(ios.platform, 'iPhone');
      expect(ios.brands, isEmpty);
      expect(ios.deviceMemory, 0);
      expect(ios.webglRenderer, 'Apple GPU');
    });
  });

  group('FingerprintScriptBuilder', () {
    test('生成完整防检测脚本，包含 Client Hints / WebGL / Canvas / Audio / WebRTC / iframe 防逃逸', () {
      final win = DeviceProfile.defaults.firstWhere(
        (d) => d.id == 'builtin_windows',
      );
      final fp = FingerprintGenerator.generate(win, seed: 0x2468ACE0);
      final js = FingerprintScriptBuilder.build(fp);

      expect(js, contains('userAgentData'));
      expect(js, contains('getHighEntropyValues'));
      expect(js, contains('37445'));
      expect(js, contains('37446'));
      expect(js, contains('toDataURL'));
      expect(js, contains('getChannelData'));
      expect(js, contains('RTCPeerConnection'));
      expect(js, contains('HTMLIFrameElement'));
      expect(js, contains('[native code]'));
    });
  });

  group('BrowserTaskManager', () {
    test('同一 sessionId 去重复用，超出上限按 LRU 回收空闲非激活标签', () {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      final mgr = BrowserTaskManager(ctrl, maxResidentTabs: 2);
      final win = DeviceProfile.defaults.firstWhere(
        (d) => d.id == 'builtin_windows',
      );

      final t1 = mgr.openOrFocusTab(
        accountKey: 'acc-1',
        sessionId: '00000000-0000-4000-8000-000000000001',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 11),
      );
      final t1Again = mgr.openOrFocusTab(
        accountKey: 'acc-1',
        sessionId: '00000000-0000-4000-8000-000000000001',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 11),
      );
      expect(identical(t1, t1Again), isTrue);
      expect(mgr.tabs, hasLength(1));

      mgr.openOrFocusTab(
        accountKey: 'acc-2',
        sessionId: '00000000-0000-4000-8000-000000000002',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 22),
      );
      expect(mgr.tabs, hasLength(2));
      expect(mgr.activeSessionId, '00000000-0000-4000-8000-000000000002');

      // 再开第 3 个标签时，最久未活跃的非激活标签 acc-1 被回收
      mgr.openOrFocusTab(
        accountKey: 'acc-3',
        sessionId: '00000000-0000-4000-8000-000000000003',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 33),
      );
      expect(mgr.tabs, hasLength(2));
      expect(
        mgr.tabBySessionId('00000000-0000-4000-8000-000000000001'),
        isNull,
      );

      mgr.dispose();
      ctrl.dispose();
    });

    test('超过 10 分钟无操作的空闲标签自动关闭，忙碌与近期活跃标签保留', () {
      final ctrl = LocalClientController(prefs: LocalPrefsStore.memory());
      final mgr = BrowserTaskManager(
        ctrl,
        idleTimeout: const Duration(minutes: 10),
        idleCheckInterval: Duration.zero,
      );
      final win = DeviceProfile.defaults.firstWhere(
        (d) => d.id == 'builtin_windows',
      );

      final idleTab = mgr.openOrFocusTab(
        accountKey: 'acc-idle',
        sessionId: '00000000-0000-4000-8000-000000000011',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 101),
      );
      final busyTab = mgr.openOrFocusTab(
        accountKey: 'acc-busy',
        sessionId: '00000000-0000-4000-8000-000000000012',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 102),
      );
      final freshTab = mgr.openOrFocusTab(
        accountKey: 'acc-fresh',
        sessionId: '00000000-0000-4000-8000-000000000013',
        deviceProfile: win,
        fingerprint: FingerprintGenerator.generate(win, seed: 103),
      );

      final now = DateTime.now();
      idleTab.lastActiveAt = now.subtract(const Duration(minutes: 11));
      busyTab.beginCreate();
      busyTab.lastActiveAt = now.subtract(const Duration(minutes: 15));
      freshTab.lastActiveAt = now.subtract(const Duration(minutes: 5));

      final evicted = mgr.evictIdleExpiredTabs(now: now);
      expect(evicted, 1);
      expect(mgr.tabBySessionId(idleTab.sessionId), isNull);
      expect(mgr.tabBySessionId(busyTab.sessionId), isNotNull);
      expect(mgr.tabBySessionId(freshTab.sessionId), isNotNull);

      // 忙碌标签完成后且再次超过 10 分钟也会被回收
      busyTab.endCreate();
      busyTab.lastActiveAt = now.subtract(const Duration(minutes: 15));
      expect(mgr.evictIdleExpiredTabs(now: now), 1);
      expect(mgr.tabBySessionId(busyTab.sessionId), isNull);

      mgr.dispose();
      ctrl.dispose();
    });
  });
}
