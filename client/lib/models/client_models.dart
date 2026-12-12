import 'package:intl/intl.dart';

enum ConnectionTone { idle, busy, on, off }

int _parseInt(dynamic v) {
  if (v is int) return v;
  if (v is num) return v.toInt();
  if (v is String) return int.tryParse(v) ?? 0;
  return 0;
}

class LoginCredentials {
  const LoginCredentials({
    required this.endpoint,
    required this.username,
    required this.password,
    required this.deviceName,
  });

  final String endpoint;
  final String username;
  final String password;
  final String deviceName;

  Map<String, dynamic> toJson() => {
    'endpoint': endpoint,
    'username': username,
    'password': password,
    'deviceName': deviceName,
  };

  factory LoginCredentials.fromJson(Map<String, dynamic> json) {
    return LoginCredentials(
      endpoint: (json['endpoint'] as String? ?? '').trim(),
      username: (json['username'] as String? ?? '').trim(),
      password: json['password'] as String? ?? '',
      deviceName: (json['deviceName'] as String? ?? '').trim(),
    );
  }
}

class AccountInfo {
  const AccountInfo({
    required this.id,
    required this.nickname,
    required this.externalId,
    required this.balance,
    required this.today,
    required this.readyStatus,
    required this.enabled,
    required this.loginStatus,
  });

  final int id;
  final String nickname;
  final String externalId;
  final int balance;
  final int today;
  final bool readyStatus;
  final bool enabled;
  final bool loginStatus;

  factory AccountInfo.fromJson(Map<String, dynamic> json) {
    return AccountInfo(
      id: _parseInt(json['id']),
      nickname: json['nickname'] as String? ?? '',
      externalId: json['external_id'] as String? ?? '',
      balance: _parseInt(json['balance']),
      today: _parseInt(json['today']),
      readyStatus: json['ready_status'] == true,
      enabled: json['enabled'] == true,
      loginStatus: json['login_status'] == true,
    );
  }
}

class ClientSnapshot {
  const ClientSnapshot({
    required this.nickname,
    required this.balance,
    required this.currency,
    required this.authorizationUrl,
    required this.deviceName,
    required this.readyStatus,
    required this.today,
    required this.yesterday,
    required this.accounts,
  });

  final String nickname;
  final int balance;
  final String currency;
  final String? authorizationUrl;
  final String deviceName;
  final bool readyStatus;
  final int today;
  final int yesterday;
  final List<AccountInfo> accounts;

  factory ClientSnapshot.fromJson(Map<String, dynamic> json) {
    final rawAccounts = json['accounts'] as List<dynamic>? ?? const [];
    return ClientSnapshot(
      nickname: json['nickname'] as String? ?? '',
      balance: _parseInt(json['balance']),
      currency: json['currency'] as String? ?? '',
      authorizationUrl: (json['authorization_url'] as String?)?.trim().isNotEmpty == true
          ? (json['authorization_url'] as String).trim()
          : null,
      deviceName: json['device_name'] as String? ?? '',
      readyStatus: json['ready_status'] == true,
      today: _parseInt(json['today']),
      yesterday: _parseInt(json['yesterday']),
      accounts: rawAccounts
          .whereType<Map<String, dynamic>>()
          .map(AccountInfo.fromJson)
          .toList(growable: false),
    );
  }
}

class BrowserCookieItem {
  const BrowserCookieItem({
    required this.name,
    required this.value,
    this.domain = '',
    this.path = '/',
    this.isHttpOnly = false,
    this.isSecure = false,
  });

  final String name;
  final String value;
  final String domain;
  final String path;
  final bool isHttpOnly;
  final bool isSecure;
}

/// Validates and normalizes the WebSocket endpoint URL.
String validateEndpoint(String raw) {
  final trimmed = raw.trim();
  final uri = Uri.tryParse(trimmed);
  if (uri == null || !uri.hasScheme || uri.host.isEmpty) {
    throw const FormatException('请输入有效的服务端地址');
  }
  if (uri.scheme != 'wss' && uri.scheme != 'ws') {
    throw const FormatException('请输入 WS 或 WSS 服务端地址');
  }
  if (uri.userInfo.isNotEmpty || uri.hasQuery || uri.hasFragment) {
    throw const FormatException('地址中不能包含凭据、查询参数或片段');
  }
  final normalized = (uri.path.isEmpty || uri.path == '/')
      ? uri.replace(path: '/ws/client')
      : uri;
  return normalized.toString();
}

/// Validates an external HTTPS URL for the embedded browser.
Uri validateHttpsUrl(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) {
    throw const FormatException('请输入有效的 HTTPS 网址');
  }
  final withScheme = trimmed.contains('://') ? trimmed : 'https://$trimmed';
  final uri = Uri.tryParse(withScheme);
  if (uri == null ||
      uri.scheme != 'https' ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty) {
    throw const FormatException('请输入有效的 HTTPS 网址');
  }
  return uri;
}

/// Validates a custom User-Agent string (printable ASCII, <= 512 chars).
String validateUserAgent(String raw) {
  final ua = raw.trim();
  if (ua.length > 512) {
    throw const FormatException('UA 仅支持可打印英文字符，且不超过 512 个字符');
  }
  for (final code in ua.codeUnits) {
    if (code < 0x20 || code > 0x7E) {
      throw const FormatException('UA 仅支持可打印英文字符，且不超过 512 个字符');
    }
  }
  return ua;
}

final NumberFormat _amountFormat = NumberFormat('#,##0.00', 'zh_CN');

/// Formats an amount in minor units (fen) to a 2-decimal string.
String formatFenAmount(int fen) => _amountFormat.format(fen / 100);
