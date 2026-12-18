import 'package:intl/intl.dart';

enum BadgeTone { neutral, info, success, warn, danger }

/// 模拟设备配置（UA + 屏幕尺寸 + 平台/触点，需与 UA 保持一致）
class DeviceProfile {
  const DeviceProfile({
    required this.id,
    required this.name,
    required this.userAgent,
    required this.screenWidth,
    required this.screenHeight,
    this.dpr = 2.0,
    this.platform = '',
    this.maxTouchPoints = 0,
    this.builtin = false,
  });

  final String id;
  final String name;
  final String userAgent;
  final int screenWidth; // 0 表示跟随系统屏幕
  final int screenHeight;
  final double dpr;
  final String platform; // navigator.platform，空表示跟随系统
  final int maxTouchPoints; // navigator.maxTouchPoints，0 表示跟随系统
  final bool builtin;

  bool get overridesScreen => screenWidth > 0 && screenHeight > 0;

  String get screenLabel =>
      overridesScreen ? '$screenWidth×$screenHeight' : '跟随系统';

  DeviceProfile copyWith({
    String? name,
    String? userAgent,
    int? screenWidth,
    int? screenHeight,
    double? dpr,
    String? platform,
    int? maxTouchPoints,
  }) {
    return DeviceProfile(
      id: id,
      name: name ?? this.name,
      userAgent: userAgent ?? this.userAgent,
      screenWidth: screenWidth ?? this.screenWidth,
      screenHeight: screenHeight ?? this.screenHeight,
      dpr: dpr ?? this.dpr,
      platform: platform ?? this.platform,
      maxTouchPoints: maxTouchPoints ?? this.maxTouchPoints,
      builtin: builtin,
    );
  }

  Map<String, dynamic> toJson() => {
    'id': id,
    'name': name,
    'user_agent': userAgent,
    'screen_width': screenWidth,
    'screen_height': screenHeight,
    'dpr': dpr,
    'platform': platform,
    'max_touch_points': maxTouchPoints,
    'builtin': builtin,
  };

  factory DeviceProfile.fromJson(Map<String, dynamic> json) {
    return DeviceProfile(
      id: (json['id'] as String?) ?? '',
      name: (json['name'] as String?) ?? '自定义设备',
      userAgent: (json['user_agent'] as String?) ?? '',
      screenWidth: (json['screen_width'] as num?)?.toInt() ?? 0,
      screenHeight: (json['screen_height'] as num?)?.toInt() ?? 0,
      dpr: (json['dpr'] as num?)?.toDouble() ?? 2.0,
      platform: (json['platform'] as String?) ?? '',
      maxTouchPoints: (json['max_touch_points'] as num?)?.toInt() ?? 0,
      builtin: json['builtin'] == true || json['builtin'] == 1,
    );
  }

  static const List<DeviceProfile> defaults = [
    DeviceProfile(
      id: 'builtin_system',
      name: '当前系统',
      userAgent: '',
      screenWidth: 0,
      screenHeight: 0,
      dpr: 2.0,
      builtin: true,
    ),
    DeviceProfile(
      id: 'builtin_macbook',
      name: 'Macbook',
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      screenWidth: 1440,
      screenHeight: 900,
      dpr: 2.0,
      platform: 'MacIntel',
      maxTouchPoints: 0,
      builtin: true,
    ),
    DeviceProfile(
      id: 'builtin_windows',
      name: 'Windows',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      screenWidth: 1920,
      screenHeight: 1080,
      dpr: 1.0,
      platform: 'Win32',
      maxTouchPoints: 0,
      builtin: true,
    ),
    DeviceProfile(
      id: 'builtin_android',
      name: 'Android',
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      screenWidth: 412,
      screenHeight: 915,
      dpr: 2.625,
      platform: 'Linux armv8l',
      maxTouchPoints: 5,
      builtin: true,
    ),
    DeviceProfile(
      id: 'builtin_ios',
      name: 'iPhone',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
      screenWidth: 390,
      screenHeight: 844,
      dpr: 3.0,
      platform: 'iPhone',
      maxTouchPoints: 5,
      builtin: true,
    ),
    DeviceProfile(
      id: 'builtin_pwa',
      name: 'PWA',
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      screenWidth: 390,
      screenHeight: 844,
      dpr: 3.0,
      platform: 'iPhone',
      maxTouchPoints: 5,
      builtin: true,
    ),
  ];
}

/// 账号接单状态（人工控制：接单中 / 已暂停）
enum AcceptStatus {
  receiving('接单中', BadgeTone.success),
  paused('已暂停', BadgeTone.neutral);

  const AcceptStatus(this.label, this.tone);

  final String label;
  final BadgeTone tone;

  static AcceptStatus fromName(String? raw) {
    if (raw == 'ready' || raw == 'receiving') return AcceptStatus.receiving;
    for (final s in values) {
      if (s.name == raw) return s;
    }
    return AcceptStatus.paused;
  }
}

/// 账号健康状态（系统维护：正常 / 异常）
enum AccountHealthStatus {
  normal('正常', BadgeTone.success),
  abnormal('异常', BadgeTone.danger);

  const AccountHealthStatus(this.label, this.tone);

  final String label;
  final BadgeTone tone;

  static AccountHealthStatus fromName(String? raw) {
    for (final s in values) {
      if (s.name == raw) return s;
    }
    return AccountHealthStatus.normal;
  }
}

/// 账号异常类型（区分可定时自动测试恢复与需人工处理）
enum AccountAbnormalType {
  none('正常', false),
  frequent('频繁', true),
  risk('违规', true),
  authExpired('未登录', false),
  needsVerify('需验证', false);

  const AccountAbnormalType(this.label, this.autoRecoverable);

  final String label;
  final bool autoRecoverable;

  static AccountAbnormalType fromName(String? raw) {
    for (final s in values) {
      if (s.name == raw) return s;
    }
    return AccountAbnormalType.none;
  }
}

enum PayChannel {
  bank('网银'),
  wechat('微信'),
  alipay('支付宝'),
  cashier('收银台'),
  card('银行卡'),
  unionpay('云闪付'),
  transfer('转账汇款'),
  crypto('数字货币'),
  other('其他方式'),
  wallet('电子钱包'),
  ecny('数字人民币');

  const PayChannel(this.label);
  final String label;
  bool get usesConfirm => this != PayChannel.cashier;

  static PayChannel? parse(String? value) => values.asNameMap()[value];
}

enum OrderRecordStatus {
  pending('待支付', BadgeTone.warn),
  paid('已支付', BadgeTone.success),
  expired('已过期', BadgeTone.neutral);

  const OrderRecordStatus(this.label, this.tone);

  final String label;
  final BadgeTone tone;

  static OrderRecordStatus fromName(String? raw) {
    for (final s in values) {
      if (s.name == raw) return s;
    }
    return OrderRecordStatus.pending;
  }
}

/// 支付成功通知服务器状态
enum NotifyServerStatus {
  none('未通知', BadgeTone.neutral),
  pending('待通知', BadgeTone.warn),
  success('已通知', BadgeTone.success),
  failed('通知失败', BadgeTone.danger);

  const NotifyServerStatus(this.label, this.tone);

  final String label;
  final BadgeTone tone;
}

/// 本机核销账号模型（双状态：接单状态 + 账号健康状态 + 日/总限额，金额单位均为分）
class LocalAccount {
  const LocalAccount({
    required this.id,
    required this.externalId,
    required this.nickname,
    this.product = '',
    this.weight = 100,
    this.deviceId = 'builtin_system',
    this.deviceName = '当前系统',
    this.screenWidth = 0,
    this.screenHeight = 0,
    this.dpr = 2.0,
    this.platform = '',
    this.maxTouchPoints = 0,
    this.avatarUrl = '',
    this.rechargeTarget = '',
    this.userAgent = '',
    this.balance = 0,
    this.todayAmount = 0,
    this.yesterdayAmount = 0,
    this.totalAmount = 0,
    this.dailyLimit = 0,
    this.totalLimit = 0,
    this.todayOrderCount = 0,
    this.todayPaidCount = 0,
    this.yesterdayOrderCount = 0,
    this.yesterdayPaidCount = 0,
    this.activeUnpaidCount = 0,
    this.acceptStatus = AcceptStatus.paused,
    this.accountStatus = AccountHealthStatus.normal,
    this.abnormalType = AccountAbnormalType.none,
    this.abnormalReason = '',
    this.recoverAt,
    this.lastOrderAt,
    required this.createdAt,
  });

  final String id;
  final String externalId;
  final String nickname;

  /// Windows 独立 WebView2 会话目录名（由 id 确定性派生，重启回填后保持不变）
  final String product;
  final int weight; // 权重（越大越优先参与建单调度，默认 100）
  final String deviceId;
  final String deviceName;
  final int screenWidth;
  final int screenHeight;
  final double dpr;
  final String platform;
  final int maxTouchPoints;
  final String avatarUrl;
  final String rechargeTarget; // 帮充目标 ID，留空表示给自己充
  final String userAgent;
  final int balance;
  final int todayAmount;
  final int yesterdayAmount;
  final int totalAmount; // 累计已支付金额（分）
  final int dailyLimit; // 日限额（分），0 表示不限
  final int totalLimit; // 总限额（分），0 表示不限
  final int todayOrderCount;
  final int todayPaidCount;
  final int yesterdayOrderCount;
  final int yesterdayPaidCount;
  final int activeUnpaidCount;
  final AcceptStatus acceptStatus;
  final AccountHealthStatus accountStatus;
  final AccountAbnormalType abnormalType;
  final String abnormalReason;
  final DateTime? recoverAt;
  final DateTime? lastOrderAt;
  final DateTime createdAt;

  String get todaySuccessRateText =>
      _formatRate(todayPaidCount, todayOrderCount);
  String get yesterdaySuccessRateText =>
      _formatRate(yesterdayPaidCount, yesterdayOrderCount);

  static String _formatRate(int paid, int total) {
    if (total <= 0) return '0%';
    final pct = (paid * 100 / total).round().clamp(0, 100);
    return '$pct%';
  }

  bool get isDailyLimitReached => dailyLimit > 0 && todayAmount >= dailyLimit;

  bool get isTotalLimitReached => totalLimit > 0 && totalAmount >= totalLimit;

  bool canAcceptAmount(int amount) {
    if (dailyLimit > 0 && todayAmount + amount > dailyLimit) {
      return false;
    }
    if (totalLimit > 0 && totalAmount + amount > totalLimit) {
      return false;
    }
    return true;
  }

  int remainingRecoverSeconds(DateTime now) {
    if (recoverAt == null) return 0;
    final diff = recoverAt!.difference(now).inSeconds;
    return diff > 0 ? diff : 0;
  }

  bool isDueForAutoRecover(DateTime now) =>
      accountStatus == AccountHealthStatus.abnormal &&
      abnormalType.autoRecoverable &&
      recoverAt != null &&
      !recoverAt!.isAfter(now);

  bool get isReadyForService =>
      acceptStatus == AcceptStatus.receiving &&
      accountStatus == AccountHealthStatus.normal &&
      !isDailyLimitReached &&
      !isTotalLimitReached;

  bool isSlotFree(
    DateTime now, {
    required int minCooldownSeconds,
    required int maxUnpaidPerAccount,
    int? amount,
  }) {
    if (!isReadyForService) return false;
    if (amount != null && !canAcceptAmount(amount)) return false;
    if (maxUnpaidPerAccount > 0 && activeUnpaidCount >= maxUnpaidPerAccount) {
      return false;
    }
    if (lastOrderAt != null &&
        now.difference(lastOrderAt!).inSeconds < minCooldownSeconds) {
      return false;
    }
    return true;
  }

  int intervalWaitSeconds(DateTime now, int minCooldownSeconds) {
    if (lastOrderAt == null) return 0;
    final elapsed = now.difference(lastOrderAt!).inSeconds;
    final wait = minCooldownSeconds - elapsed;
    return wait > 0 ? wait : 0;
  }

  String displayStatusSubtitle(DateTime now, int minCooldownSeconds) {
    if (accountStatus == AccountHealthStatus.abnormal) {
      final base = abnormalReason.isNotEmpty
          ? abnormalReason
          : abnormalType.label;
      if (abnormalType.autoRecoverable) {
        final rem = remainingRecoverSeconds(now);
        if (rem > 0) {
          return '$base · ${formatDurationShort(rem)}后自动恢复';
        }
        return '$base · 等待自动测试恢复';
      }
      return base;
    }
    if (isTotalLimitReached) {
      return '已达总限额（¥${formatAmount(totalLimit)}）';
    }
    if (isDailyLimitReached) {
      return '已达日限额（¥${formatAmount(dailyLimit)}）';
    }
    // 暂停时不展示状态文案，避免与右侧「暂停」标签重复。
    if (acceptStatus != AcceptStatus.receiving) {
      return '';
    }
    final wait = intervalWaitSeconds(now, minCooldownSeconds);
    if (wait > 0) {
      return '冷却中 (${wait}s)';
    }
    return '';
  }

  LocalAccount copyWith({
    String? externalId,
    String? nickname,
    String? product,
    int? weight,
    String? deviceId,
    String? deviceName,
    int? screenWidth,
    int? screenHeight,
    double? dpr,
    String? platform,
    int? maxTouchPoints,
    String? avatarUrl,
    String? rechargeTarget,
    String? userAgent,
    int? balance,
    int? todayAmount,
    int? yesterdayAmount,
    int? totalAmount,
    int? dailyLimit,
    int? totalLimit,
    int? todayOrderCount,
    int? todayPaidCount,
    int? yesterdayOrderCount,
    int? yesterdayPaidCount,
    int? activeUnpaidCount,
    AcceptStatus? acceptStatus,
    AccountHealthStatus? accountStatus,
    AccountAbnormalType? abnormalType,
    String? abnormalReason,
    DateTime? recoverAt,
    bool clearRecoverAt = false,
    DateTime? lastOrderAt,
    bool clearLastOrderAt = false,
  }) {
    return LocalAccount(
      id: id,
      externalId: externalId ?? this.externalId,
      nickname: nickname ?? this.nickname,
      product: product ?? this.product,
      weight: weight ?? this.weight,
      deviceId: deviceId ?? this.deviceId,
      deviceName: deviceName ?? this.deviceName,
      screenWidth: screenWidth ?? this.screenWidth,
      screenHeight: screenHeight ?? this.screenHeight,
      dpr: dpr ?? this.dpr,
      platform: platform ?? this.platform,
      maxTouchPoints: maxTouchPoints ?? this.maxTouchPoints,
      avatarUrl: avatarUrl ?? this.avatarUrl,
      rechargeTarget: rechargeTarget ?? this.rechargeTarget,
      userAgent: userAgent ?? this.userAgent,
      balance: balance ?? this.balance,
      todayAmount: todayAmount ?? this.todayAmount,
      yesterdayAmount: yesterdayAmount ?? this.yesterdayAmount,
      totalAmount: totalAmount ?? this.totalAmount,
      dailyLimit: dailyLimit ?? this.dailyLimit,
      totalLimit: totalLimit ?? this.totalLimit,
      todayOrderCount: todayOrderCount ?? this.todayOrderCount,
      todayPaidCount: todayPaidCount ?? this.todayPaidCount,
      yesterdayOrderCount: yesterdayOrderCount ?? this.yesterdayOrderCount,
      yesterdayPaidCount: yesterdayPaidCount ?? this.yesterdayPaidCount,
      activeUnpaidCount: activeUnpaidCount ?? this.activeUnpaidCount,
      acceptStatus: acceptStatus ?? this.acceptStatus,
      accountStatus: accountStatus ?? this.accountStatus,
      abnormalType: abnormalType ?? this.abnormalType,
      abnormalReason: abnormalReason ?? this.abnormalReason,
      recoverAt: clearRecoverAt ? null : (recoverAt ?? this.recoverAt),
      lastOrderAt: clearLastOrderAt ? null : (lastOrderAt ?? this.lastOrderAt),
      createdAt: createdAt,
    );
  }

  /// 本地缓存保留统计快照，上报账号时只发送可写字段。
  Map<String, dynamic> toSyncMap({bool includeStats = true}) => {
    'account_key': id,
    'product_name': product,
    'external_id': externalId,
    'nickname': nickname,
    'avatar_url': avatarUrl,
    'device_profile_id': deviceId,
    'device_profile_name': deviceName,
    'screen_width': screenWidth,
    'screen_height': screenHeight,
    'dpr': dpr,
    'platform': platform,
    'max_touch_points': maxTouchPoints,
    'user_agent': userAgent,
    'recharge_target': rechargeTarget,
    'weight': weight,
    'balance': balance,
    'daily_limit': dailyLimit,
    'total_limit': totalLimit,
    if (includeStats) ...{
      'today_amount': todayAmount,
      'yesterday_amount': yesterdayAmount,
      'total_amount': totalAmount,
      'today_order_count': todayOrderCount,
      'today_paid_count': todayPaidCount,
      'yesterday_order_count': yesterdayOrderCount,
      'yesterday_paid_count': yesterdayPaidCount,
    },
    'active_unpaid_count': activeUnpaidCount,
    'accept_status': acceptStatus == AcceptStatus.receiving
        ? 'ready'
        : 'paused',
    'account_status': accountStatus.name,
    'abnormal_type': abnormalType.name,
    'abnormal_reason': abnormalReason,
    'recover_at': recoverAt?.millisecondsSinceEpoch,
    'last_order_at': lastOrderAt?.millisecondsSinceEpoch,
    'created_at': createdAt.millisecondsSinceEpoch,
  };

  factory LocalAccount.fromSyncMap(Map<String, dynamic> map) {
    final key = (map['account_key'] ?? map['id'] ?? '').toString().trim();
    final recoverMs = (map['recover_at'] as num?)?.toInt();
    final lastOrderMs = (map['last_order_at'] as num?)?.toInt();
    final createdMs = (map['created_at'] as num?)?.toInt();
    return LocalAccount(
      id: key,
      externalId: (map['external_id'] ?? '').toString(),
      nickname: (map['nickname'] ?? '未命名账号').toString(),
      product: (map['product_name'] ?? map['product'] ?? '').toString(),
      weight: (map['weight'] as num?)?.toInt() ?? 100,
      deviceId: (map['device_profile_id'] ?? 'builtin_system').toString(),
      deviceName: (map['device_profile_name'] ?? '当前系统').toString(),
      screenWidth: (map['screen_width'] as num?)?.toInt() ?? 0,
      screenHeight: (map['screen_height'] as num?)?.toInt() ?? 0,
      dpr: (map['dpr'] as num?)?.toDouble() ?? 2.0,
      platform: (map['platform'] ?? '').toString(),
      maxTouchPoints: (map['max_touch_points'] as num?)?.toInt() ?? 0,
      avatarUrl: (map['avatar_url'] ?? '').toString(),
      rechargeTarget: (map['recharge_target'] ?? '').toString(),
      userAgent: (map['user_agent'] ?? '').toString(),
      balance: (map['balance'] as num?)?.toInt() ?? 0,
      todayAmount: (map['today_amount'] as num?)?.toInt() ?? 0,
      yesterdayAmount: (map['yesterday_amount'] as num?)?.toInt() ?? 0,
      totalAmount: (map['total_amount'] as num?)?.toInt() ?? 0,
      dailyLimit: (map['daily_limit'] as num?)?.toInt() ?? 0,
      totalLimit: (map['total_limit'] as num?)?.toInt() ?? 0,
      todayOrderCount: (map['today_order_count'] as num?)?.toInt() ?? 0,
      todayPaidCount: (map['today_paid_count'] as num?)?.toInt() ?? 0,
      yesterdayOrderCount: (map['yesterday_order_count'] as num?)?.toInt() ?? 0,
      yesterdayPaidCount: (map['yesterday_paid_count'] as num?)?.toInt() ?? 0,
      activeUnpaidCount: (map['active_unpaid_count'] as num?)?.toInt() ?? 0,
      acceptStatus: AcceptStatus.fromName(map['accept_status']?.toString()),
      accountStatus: AccountHealthStatus.fromName(
        map['account_status']?.toString(),
      ),
      abnormalType: AccountAbnormalType.fromName(
        map['abnormal_type']?.toString(),
      ),
      abnormalReason: (map['abnormal_reason'] ?? '').toString(),
      recoverAt: recoverMs != null && recoverMs > 0
          ? DateTime.fromMillisecondsSinceEpoch(recoverMs)
          : null,
      lastOrderAt: lastOrderMs != null && lastOrderMs > 0
          ? DateTime.fromMillisecondsSinceEpoch(lastOrderMs)
          : null,
      createdAt: createdMs != null && createdMs > 0
          ? DateTime.fromMillisecondsSinceEpoch(createdMs)
          : DateTime.now(),
    );
  }
}

/// 同步给服务端设备表的实时账号统计
class DeviceCapacitySummary {
  const DeviceCapacitySummary({
    required this.accountCount,
    required this.readyAccountCount,
    required this.freeSlots,
  });

  final int accountCount;
  final int readyAccountCount;
  final int freeSlots;
}

/// 本地订单 / 码池记录（金额单位：分）
class LocalOrderRecord {
  const LocalOrderRecord({
    required this.id,
    required this.accountId,
    required this.accountNickname,
    this.accountUid = '',
    this.product = '',
    required this.amount,
    required this.channel,
    required this.status,
    required this.isTest,
    this.tradeNo = '',
    this.payUrl = '',
    this.schemaUrl = '',
    this.orderNo = '',
    this.notifyStatus = NotifyServerStatus.none,
    this.notifyCount = 0,
    required this.expiresAt,
    required this.createdAt,
  });

  final String id;
  final String accountId;
  final String accountNickname;
  final String accountUid;
  final String product;
  final int amount;
  final PayChannel channel;
  final OrderRecordStatus status;
  final bool isTest;
  final String tradeNo;
  final String payUrl;
  final String schemaUrl;
  final String orderNo;
  final NotifyServerStatus notifyStatus;
  final int notifyCount;
  final DateTime expiresAt;
  final DateTime createdAt;

  bool isExpired(DateTime now) => !expiresAt.isAfter(now);

  bool isPoolAvailable(DateTime now) =>
      status == OrderRecordStatus.pending &&
      orderNo.isEmpty &&
      (payUrl.isNotEmpty || schemaUrl.isNotEmpty) &&
      expiresAt.isAfter(now);

  int remainingExpirySeconds(DateTime now) {
    final sec = expiresAt.difference(now).inSeconds;
    return sec > 0 ? sec : 0;
  }

  LocalOrderRecord copyWith({
    OrderRecordStatus? status,
    String? tradeNo,
    String? payUrl,
    String? schemaUrl,
    String? orderNo,
    NotifyServerStatus? notifyStatus,
    int? notifyCount,
  }) {
    return LocalOrderRecord(
      id: id,
      accountId: accountId,
      accountNickname: accountNickname,
      accountUid: accountUid,
      product: product,
      amount: amount,
      channel: channel,
      status: status ?? this.status,
      isTest: isTest,
      tradeNo: tradeNo ?? this.tradeNo,
      payUrl: payUrl ?? this.payUrl,
      schemaUrl: schemaUrl ?? this.schemaUrl,
      orderNo: orderNo ?? this.orderNo,
      notifyStatus: notifyStatus ?? this.notifyStatus,
      notifyCount: notifyCount ?? this.notifyCount,
      expiresAt: expiresAt,
      createdAt: createdAt,
    );
  }

  /// 转为服务端 WS 同步结构
  Map<String, dynamic> toSyncMap() => {
    'order_key': id,
    'order_no': orderNo,
    'product_name': product,
    'account_key': accountId,
    'account_nickname': accountNickname,
    'account_uid': accountUid,
    'trade_no': tradeNo,
    'amount': amount,
    'ptcode': channel.name,
    'pay_url': payUrl,
    'schema_url': schemaUrl,
    'status': status.name,
    'is_test': isTest,
    'expires_at': expiresAt.millisecondsSinceEpoch,
    'created_at': createdAt.millisecondsSinceEpoch,
  };

  /// 容错解析：服务端单条订单异常（如未知支付渠道）时跳过，不打断整批同步。
  static LocalOrderRecord? tryFromSyncMap(Map<String, dynamic> map) {
    try {
      return LocalOrderRecord.fromSyncMap(map);
    } catch (_) {
      return null;
    }
  }

  factory LocalOrderRecord.fromSyncMap(Map<String, dynamic> map) {
    final key = (map['order_key'] ?? map['order_no'] ?? map['id'] ?? '')
        .toString()
        .trim();
    final expiresMs = (map['expires_at'] as num?)?.toInt() ?? 0;
    final createdMs = (map['created_at'] as num?)?.toInt() ?? 0;
    final rawStatus = (map['status'] ?? 'pending').toString();
    final status = rawStatus == 'paid'
        ? OrderRecordStatus.paid
        : (rawStatus == 'expired' || rawStatus == 'failed')
        ? OrderRecordStatus.expired
        : OrderRecordStatus.pending;
    return LocalOrderRecord(
      id: key,
      accountId: (map['account_key'] ?? '').toString(),
      accountNickname: (map['account_nickname'] ?? '').toString(),
      accountUid: (map['account_uid'] ?? '').toString(),
      product: (map['product_name'] ?? map['product'] ?? '').toString(),
      amount: (map['amount'] as num?)?.toInt() ?? 0,
      channel:
          PayChannel.parse((map['ptcode'] ?? map['channel'])?.toString()) ??
          (throw const FormatException('无效支付渠道')),
      status: status,
      isTest: map['is_test'] == true || map['is_test'] == 1,
      tradeNo: (map['trade_no'] ?? '').toString(),
      payUrl: (map['pay_url'] ?? '').toString(),
      schemaUrl: (map['schema_url'] ?? '').toString(),
      orderNo: (map['order_no'] ?? '').toString(),
      notifyStatus: status == OrderRecordStatus.paid
          ? NotifyServerStatus.success
          : NotifyServerStatus.none,
      notifyCount: 0,
      expiresAt: expiresMs > 0
          ? DateTime.fromMillisecondsSinceEpoch(expiresMs)
          : DateTime.now(),
      createdAt: createdMs > 0
          ? DateTime.fromMillisecondsSinceEpoch(createdMs)
          : DateTime.now(),
    );
  }
}

class SchedulerConfig {
  const SchedulerConfig({
    this.minCooldownSeconds = 0,
    this.maxUnpaidPerAccount = 0,
    this.accountRecoverHours = 12,
    this.defaultDailyLimit = 0,
    this.defaultTotalLimit = 0,
    this.orderExpiryMinutes = 5,
  });

  final int minCooldownSeconds;
  final int maxUnpaidPerAccount;
  final int accountRecoverHours;
  final int defaultDailyLimit; // 分，0 表示不限
  final int defaultTotalLimit; // 分，0 表示不限
  final int orderExpiryMinutes;

  SchedulerConfig copyWith({
    int? minCooldownSeconds,
    int? maxUnpaidPerAccount,
    int? accountRecoverHours,
    int? defaultDailyLimit,
    int? defaultTotalLimit,
    int? orderExpiryMinutes,
  }) {
    return SchedulerConfig(
      minCooldownSeconds: minCooldownSeconds ?? this.minCooldownSeconds,
      maxUnpaidPerAccount: maxUnpaidPerAccount ?? this.maxUnpaidPerAccount,
      accountRecoverHours: accountRecoverHours ?? this.accountRecoverHours,
      defaultDailyLimit: defaultDailyLimit ?? this.defaultDailyLimit,
      defaultTotalLimit: defaultTotalLimit ?? this.defaultTotalLimit,
      orderExpiryMinutes: orderExpiryMinutes ?? this.orderExpiryMinutes,
    );
  }

  Map<String, dynamic> toJson() => {
    'minCooldownSeconds': minCooldownSeconds,
    'maxUnpaidPerAccount': maxUnpaidPerAccount,
    'accountRecoverHours': accountRecoverHours,
    'defaultDailyLimit': defaultDailyLimit,
    'defaultTotalLimit': defaultTotalLimit,
    'orderExpiryMinutes': orderExpiryMinutes,
  };

  factory SchedulerConfig.fromJson(Map<String, dynamic> json) {
    return SchedulerConfig(
      minCooldownSeconds: (json['minCooldownSeconds'] as num?)?.toInt() ?? 0,
      maxUnpaidPerAccount: (json['maxUnpaidPerAccount'] as num?)?.toInt() ?? 0,
      accountRecoverHours: (json['accountRecoverHours'] as num?)?.toInt() ?? 12,
      defaultDailyLimit:
          ((json['defaultDailyLimit'] ?? json['defaultDailyLimitFen']) as num?)
              ?.toInt() ??
          0,
      defaultTotalLimit:
          ((json['defaultTotalLimit'] ?? json['defaultTotalLimitFen']) as num?)
              ?.toInt() ??
          0,
      orderExpiryMinutes: (json['orderExpiryMinutes'] as num?)?.toInt() ?? 5,
    );
  }
}

final NumberFormat _amountFormat = NumberFormat('#,##0.00', 'zh_CN');
final DateFormat _timeFormat = DateFormat('HH:mm:ss');
final DateFormat _dateTimeFormat = DateFormat('MM-dd HH:mm:ss');

/// 审计日志分类
enum LogCategory {
  ws('WS 消息', BadgeTone.info),
  order('订单', BadgeTone.success),
  account('账号', BadgeTone.warn),
  system('系统', BadgeTone.neutral);

  const LogCategory(this.label, this.tone);

  final String label;
  final BadgeTone tone;

  static LogCategory fromName(String? raw) {
    for (final c in values) {
      if (c.name == raw) return c;
    }
    return LogCategory.system;
  }
}

/// 审计日志级别
enum LogLevel {
  info('INFO', BadgeTone.info),
  warn('WARN', BadgeTone.warn),
  error('ERROR', BadgeTone.danger);

  const LogLevel(this.label, this.tone);

  final String label;
  final BadgeTone tone;

  static LogLevel fromName(String? raw) {
    for (final l in values) {
      if (l.name == raw) return l;
    }
    return LogLevel.info;
  }
}

/// 本地 WS 与操作审计日志记录
class LocalLogEntry {
  const LocalLogEntry({
    required this.id,
    required this.category,
    required this.level,
    required this.action,
    required this.message,
    this.payload = '',
    required this.createdAt,
  });

  final String id;
  final LogCategory category;
  final LogLevel level;
  final String action;
  final String message;
  final String payload;
  final DateTime createdAt;
}

String formatAmount(int amount) => _amountFormat.format(amount / 100);
String formatClock(DateTime dt) => _timeFormat.format(dt);
String formatDateTimeShort(DateTime dt) => _dateTimeFormat.format(dt);

String formatDurationShort(int totalSeconds) {
  if (totalSeconds <= 0) return '0s';
  final hours = totalSeconds ~/ 3600;
  final minutes = (totalSeconds % 3600) ~/ 60;
  final seconds = totalSeconds % 60;
  if (hours > 0) {
    return minutes > 0 ? '${hours}h${minutes}m' : '${hours}h';
  }
  if (minutes > 0) {
    return '${minutes}m${seconds}s';
  }
  return '${seconds}s';
}
