import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart' show kIsWeb;

import '../models/client_models.dart';

/// 代理配置（预留，后续可直接映射到 Windows WebView2 --proxy-server 或原生代理）
class ProxyConfig {
  const ProxyConfig({
    this.enabled = false,
    this.type = 'direct',
    this.host = '',
    this.port = 0,
    this.username = '',
    this.password = '',
  });

  final bool enabled;
  final String type; // direct | http | socks5
  final String host;
  final int port;
  final String username;
  final String password;

  bool get isConfigured =>
      enabled && type != 'direct' && host.trim().isNotEmpty && port > 0;

  String get displayLabel {
    if (!isConfigured) return '直连（已预留代理位）';
    return '${type.toUpperCase()}://${host.trim()}:$port';
  }

  String? toBrowserArg() {
    if (!isConfigured) return null;
    final scheme = type == 'socks5' ? 'socks5' : 'http';
    return '--proxy-server=$scheme://${host.trim()}:$port';
  }

  ProxyConfig copyWith({
    bool? enabled,
    String? type,
    String? host,
    int? port,
    String? username,
    String? password,
  }) {
    return ProxyConfig(
      enabled: enabled ?? this.enabled,
      type: type ?? this.type,
      host: host ?? this.host,
      port: port ?? this.port,
      username: username ?? this.username,
      password: password ?? this.password,
    );
  }

  Map<String, dynamic> toJson() => {
    'enabled': enabled,
    'type': type,
    'host': host,
    'port': port,
    'username': username,
    'password': password,
  };

  factory ProxyConfig.fromJson(Map<String, dynamic>? json) {
    if (json == null) return const ProxyConfig();
    return ProxyConfig(
      enabled: json['enabled'] == true,
      type: (json['type'] as String?) ?? 'direct',
      host: (json['host'] as String?) ?? '',
      port: (json['port'] as num?)?.toInt() ?? 0,
      username: (json['username'] as String?) ?? '',
      password: (json['password'] as String?) ?? '',
    );
  }
}

/// Client Hints (navigator.userAgentData.brands) 条目
class UserAgentBrand {
  const UserAgentBrand({required this.brand, required this.version});

  final String brand;
  final String version;

  Map<String, dynamic> toJson() => {'brand': brand, 'version': version};

  factory UserAgentBrand.fromJson(Map<String, dynamic> json) {
    return UserAgentBrand(
      brand: (json['brand'] as String?) ?? '',
      version: (json['version'] as String?) ?? '',
    );
  }
}

/// 单会话独立持久化浏览器指纹（按 sessionId 绑定，客户端本地持久化）
class BrowserFingerprint {
  const BrowserFingerprint({
    required this.seed,
    required this.profileId,
    required this.profileName,
    required this.osFamily,
    required this.userAgent,
    this.uaFullVersion = '',
    this.brands = const [],
    this.platform = '',
    this.platformVersion = '',
    this.architecture = '',
    this.bitness = '64',
    this.mobile = false,
    this.model = '',
    this.screenWidth = 0,
    this.screenHeight = 0,
    this.availHeight = 0,
    this.colorDepth = 24,
    this.dpr = 2.0,
    this.maxTouchPoints = 0,
    this.hardwareConcurrency = 8,
    this.deviceMemory = 8,
    this.webglVendor = '',
    this.webglRenderer = '',
    this.languages = const ['zh-CN', 'zh', 'en-US', 'en'],
    this.timezone = 'Asia/Shanghai',
    this.standalone = false,
    this.noiseCanvas = true,
    this.noiseAudio = true,
    this.noiseWebgl = true,
    this.blockWebRtc = true,
    this.proxy = const ProxyConfig(),
  });

  final int seed;
  final String profileId;
  final String profileName;
  final String osFamily; // system | windows | macos | android | ios
  final String userAgent;
  final String uaFullVersion;
  final List<UserAgentBrand> brands;
  final String platform;
  final String platformVersion;
  final String architecture;
  final String bitness;
  final bool mobile;
  final String model;
  final int screenWidth;
  final int screenHeight;
  final int availHeight;
  final int colorDepth;
  final double dpr;
  final int maxTouchPoints;
  final int hardwareConcurrency;
  final int deviceMemory;
  final String webglVendor;
  final String webglRenderer;
  final List<String> languages;
  final String timezone;
  final bool standalone;
  final bool noiseCanvas;
  final bool noiseAudio;
  final bool noiseWebgl;
  final bool blockWebRtc;
  final ProxyConfig proxy;

  bool get isSystemDefault =>
      osFamily == 'system' &&
      userAgent.isEmpty &&
      screenWidth <= 0 &&
      platform.isEmpty;

  bool get overridesScreen => screenWidth > 0 && screenHeight > 0;

  String get screenLabel =>
      overridesScreen ? '$screenWidth×$screenHeight' : '跟随系统';

  String get seedHex =>
      '0x${(seed & 0xffffffff).toRadixString(16).toUpperCase().padLeft(8, '0')}';

  String get shortLabel {
    if (isSystemDefault) return '当前系统';
    final size = overridesScreen ? ' · $screenWidth×$screenHeight' : '';
    return '$profileName$size';
  }

  /// 转为轻量 DeviceProfile 快照（用于同步基础字段到 LocalAccount）
  DeviceProfile toDeviceProfile() => DeviceProfile(
    id: profileId,
    name: profileName,
    userAgent: userAgent,
    screenWidth: screenWidth,
    screenHeight: screenHeight,
    dpr: dpr,
    platform: platform,
    maxTouchPoints: maxTouchPoints,
  );

  BrowserFingerprint copyWith({
    int? seed,
    String? profileId,
    String? profileName,
    String? osFamily,
    String? userAgent,
    String? uaFullVersion,
    List<UserAgentBrand>? brands,
    String? platform,
    String? platformVersion,
    String? architecture,
    String? bitness,
    bool? mobile,
    String? model,
    int? screenWidth,
    int? screenHeight,
    int? availHeight,
    int? colorDepth,
    double? dpr,
    int? maxTouchPoints,
    int? hardwareConcurrency,
    int? deviceMemory,
    String? webglVendor,
    String? webglRenderer,
    List<String>? languages,
    String? timezone,
    bool? standalone,
    bool? noiseCanvas,
    bool? noiseAudio,
    bool? noiseWebgl,
    bool? blockWebRtc,
    ProxyConfig? proxy,
  }) {
    return BrowserFingerprint(
      seed: seed ?? this.seed,
      profileId: profileId ?? this.profileId,
      profileName: profileName ?? this.profileName,
      osFamily: osFamily ?? this.osFamily,
      userAgent: userAgent ?? this.userAgent,
      uaFullVersion: uaFullVersion ?? this.uaFullVersion,
      brands: brands ?? this.brands,
      platform: platform ?? this.platform,
      platformVersion: platformVersion ?? this.platformVersion,
      architecture: architecture ?? this.architecture,
      bitness: bitness ?? this.bitness,
      mobile: mobile ?? this.mobile,
      model: model ?? this.model,
      screenWidth: screenWidth ?? this.screenWidth,
      screenHeight: screenHeight ?? this.screenHeight,
      availHeight: availHeight ?? this.availHeight,
      colorDepth: colorDepth ?? this.colorDepth,
      dpr: dpr ?? this.dpr,
      maxTouchPoints: maxTouchPoints ?? this.maxTouchPoints,
      hardwareConcurrency: hardwareConcurrency ?? this.hardwareConcurrency,
      deviceMemory: deviceMemory ?? this.deviceMemory,
      webglVendor: webglVendor ?? this.webglVendor,
      webglRenderer: webglRenderer ?? this.webglRenderer,
      languages: languages ?? this.languages,
      timezone: timezone ?? this.timezone,
      standalone: standalone ?? this.standalone,
      noiseCanvas: noiseCanvas ?? this.noiseCanvas,
      noiseAudio: noiseAudio ?? this.noiseAudio,
      noiseWebgl: noiseWebgl ?? this.noiseWebgl,
      blockWebRtc: blockWebRtc ?? this.blockWebRtc,
      proxy: proxy ?? this.proxy,
    );
  }

  Map<String, dynamic> toJson() => {
    'seed': seed,
    'profile_id': profileId,
    'profile_name': profileName,
    'os_family': osFamily,
    'user_agent': userAgent,
    'ua_full_version': uaFullVersion,
    'brands': brands.map((b) => b.toJson()).toList(growable: false),
    'platform': platform,
    'platform_version': platformVersion,
    'architecture': architecture,
    'bitness': bitness,
    'mobile': mobile,
    'model': model,
    'screen_width': screenWidth,
    'screen_height': screenHeight,
    'avail_height': availHeight,
    'color_depth': colorDepth,
    'dpr': dpr,
    'max_touch_points': maxTouchPoints,
    'hardware_concurrency': hardwareConcurrency,
    'device_memory': deviceMemory,
    'webgl_vendor': webglVendor,
    'webgl_renderer': webglRenderer,
    'languages': languages,
    'timezone': timezone,
    'standalone': standalone,
    'noise_canvas': noiseCanvas,
    'noise_audio': noiseAudio,
    'noise_webgl': noiseWebgl,
    'block_webrtc': blockWebRtc,
    'proxy': proxy.toJson(),
  };

  factory BrowserFingerprint.fromJson(Map<String, dynamic> json) {
    final rawBrands = json['brands'];
    final brands = rawBrands is List
        ? rawBrands
              .whereType<Map>()
              .map((m) => UserAgentBrand.fromJson(Map<String, dynamic>.from(m)))
              .toList(growable: false)
        : const <UserAgentBrand>[];
    final rawLangs = json['languages'];
    final languages = rawLangs is List
        ? rawLangs.map((e) => e.toString()).where((e) => e.isNotEmpty).toList()
        : const ['zh-CN', 'zh', 'en-US', 'en'];
    final rawProxy = json['proxy'];
    return BrowserFingerprint(
      seed: (json['seed'] as num?)?.toInt() ?? 0,
      profileId: (json['profile_id'] as String?) ?? 'builtin_system',
      profileName: (json['profile_name'] as String?) ?? '当前系统',
      osFamily: (json['os_family'] as String?) ?? 'system',
      userAgent: (json['user_agent'] as String?) ?? '',
      uaFullVersion: (json['ua_full_version'] as String?) ?? '',
      brands: brands,
      platform: (json['platform'] as String?) ?? '',
      platformVersion: (json['platform_version'] as String?) ?? '',
      architecture: (json['architecture'] as String?) ?? '',
      bitness: (json['bitness'] as String?) ?? '64',
      mobile: json['mobile'] == true,
      model: (json['model'] as String?) ?? '',
      screenWidth: (json['screen_width'] as num?)?.toInt() ?? 0,
      screenHeight: (json['screen_height'] as num?)?.toInt() ?? 0,
      availHeight: (json['avail_height'] as num?)?.toInt() ?? 0,
      colorDepth: (json['color_depth'] as num?)?.toInt() ?? 24,
      dpr: (json['dpr'] as num?)?.toDouble() ?? 2.0,
      maxTouchPoints: (json['max_touch_points'] as num?)?.toInt() ?? 0,
      hardwareConcurrency: (json['hardware_concurrency'] as num?)?.toInt() ?? 8,
      deviceMemory: (json['device_memory'] as num?)?.toInt() ?? 8,
      webglVendor: (json['webgl_vendor'] as String?) ?? '',
      webglRenderer: (json['webgl_renderer'] as String?) ?? '',
      languages: languages.isEmpty
          ? const ['zh-CN', 'zh', 'en-US', 'en']
          : languages,
      timezone: (json['timezone'] as String?) ?? 'Asia/Shanghai',
      standalone: json['standalone'] == true,
      noiseCanvas: json['noise_canvas'] != false,
      noiseAudio: json['noise_audio'] != false,
      noiseWebgl: json['noise_webgl'] != false,
      blockWebRtc: json['block_webrtc'] != false,
      proxy: rawProxy is Map
          ? ProxyConfig.fromJson(Map<String, dynamic>.from(rawProxy))
          : const ProxyConfig(),
    );
  }
}

/// 确定性指纹生成器：同一模板 + 不同种子生成互不碰撞且内部参数强一致的指纹
class FingerprintGenerator {
  static final Random _secureRandom = Random.secure();

  static int nextSeed() => _secureRandom.nextInt(0x7fffffff) | 1;

  static String hostOsFamily() {
    if (kIsWeb) return 'windows';
    if (Platform.isWindows) return 'windows';
    if (Platform.isMacOS) return 'macos';
    if (Platform.isAndroid) return 'android';
    if (Platform.isIOS) return 'ios';
    return 'windows';
  }

  /// 判断目标模板是否与当前宿主引擎跨内核（用于 UI 温和提示）
  static bool isCrossKernel(String targetOsFamily) {
    if (targetOsFamily == 'system' || targetOsFamily.isEmpty) return false;
    final host = hostOsFamily();
    final hostWebKit = host == 'macos' || host == 'ios';
    final targetWebKit = targetOsFamily == 'ios';
    if (hostWebKit != targetWebKit) {
      // macOS 上 WKWebView 模拟 Chrome 同样存在引擎级差异
      return !(host == 'macos' && targetOsFamily == 'macos');
    }
    return false;
  }

  /// 优先推荐「当前系统」，其次同宿主平台，其余靠后。
  static int recommendPriority(DeviceProfile profile) {
    final fam = inferOsFamily(profile);
    if (fam == 'system') return 0;
    if (fam == hostOsFamily()) return 1;
    return 2;
  }

  /// 是否标注「推荐」标签（优先推荐当前系统）。
  static bool isRecommendedForHost(DeviceProfile profile) {
    return inferOsFamily(profile) == 'system';
  }

  static String inferOsFamily(DeviceProfile profile) {
    if (profile.id == 'builtin_system' ||
        (profile.userAgent.isEmpty &&
            profile.platform.isEmpty &&
            !profile.overridesScreen)) {
      return 'system';
    }
    final ua = profile.userAgent.toLowerCase();
    final plat = profile.platform.toLowerCase();
    if (ua.contains('iphone') ||
        ua.contains('ipad') ||
        plat.contains('iphone') ||
        plat.contains('ipad') ||
        profile.id == 'builtin_ios' ||
        profile.id == 'builtin_pwa') {
      return 'ios';
    }
    if (ua.contains('android') ||
        plat.contains('linux arm') ||
        profile.id == 'builtin_android') {
      return 'android';
    }
    if (ua.contains('macintosh') ||
        ua.contains('mac os x') ||
        plat.contains('mac') ||
        profile.id == 'builtin_macbook') {
      return 'macos';
    }
    if (ua.contains('windows') ||
        plat.contains('win') ||
        profile.id == 'builtin_windows') {
      return 'windows';
    }
    return hostOsFamily();
  }

  static const _chromeVersions = [
    ('126', '126.0.6478.183'),
    ('127', '127.0.6533.120'),
    ('128', '128.0.6613.138'),
    ('129', '129.0.6668.101'),
    ('130', '130.0.6723.117'),
    ('131', '131.0.6778.205'),
    ('132', '132.0.6834.160'),
    ('133', '133.0.6943.142'),
    ('134', '134.0.6998.89'),
    ('135', '135.0.7049.96'),
    ('136', '136.0.7103.93'),
  ];

  static const _edgeVersions = [
    ('128', '128.0.2739.79'),
    ('129', '129.0.2792.89'),
    ('130', '130.0.2849.80'),
    ('131', '131.0.2903.112'),
    ('132', '132.0.2957.140'),
    ('133', '133.0.3065.92'),
    ('134', '134.0.3124.72'),
    ('135', '135.0.3179.54'),
  ];

  static const _operaVersions = [
    ('129', '114', '114.0.5282.185'),
    ('130', '115', '115.0.5322.119'),
    ('131', '116', '116.0.5366.71'),
    ('132', '117', '117.0.5408.53'),
  ];

  static const _safariMacVersions = [
    ('17.4', '605.1.15'),
    ('17.5', '605.1.15'),
    ('17.6', '605.1.15'),
    ('18.0', '605.1.15'),
    ('18.1', '605.1.15'),
    ('18.2', '605.1.15'),
    ('18.3', '605.1.15'),
    ('18.4', '605.1.15'),
    ('18.5', '605.1.15'),
  ];

  static const _windowsScreens = [
    (1366, 768, 1.0),
    (1440, 900, 1.0),
    (1536, 864, 1.25),
    (1600, 900, 1.0),
    (1680, 1050, 1.0),
    (1920, 1080, 1.0),
    (1920, 1080, 1.25),
    (1920, 1080, 1.5),
    (2560, 1440, 1.0),
    (2560, 1440, 1.25),
    (2560, 1440, 1.5),
    (3840, 2160, 1.5),
    (3840, 2160, 2.0),
  ];

  static const _windowsPlatformVersions = [
    '10.0.0',
    '14.0.0',
    '15.0.0',
    '16.0.0',
  ];

  static const _windowsGpus = [
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce GTX 1660 SUPER Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 2060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (NVIDIA)',
      'ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (Intel)',
      'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (Intel)',
      'ANGLE (Intel, Intel(R) UHD Graphics 730 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (Intel)',
      'ANGLE (Intel, Intel(R) UHD Graphics 770 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (Intel)',
      'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (AMD)',
      'ANGLE (AMD, AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (AMD)',
      'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (AMD)',
      'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
    (
      'Google Inc. (AMD)',
      'ANGLE (AMD, AMD Radeon RX 7600 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    ),
  ];

  static const _macScreens = [
    (1280, 800, 2.0),
    (1440, 900, 2.0),
    (1470, 956, 2.0),
    (1512, 982, 2.0),
    (1680, 1050, 2.0),
    (1728, 1117, 2.0),
    (1920, 1080, 2.0),
    (2560, 1440, 2.0),
  ];

  static const _macPlatformVersions = [
    '13.6.7',
    '14.5.0',
    '14.6.1',
    '14.7.2',
    '15.0.1',
    '15.1.1',
    '15.2.0',
    '15.3.1',
  ];

  static const _macGpus = [
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M1, OpenGL 4.1)', 'arm'),
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M1 Pro, OpenGL 4.1)', 'arm'),
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M2, OpenGL 4.1)', 'arm'),
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M2 Pro, OpenGL 4.1)', 'arm'),
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M3, OpenGL 4.1)', 'arm'),
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M3 Pro, OpenGL 4.1)', 'arm'),
    ('Google Inc. (Apple)', 'ANGLE (Apple, Apple M4, OpenGL 4.1)', 'arm'),
    (
      'Google Inc. (Intel)',
      'ANGLE (Intel, Intel(R) Iris(TM) Plus Graphics 655, OpenGL 4.1)',
      'x86',
    ),
    (
      'Google Inc. (AMD)',
      'ANGLE (AMD, AMD Radeon Pro 5500M OpenGL Engine, OpenGL 4.1)',
      'x86',
    ),
  ];

  static const _androidModels = [
    ('Pixel 6', '13', 412, 915, 2.625, 'ARM', 'Mali-G78', false),
    ('Pixel 7', '14', 412, 915, 2.625, 'ARM', 'Mali-G710', false),
    ('Pixel 8', '14', 412, 915, 2.625, 'ARM', 'Mali-G715', false),
    ('Pixel 8 Pro', '15', 448, 998, 3.0, 'ARM', 'Mali-G715', false),
    ('Pixel 9', '15', 412, 915, 2.625, 'ARM', 'Mali-G715', false),
    ('SM-G991B', '13', 360, 800, 3.0, 'ARM', 'Mali-G78', true),
    ('SM-A546B', '14', 360, 800, 3.0, 'ARM', 'Mali-G68', true),
    ('SM-S908B', '14', 384, 824, 3.75, 'Qualcomm', 'Adreno (TM) 730', true),
    ('SM-S918B', '14', 384, 854, 3.0, 'Qualcomm', 'Adreno (TM) 740', true),
    ('SM-S928B', '15', 412, 915, 3.5, 'Qualcomm', 'Adreno (TM) 750', true),
    ('2211133C', '13', 393, 873, 2.75, 'Qualcomm', 'Adreno (TM) 740', false),
    ('23049RAD8C', '13', 393, 873, 2.75, 'Qualcomm', 'Adreno (TM) 725', false),
    ('23127PN0CC', '14', 393, 873, 3.0, 'Qualcomm', 'Adreno (TM) 750', false),
    ('24031PN0DC', '15', 412, 915, 3.0, 'Qualcomm', 'Adreno (TM) 750', false),
    ('PJD110', '15', 412, 919, 3.0, 'Qualcomm', 'Adreno (TM) 750', false),
    ('PHB110', '14', 412, 915, 3.0, 'Qualcomm', 'Adreno (TM) 740', false),
    ('CPH2581', '14', 412, 915, 3.0, 'Qualcomm', 'Adreno (TM) 750', false),
    ('V2307A', '14', 393, 873, 3.0, 'Qualcomm', 'Adreno (TM) 740', false),
    ('V2324A', '14', 393, 873, 3.0, 'ARM', 'Mali-G720 Immortalis MP12', false),
    ('V2405A', '15', 412, 915, 3.0, 'ARM', 'Immortalis-G925 MC12', false),
    ('PGT-AN10', '14', 400, 888, 3.0, 'Qualcomm', 'Adreno (TM) 740', false),
    ('BVL-AN16', '15', 412, 915, 3.0, 'Qualcomm', 'Adreno (TM) 750', false),
  ];

  static const _samsungBrowserVersions = [
    ('125', '25.0'),
    ('127', '26.0'),
    ('130', '27.0'),
  ];

  static const _iosVersions = [
    ('16_6', '16.6'),
    ('16_7', '16.7'),
    ('17_2', '17.2'),
    ('17_4', '17.4'),
    ('17_5', '17.5'),
    ('17_6', '17.6'),
    ('18_0', '18.0'),
    ('18_1', '18.1'),
    ('18_2', '18.2'),
    ('18_3', '18.3'),
    ('18_4', '18.4'),
    ('18_5', '18.5'),
  ];

  static const _iosScreens = [
    (375, 667, 2.0),
    (375, 812, 3.0),
    (390, 844, 3.0),
    (393, 852, 3.0),
    (402, 874, 3.0),
    (414, 896, 2.0),
    (414, 896, 3.0),
    (428, 926, 3.0),
    (430, 932, 3.0),
    (440, 956, 3.0),
  ];

  static List<UserAgentBrand> _chromiumBrands(
    String productBrand,
    String productMajor,
    String chromiumMajor,
  ) => [
    const UserAgentBrand(brand: 'Not(A:Brand', version: '99'),
    UserAgentBrand(brand: productBrand, version: productMajor),
    UserAgentBrand(brand: 'Chromium', version: chromiumMajor),
  ];

  /// 按设备模板和种子生成一套完整、强一致的 BrowserFingerprint
  static BrowserFingerprint generate(
    DeviceProfile profile, {
    int? seed,
    ProxyConfig proxy = const ProxyConfig(),
  }) {
    final effectiveSeed = (seed != null && seed != 0) ? seed : nextSeed();
    final rng = Random(effectiveSeed);
    final family = inferOsFamily(profile);

    if (family == 'system') {
      return BrowserFingerprint(
        seed: effectiveSeed,
        profileId: profile.id,
        profileName: profile.name,
        osFamily: 'system',
        userAgent: '',
        screenWidth: 0,
        screenHeight: 0,
        availHeight: 0,
        dpr: profile.dpr,
        platform: '',
        maxTouchPoints: 0,
        noiseCanvas: false,
        noiseAudio: false,
        noiseWebgl: false,
        blockWebRtc: false,
        proxy: proxy,
      );
    }

    final chrome = _chromeVersions[rng.nextInt(_chromeVersions.length)];
    final coresDesktop = const [4, 6, 8, 12, 16];
    final memDesktop = const [8, 16, 32];

    switch (family) {
      case 'windows':
        final scr = _windowsScreens[rng.nextInt(_windowsScreens.length)];
        final gpu = _windowsGpus[rng.nextInt(_windowsGpus.length)];
        final platVer =
            _windowsPlatformVersions[rng.nextInt(
              _windowsPlatformVersions.length,
            )];
        // 60% Chrome, 30% Edge, 10% Opera（均基于 Chromium，与 WebView2 引擎一致）
        final browserRoll = rng.nextInt(10);
        final String ua;
        final String fullVer;
        final List<UserAgentBrand> brands;
        if (browserRoll < 6) {
          ua =
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome.$1}.0.0.0 Safari/537.36';
          fullVer = chrome.$2;
          brands = _chromiumBrands('Google Chrome', chrome.$1, chrome.$1);
        } else if (browserRoll < 9) {
          final edge = _edgeVersions[rng.nextInt(_edgeVersions.length)];
          ua =
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${edge.$1}.0.0.0 Safari/537.36 Edg/${edge.$1}.0.0.0';
          fullVer = edge.$2;
          brands = _chromiumBrands('Microsoft Edge', edge.$1, edge.$1);
        } else {
          final opr = _operaVersions[rng.nextInt(_operaVersions.length)];
          ua =
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${opr.$1}.0.0.0 Safari/537.36 OPR/${opr.$2}.0.0.0';
          fullVer = opr.$3;
          brands = _chromiumBrands('Opera', opr.$2, opr.$1);
        }
        return BrowserFingerprint(
          seed: effectiveSeed,
          profileId: profile.id,
          profileName: profile.name,
          osFamily: 'windows',
          userAgent: ua,
          uaFullVersion: fullVer,
          brands: brands,
          platform: 'Win32',
          platformVersion: platVer,
          architecture: 'x86',
          bitness: '64',
          mobile: false,
          model: '',
          screenWidth: scr.$1,
          screenHeight: scr.$2,
          availHeight: max(scr.$2 - 40, 0),
          colorDepth: 24,
          dpr: scr.$3,
          maxTouchPoints: 0,
          hardwareConcurrency: coresDesktop[rng.nextInt(coresDesktop.length)],
          deviceMemory: memDesktop[rng.nextInt(memDesktop.length)],
          webglVendor: gpu.$1,
          webglRenderer: gpu.$2,
          proxy: proxy,
        );

      case 'macos':
        final scr = _macScreens[rng.nextInt(_macScreens.length)];
        final gpu = _macGpus[rng.nextInt(_macGpus.length)];
        final platVer =
            _macPlatformVersions[rng.nextInt(_macPlatformVersions.length)];
        // 50% Chrome, 35% Safari, 15% Edge
        final browserRoll = rng.nextInt(20);
        final String ua;
        final String fullVer;
        final List<UserAgentBrand> brands;
        final int memory;
        if (browserRoll < 10) {
          ua =
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome.$1}.0.0.0 Safari/537.36';
          fullVer = chrome.$2;
          brands = _chromiumBrands('Google Chrome', chrome.$1, chrome.$1);
          memory = memDesktop[rng.nextInt(memDesktop.length)];
        } else if (browserRoll < 17) {
          final saf =
              _safariMacVersions[rng.nextInt(_safariMacVersions.length)];
          ua =
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/${saf.$2} (KHTML, like Gecko) Version/${saf.$1} Safari/${saf.$2}';
          fullVer = '';
          brands = const []; // Safari 不暴露 navigator.userAgentData
          memory = 0; // Safari 不暴露 navigator.deviceMemory
        } else {
          final edge = _edgeVersions[rng.nextInt(_edgeVersions.length)];
          ua =
              'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${edge.$1}.0.0.0 Safari/537.36 Edg/${edge.$1}.0.0.0';
          fullVer = edge.$2;
          brands = _chromiumBrands('Microsoft Edge', edge.$1, edge.$1);
          memory = memDesktop[rng.nextInt(memDesktop.length)];
        }
        return BrowserFingerprint(
          seed: effectiveSeed,
          profileId: profile.id,
          profileName: profile.name,
          osFamily: 'macos',
          userAgent: ua,
          uaFullVersion: fullVer,
          brands: brands,
          platform: 'MacIntel',
          platformVersion: platVer,
          architecture: gpu.$3,
          bitness: '64',
          mobile: false,
          model: '',
          screenWidth: scr.$1,
          screenHeight: scr.$2,
          availHeight: max(scr.$2 - 25, 0),
          colorDepth: 30,
          dpr: scr.$3,
          maxTouchPoints: 0,
          hardwareConcurrency: const [8, 10, 12, 14][rng.nextInt(4)],
          deviceMemory: memory,
          webglVendor: gpu.$1,
          webglRenderer: gpu.$2,
          proxy: proxy,
        );

      case 'android':
        final dev = _androidModels[rng.nextInt(_androidModels.length)];
        final isSamsung = dev.$8;
        final browserRoll = rng.nextInt(10);
        final String ua;
        final String fullVer;
        final List<UserAgentBrand> brands;
        if (isSamsung && browserRoll >= 5 && browserRoll < 8) {
          final sb =
              _samsungBrowserVersions[rng.nextInt(
                _samsungBrowserVersions.length,
              )];
          ua =
              'Mozilla/5.0 (Linux; Android ${dev.$2}; ${dev.$1}) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/${sb.$2} Chrome/${sb.$1}.0.0.0 Mobile Safari/537.36';
          fullVer = '${sb.$1}.0.0.0';
          brands = _chromiumBrands(
            'Samsung Internet',
            sb.$2.split('.').first,
            sb.$1,
          );
        } else if (browserRoll >= 8) {
          final edge = _edgeVersions[rng.nextInt(_edgeVersions.length)];
          ua =
              'Mozilla/5.0 (Linux; Android ${dev.$2}; ${dev.$1}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${edge.$1}.0.0.0 Mobile Safari/537.36 EdgA/${edge.$1}.0.0.0';
          fullVer = edge.$2;
          brands = _chromiumBrands('Microsoft Edge', edge.$1, edge.$1);
        } else {
          ua =
              'Mozilla/5.0 (Linux; Android ${dev.$2}; ${dev.$1}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome.$1}.0.0.0 Mobile Safari/537.36';
          fullVer = chrome.$2;
          brands = _chromiumBrands('Google Chrome', chrome.$1, chrome.$1);
        }
        return BrowserFingerprint(
          seed: effectiveSeed,
          profileId: profile.id,
          profileName: profile.name,
          osFamily: 'android',
          userAgent: ua,
          uaFullVersion: fullVer,
          brands: brands,
          platform: 'Linux armv8l',
          platformVersion: '${dev.$2}.0.0',
          architecture: 'arm',
          bitness: '64',
          mobile: true,
          model: dev.$1,
          screenWidth: dev.$3,
          screenHeight: dev.$4,
          availHeight: dev.$4,
          colorDepth: 24,
          dpr: dev.$5,
          maxTouchPoints: 5,
          hardwareConcurrency: const [6, 8][rng.nextInt(2)],
          deviceMemory: const [6, 8, 12][rng.nextInt(3)],
          webglVendor: dev.$6,
          webglRenderer: dev.$7,
          proxy: proxy,
        );

      case 'ios':
      default:
        final isPwa = profile.id == 'builtin_pwa';
        final ver = _iosVersions[rng.nextInt(_iosVersions.length)];
        final scr = _iosScreens[rng.nextInt(_iosScreens.length)];
        // PWA 使用真机 iOS 主屏幕 WebApp UA（不含 Version/Safari）；普通 iPhone 随机 70% Safari / 20% CriOS / 10% EdgiOS
        final browserRoll = rng.nextInt(10);
        final String ua;
        if (isPwa) {
          ua =
              'Mozilla/5.0 (iPhone; CPU iPhone OS ${ver.$1} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
        } else if (browserRoll < 7) {
          ua =
              'Mozilla/5.0 (iPhone; CPU iPhone OS ${ver.$1} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${ver.$2} Mobile/15E148 Safari/604.1';
        } else if (browserRoll < 9) {
          ua =
              'Mozilla/5.0 (iPhone; CPU iPhone OS ${ver.$1} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/${chrome.$2} Mobile/15E148 Safari/604.1';
        } else {
          final edge = _edgeVersions[rng.nextInt(_edgeVersions.length)];
          ua =
              'Mozilla/5.0 (iPhone; CPU iPhone OS ${ver.$1} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/${edge.$2} Mobile/15E148 Safari/604.1';
        }
        return BrowserFingerprint(
          seed: effectiveSeed,
          profileId: profile.id,
          profileName: profile.name,
          osFamily: 'ios',
          userAgent: ua,
          uaFullVersion: '',
          brands: const [], // iOS WebKit 不暴露 navigator.userAgentData
          platform: 'iPhone',
          platformVersion: ver.$2,
          architecture: 'arm',
          bitness: '64',
          mobile: true,
          model: 'iPhone',
          screenWidth: scr.$1,
          screenHeight: scr.$2,
          availHeight: scr.$2,
          colorDepth: 24,
          dpr: scr.$3,
          maxTouchPoints: 5,
          hardwareConcurrency: const [4, 6][rng.nextInt(2)],
          deviceMemory: 0, // iOS WebKit 不暴露 navigator.deviceMemory
          webglVendor: 'Apple Inc.',
          webglRenderer: 'Apple GPU',
          standalone: isPwa,
          proxy: proxy,
        );
    }
  }
}

/// 生成 AT_DOCUMENT_START 专业指纹注入脚本（含 Seeded 确定性噪声、Client Hints、WebGL、WebRTC、iframe 防逃逸）
class FingerprintScriptBuilder {
  static String build(BrowserFingerprint fp) {
    if (fp.isSystemDefault) return '';

    final cfg = jsonEncode({
      'seed': fp.seed & 0xffffffff,
      'osFamily': fp.osFamily,
      'userAgent': fp.userAgent,
      'uaFullVersion': fp.uaFullVersion,
      'brands': fp.brands.map((b) => b.toJson()).toList(growable: false),
      'platform': fp.platform,
      'platformVersion': fp.platformVersion,
      'architecture': fp.architecture,
      'bitness': fp.bitness,
      'mobile': fp.mobile,
      'model': fp.model,
      'screenWidth': fp.screenWidth,
      'screenHeight': fp.screenHeight,
      'availHeight': fp.availHeight > 0 ? fp.availHeight : fp.screenHeight,
      'colorDepth': fp.colorDepth,
      'dpr': fp.dpr,
      'maxTouchPoints': fp.maxTouchPoints,
      'hardwareConcurrency': fp.hardwareConcurrency,
      'deviceMemory': fp.deviceMemory,
      'webglVendor': fp.webglVendor,
      'webglRenderer': fp.webglRenderer,
      'languages': fp.languages,
      'standalone': fp.standalone,
      'noiseCanvas': fp.noiseCanvas,
      'noiseAudio': fp.noiseAudio,
      'noiseWebgl': fp.noiseWebgl,
      'blockWebRtc': fp.blockWebRtc,
    });

    return '''
(() => {
  const CFG = $cfg;
  const PATCHED = Symbol.for('__grupay_fp_patched__');

  function makePrng(seed) {
    let a = (seed >>> 0) || 1;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function patchWindow(win) {
    if (!win) return;
    try {
      if (win[PATCHED]) return;
      Object.defineProperty(win, PATCHED, { value: true, enumerable: false, configurable: false });
    } catch { return; }

    const nativeStrings = new WeakMap();
    const origToString = win.Function.prototype.toString;
    const maskedToString = function toString() {
      return nativeStrings.has(this) ? nativeStrings.get(this) : origToString.call(this);
    };
    nativeStrings.set(maskedToString, 'function toString() { [native code] }');
    try {
      Object.defineProperty(win.Function.prototype, 'toString', {
        value: maskedToString,
        writable: true,
        configurable: true,
      });
    } catch {}

    const maskFn = (fn, name) => {
      try { Object.defineProperty(fn, 'name', { value: name, configurable: true }); } catch {}
      nativeStrings.set(fn, 'function ' + name + '() { [native code] }');
      return fn;
    };

    const makeGetter = (prop, val) => {
      const fn = function() { return val; };
      return maskFn(fn, 'get ' + prop);
    };

    const defineProto = (obj, prop, val) => {
      if (!obj) return;
      const proto = Object.getPrototypeOf(obj) || obj;
      const target = Object.prototype.hasOwnProperty.call(proto, prop) ? proto : obj;
      const desc = Object.getOwnPropertyDescriptor(target, prop);
      if (desc && desc.configurable === false) return;
      try {
        Object.defineProperty(target, prop, {
          get: makeGetter(prop, val),
          enumerable: desc ? desc.enumerable : true,
          configurable: true,
        });
      } catch {}
    };

    const defineOwn = (obj, prop, val) => {
      if (!obj) return;
      const desc = Object.getOwnPropertyDescriptor(obj, prop);
      if (desc && desc.configurable === false) return;
      try {
        Object.defineProperty(obj, prop, {
          get: makeGetter(prop, val),
          enumerable: desc ? desc.enumerable : true,
          configurable: true,
        });
      } catch {}
    };

    // 1. Screen & Viewport
    if (CFG.screenWidth > 0 && CFG.screenHeight > 0) {
      const w = CFG.screenWidth, h = CFG.screenHeight, ah = CFG.availHeight || h;
      if (win.screen) {
        defineProto(win.screen, 'width', w);
        defineProto(win.screen, 'height', h);
        defineProto(win.screen, 'availWidth', w);
        defineProto(win.screen, 'availHeight', ah);
        defineProto(win.screen, 'colorDepth', CFG.colorDepth || 24);
        defineProto(win.screen, 'pixelDepth', CFG.colorDepth || 24);
      }
      defineOwn(win, 'outerWidth', w);
      defineOwn(win, 'outerHeight', h);
      defineOwn(win, 'devicePixelRatio', CFG.dpr || 2);
    }

    // 2. Navigator identity & hardware
    const nav = win.navigator;
    if (nav) {
      if (CFG.userAgent) defineProto(nav, 'userAgent', CFG.userAgent);
      if (CFG.platform) defineProto(nav, 'platform', CFG.platform);
      defineProto(nav, 'maxTouchPoints', CFG.maxTouchPoints || 0);
      defineProto(nav, 'webdriver', false);
      if (CFG.hardwareConcurrency > 0) {
        defineProto(nav, 'hardwareConcurrency', CFG.hardwareConcurrency);
      }
      if (CFG.deviceMemory > 0) {
        defineProto(nav, 'deviceMemory', CFG.deviceMemory);
      }
      if (Array.isArray(CFG.languages) && CFG.languages.length > 0) {
        const langs = Object.freeze([...CFG.languages]);
        defineProto(nav, 'languages', langs);
        defineProto(nav, 'language', langs[0]);
      }
      if (CFG.standalone) {
        const navProto = Object.getPrototypeOf(nav) || nav;
        defineOwn(navProto, 'standalone', true);
      }

      // 3. Client Hints (navigator.userAgentData)
      if (Array.isArray(CFG.brands) && CFG.brands.length > 0) {
        const chPlatform = CFG.osFamily === 'windows'
          ? 'Windows'
          : CFG.osFamily === 'macos'
            ? 'macOS'
            : CFG.osFamily === 'android'
              ? 'Android'
              : 'Windows';
        const frozenBrands = Object.freeze(CFG.brands.map(b => Object.freeze({ brand: b.brand, version: b.version })));
        const fullVersionList = Object.freeze(
          CFG.brands.map(b => Object.freeze({
            brand: b.brand,
            version: b.brand === 'Not(A:Brand' ? '99.0.0.0' : (CFG.uaFullVersion || b.version + '.0.0.0'),
          }))
        );
        const getHighEntropyValues = maskFn(function getHighEntropyValues(hints) {
          const out = {
            brands: frozenBrands,
            mobile: Boolean(CFG.mobile),
            platform: chPlatform,
          };
          const list = Array.isArray(hints) ? hints : [];
          for (const k of list) {
            if (k === 'architecture') out.architecture = CFG.architecture || 'x86';
            else if (k === 'bitness') out.bitness = CFG.bitness || '64';
            else if (k === 'model') out.model = CFG.model || '';
            else if (k === 'platformVersion') out.platformVersion = CFG.platformVersion || '10.0.0';
            else if (k === 'uaFullVersion') out.uaFullVersion = CFG.uaFullVersion || '';
            else if (k === 'fullVersionList') out.fullVersionList = fullVersionList;
            else if (k === 'wow64') out.wow64 = false;
          }
          return Promise.resolve(out);
        }, 'getHighEntropyValues');
        const toJSON = maskFn(function toJSON() {
          return { brands: frozenBrands, mobile: Boolean(CFG.mobile), platform: chPlatform };
        }, 'toJSON');
        const uaData = Object.create(Object.prototype, {
          brands: { get: makeGetter('brands', frozenBrands), enumerable: true, configurable: true },
          mobile: { get: makeGetter('mobile', Boolean(CFG.mobile)), enumerable: true, configurable: true },
          platform: { get: makeGetter('platform', chPlatform), enumerable: true, configurable: true },
          getHighEntropyValues: { value: getHighEntropyValues, enumerable: true, configurable: true },
          toJSON: { value: toJSON, enumerable: true, configurable: true },
        });
        defineProto(nav, 'userAgentData', uaData);
      }
    }

    // 4. matchMedia pointer/hover consistency
    if (typeof win.matchMedia === 'function') {
      const origMatchMedia = win.matchMedia.bind(win);
      const isTouch = Boolean(CFG.mobile) || (CFG.maxTouchPoints || 0) > 0;
      const wrappedMatchMedia = maskFn(function matchMedia(query) {
        const res = origMatchMedia(query);
        const q = String(query || '').toLowerCase().replace(/\\s+/g, '');
        let override = null;
        if (q === '(pointer:coarse)' || q === '(any-pointer:coarse)') override = isTouch;
        else if (q === '(pointer:fine)' || q === '(any-pointer:fine)') override = !isTouch;
        else if (q === '(hover:hover)' || q === '(any-hover:hover)') override = !isTouch;
        else if (q === '(hover:none)' || q === '(any-hover:none)') override = isTouch;
        else if (CFG.standalone && q.includes('(display-mode:standalone)')) override = true;
        else if (
          CFG.standalone &&
          (q.includes('(display-mode:browser)') ||
            q.includes('(display-mode:minimal-ui)') ||
            q.includes('(display-mode:fullscreen)'))
        ) override = false;
        if (override === null) return res;
        return new Proxy(res, {
          get(target, prop) {
            if (prop === 'matches') return override;
            const v = Reflect.get(target, prop, target);
            return typeof v === 'function' ? v.bind(target) : v;
          },
        });
      }, 'matchMedia');
      try {
        Object.defineProperty(win, 'matchMedia', { value: wrappedMatchMedia, writable: true, configurable: true });
      } catch {}
    }

    // 5. WebGL Vendor/Renderer + deterministic pixel noise
    const patchWebGL = (Ctor) => {
      if (!Ctor || !Ctor.prototype) return;
      const origGetParam = Ctor.prototype.getParameter;
      if (typeof origGetParam === 'function' && (CFG.webglVendor || CFG.webglRenderer)) {
        const wrappedGetParam = maskFn(function getParameter(param) {
          if (param === 37445 && CFG.webglVendor) return CFG.webglVendor;
          if (param === 37446 && CFG.webglRenderer) return CFG.webglRenderer;
          return origGetParam.call(this, param);
        }, 'getParameter');
        try {
          Object.defineProperty(Ctor.prototype, 'getParameter', {
            value: wrappedGetParam,
            writable: true,
            configurable: true,
          });
        } catch {}
      }
      if (CFG.noiseWebgl && typeof Ctor.prototype.readPixels === 'function') {
        const origReadPixels = Ctor.prototype.readPixels;
        const wrappedReadPixels = maskFn(function readPixels(x, y, width, height, format, type, pixels) {
          const ret = origReadPixels.apply(this, arguments);
          try {
            if (pixels && pixels.length >= 16) {
              const rand = makePrng(CFG.seed ^ (width * 31 + height * 17));
              const stride = Math.max(4, Math.floor(pixels.length / 16));
              for (let i = 0; i < pixels.length; i += stride) {
                const delta = rand() > 0.5 ? 1 : -1;
                const next = pixels[i] + delta;
                if (next >= 0 && next <= 255) pixels[i] = next;
              }
            }
          } catch {}
          return ret;
        }, 'readPixels');
        try {
          Object.defineProperty(Ctor.prototype, 'readPixels', {
            value: wrappedReadPixels,
            writable: true,
            configurable: true,
          });
        } catch {}
      }
    };
    patchWebGL(win.WebGLRenderingContext);
    patchWebGL(win.WebGL2RenderingContext);

    // 6. Canvas 2D deterministic seeded noise
    if (CFG.noiseCanvas && win.CanvasRenderingContext2D && win.HTMLCanvasElement) {
      const ctxProto = win.CanvasRenderingContext2D.prototype;
      const origGetImageData = ctxProto.getImageData;
      const applyCanvasNoise = (imageData, w, h) => {
        const d = imageData && imageData.data;
        if (!d || d.length < 16) return;
        const rand = makePrng(CFG.seed ^ (w * 131 + h * 17));
        const points = Math.min(8, Math.max(2, Math.floor(d.length / 4096)));
        for (let k = 0; k < points; k++) {
          const px = Math.floor(rand() * (d.length / 4)) * 4;
          if (d[px + 3] === 0) continue;
          const ch = Math.floor(rand() * 3);
          const delta = rand() > 0.5 ? 1 : -1;
          const val = d[px + ch] + delta;
          if (val >= 0 && val <= 255) d[px + ch] = val;
        }
      };
      if (typeof origGetImageData === 'function') {
        const wrappedGetImageData = maskFn(function getImageData(sx, sy, sw, sh) {
          const data = origGetImageData.apply(this, arguments);
          try { applyCanvasNoise(data, sw, sh); } catch {}
          return data;
        }, 'getImageData');
        try {
          Object.defineProperty(ctxProto, 'getImageData', {
            value: wrappedGetImageData,
            writable: true,
            configurable: true,
          });
        } catch {}
      }
      const origToDataURL = win.HTMLCanvasElement.prototype.toDataURL;
      if (typeof origToDataURL === 'function') {
        const wrappedToDataURL = maskFn(function toDataURL() {
          try {
            if (this.width > 0 && this.height > 0 && this.width * this.height <= 262144) {
              const ctx = this.getContext('2d');
              if (ctx) {
                const img = origGetImageData.call(ctx, 0, 0, this.width, this.height);
                applyCanvasNoise(img, this.width, this.height);
                ctx.putImageData(img, 0, 0);
              }
            }
          } catch {}
          return origToDataURL.apply(this, arguments);
        }, 'toDataURL');
        try {
          Object.defineProperty(win.HTMLCanvasElement.prototype, 'toDataURL', {
            value: wrappedToDataURL,
            writable: true,
            configurable: true,
          });
        } catch {}
      }
    }

    // 7. AudioContext deterministic seeded noise
    if (CFG.noiseAudio && win.AudioBuffer && win.AudioBuffer.prototype) {
      const origGetChannelData = win.AudioBuffer.prototype.getChannelData;
      const noisyBuffers = new WeakSet();
      if (typeof origGetChannelData === 'function') {
        const wrappedGetChannelData = maskFn(function getChannelData(channel) {
          const arr = origGetChannelData.apply(this, arguments);
          try {
            if (arr && arr.length > 0 && !noisyBuffers.has(this)) {
              noisyBuffers.add(this);
              const rand = makePrng(CFG.seed ^ (arr.length * 7 + (channel || 0)));
              const step = Math.max(1, Math.floor(arr.length / 64));
              for (let i = 0; i < arr.length; i += step) {
                arr[i] = arr[i] + (rand() - 0.5) * 1e-7;
              }
            }
          } catch {}
          return arr;
        }, 'getChannelData');
        try {
          Object.defineProperty(win.AudioBuffer.prototype, 'getChannelData', {
            value: wrappedGetChannelData,
            writable: true,
            configurable: true,
          });
        } catch {}
      }
    }

    // 8. WebRTC local IP leak protection
    if (CFG.blockWebRtc && typeof win.RTCPeerConnection === 'function') {
      const OrigRTC = win.RTCPeerConnection;
      const WrappedRTC = function RTCPeerConnection(config, constraints) {
        const nextConfig = Object.assign({}, config || {}, { iceTransportPolicy: 'relay' });
        return new OrigRTC(nextConfig, constraints);
      };
      WrappedRTC.prototype = OrigRTC.prototype;
      maskFn(WrappedRTC, 'RTCPeerConnection');
      try {
        Object.defineProperty(win, 'RTCPeerConnection', {
          value: WrappedRTC,
          writable: true,
          configurable: true,
        });
      } catch {}
    }

    // 9. Prevent about:blank iframe fingerprint escape
    if (win.HTMLIFrameElement && win.HTMLIFrameElement.prototype) {
      const descWin = Object.getOwnPropertyDescriptor(win.HTMLIFrameElement.prototype, 'contentWindow');
      if (descWin && typeof descWin.get === 'function' && descWin.configurable !== false) {
        const origGetWin = descWin.get;
        const wrappedGetWin = maskFn(function contentWindow() {
          const child = origGetWin.call(this);
          try { if (child) patchWindow(child); } catch {}
          return child;
        }, 'get contentWindow');
        try {
          Object.defineProperty(win.HTMLIFrameElement.prototype, 'contentWindow', {
            get: wrappedGetWin,
            enumerable: descWin.enumerable,
            configurable: true,
          });
        } catch {}
      }
    }
  }

  patchWindow(window);
})();
''';
  }
}
