import 'dart:convert';

import 'package:crypto/crypto.dart';

/// 缓存只保留登录产品、源码和服务端摘要。旧版脚本不支持 wechat，升级后重新登录获取。
class SiteScriptManager {
  String activeProduct = '';
  String _product = '';
  String _source = '';
  String _digest = '';

  String get activeSource => activeProduct == _product ? _source : '';

  /// 当前生效脚本的摘要，用于与服务端比对是否需要刷新。
  String get activeDigest => activeProduct == _product ? _digest : '';

  void load(String product, String source, String digest) {
    if (product.isEmpty ||
        source.trim().isEmpty ||
        sha256.convert(utf8.encode(source)).toString() != digest) {
      throw const FormatException('产品脚本内容与服务端摘要不一致');
    }
    _product = product;
    _source = source;
    _digest = digest;
  }

  String serialize() =>
      jsonEncode({'product': _product, 'source': _source, 'sha256': _digest});

  void loadFromJsonString(String raw) {
    try {
      final data = jsonDecode(raw);
      if (data case {
        'product': String product,
        'source': String source,
        'sha256': String digest,
      }) {
        load(product, source, digest);
      }
    } on FormatException {
      // 无效缓存不参与会话恢复，下次登录重新获取。
    }
  }
}
