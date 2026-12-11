import 'package:flutter_test/flutter_test.dart';
import 'package:grupay_client/models/client_models.dart';

void main() {
  group('validateEndpoint', () {
    test('accepts wss and appends default path', () {
      expect(
        validateEndpoint('wss://pay.example.com'),
        'wss://pay.example.com/ws/client',
      );
      expect(
        validateEndpoint('wss://pay.example.com/'),
        'wss://pay.example.com/ws/client',
      );
      expect(
        validateEndpoint('wss://pay.example.com/custom'),
        'wss://pay.example.com/custom',
      );
    });

    test('accepts ws and rejects non-ws schemes', () {
      expect(
        validateEndpoint('ws://127.0.0.1:3333'),
        'ws://127.0.0.1:3333/ws/client',
      );
      expect(
        validateEndpoint('ws://localhost:3333/ws/client'),
        'ws://localhost:3333/ws/client',
      );
      expect(
        validateEndpoint('ws://pay.example.com'),
        'ws://pay.example.com/ws/client',
      );
      expect(
        () => validateEndpoint('http://pay.example.com/ws/client'),
        throwsFormatException,
      );
    });

    test('rejects credentials, query, and fragment', () {
      expect(
        () => validateEndpoint('wss://user:pass@pay.example.com/ws/client'),
        throwsFormatException,
      );
      expect(
        () => validateEndpoint('wss://pay.example.com/ws/client?token=1'),
        throwsFormatException,
      );
      expect(
        () => validateEndpoint('wss://pay.example.com/ws/client#hash'),
        throwsFormatException,
      );
    });
  });

  group('validateHttpsUrl', () {
    test('allows clean https URLs and auto-prepends scheme', () {
      expect(
        validateHttpsUrl('example.com/login').toString(),
        'https://example.com/login',
      );
      expect(
        validateHttpsUrl('https://pay.example.com/auth').toString(),
        'https://pay.example.com/auth',
      );
    });

    test('rejects http, file, and userInfo', () {
      expect(() => validateHttpsUrl('http://example.com'), throwsFormatException);
      expect(() => validateHttpsUrl('file:///etc/passwd'), throwsFormatException);
      expect(
        () => validateHttpsUrl('https://user@example.com'),
        throwsFormatException,
      );
      expect(
        () => validateHttpsUrl('https://user:pass@example.com'),
        throwsFormatException,
      );
    });
  });

  group('validateUserAgent', () {
    test('accepts empty and printable ASCII up to 512 chars', () {
      expect(validateUserAgent('  '), '');
      expect(validateUserAgent('Mozilla/5.0 Test'), 'Mozilla/5.0 Test');
      expect(validateUserAgent('a' * 512).length, 512);
    });

    test('rejects non-ASCII and overlong strings', () {
      expect(() => validateUserAgent('Mozilla 中文'), throwsFormatException);
      expect(() => validateUserAgent('a' * 513), throwsFormatException);
    });
  });

  group('formatFenAmount', () {
    test('formats minor units to yuan with 2 decimals', () {
      expect(formatFenAmount(0), '0.00');
      expect(formatFenAmount(12345), '123.45');
      expect(formatFenAmount(1000000), '10,000.00');
      expect(formatFenAmount(-505), '-5.05');
    });
  });

  group('ClientSnapshot.fromJson', () {
    test('parses server snapshot payload including string today', () {
      final snap = ClientSnapshot.fromJson({
        'nickname': '测试客户',
        'balance': 50000,
        'currency': 'CNY',
        'authorization_url': 'https://auth.example.com/login',
        'device_name': 'MacBook',
        'ready_status': true,
        'today': '12500',
        'accounts': [
          {
            'id': 7,
            'nickname': '账号A',
            'external_id': 'ext_1',
            'balance': 8800,
            'ready_status': true,
            'enabled': true,
            'login_status': true,
          },
        ],
      });

      expect(snap.nickname, '测试客户');
      expect(snap.balance, 50000);
      expect(snap.today, 12500);
      expect(snap.readyStatus, true);
      expect(snap.authorizationUrl, 'https://auth.example.com/login');
      expect(snap.accounts.length, 1);
      expect(snap.accounts.first.externalId, 'ext_1');
      expect(snap.accounts.first.balance, 8800);
    });
  });
}
