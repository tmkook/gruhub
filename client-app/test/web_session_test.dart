import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/services/web_session.dart';

class _Controller extends Fake implements InAppWebViewController {}

void main() {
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
