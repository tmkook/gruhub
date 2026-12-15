import 'dart:async';
import 'dart:collection';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../models/client_models.dart';
import '../services/web_session.dart';
import '../services/webview_order_executor.dart';
import 'order_dialog.dart';
import 'theme.dart';

enum _BrowserAction {
  reload,
  forward,
  back,
  addAccount,
  autoCreateOrder,
  viewCookies,
  setCookies,
}

/// 独立会话浏览器页面（菜单：刷新 / 前进 / 后退 / 查看与设置 COOKIE / 添加账号 / 自动建单）
class IsolatedWebViewPage extends StatefulWidget {
  const IsolatedWebViewPage({
    super.key,
    required this.id,
    required this.script,
    required this.onEvent,
    this.account,
    this.deviceProfile,
  });

  final String id;
  final String script;
  final Future<bool> Function(Map<String, dynamic>) onEvent;
  final LocalAccount? account;
  final DeviceProfile? deviceProfile;

  @override
  State<IsolatedWebViewPage> createState() => _IsolatedWebViewPageState();
}

class _IsolatedWebViewPageState extends State<IsolatedWebViewPage> {
  final _navigation = AdapterNavigation();
  final _urlController = TextEditingController();
  final _urlFocusNode = FocusNode();

  InAppWebViewController? _webController;
  WebSession? _session;
  String? _sessionError;
  int _sessionId = 0;

  bool _open = false;
  bool _loading = false;
  bool _busyAction = false;
  bool _suppressNavigation = false;
  bool _canGoBack = false;
  bool _canGoForward = false;
  bool _entryPending = true;
  double _progress = 0;

  String _initialUrl = '';
  String _currentUrl = '';

  void _notice(String text, {BadgeTone tone = BadgeTone.info}) {
    if (mounted) showAppToast(Overlay.of(context), text, tone: tone);
  }

  String get _effectiveUserAgent =>
      widget.account?.userAgent ?? widget.deviceProfile?.userAgent ?? '';

  int get _effectiveScreenWidth =>
      widget.account?.screenWidth ?? widget.deviceProfile?.screenWidth ?? 0;

  int get _effectiveScreenHeight =>
      widget.account?.screenHeight ?? widget.deviceProfile?.screenHeight ?? 0;

  double get _effectiveDpr =>
      widget.account?.dpr ?? widget.deviceProfile?.dpr ?? 2.0;

  @override
  void initState() {
    super.initState();
    _urlController.addListener(() => setState(() {}));
    unawaited(_init());
  }

  Future<void> _init() async {
    try {
      final session = await WebSession.open(widget.id);
      if (!mounted) {
        await session.dispose();
        return;
      }
      _session = session;
      setState(() {
        _sessionId++;
        _open = true;
        _loading = true;
        _progress = 0.1;
        _initialUrl = 'about:blank';
      });
    } catch (error) {
      if (mounted) setState(() => _sessionError = '独立会话初始化失败：$error');
    }
  }

  /// 空白页只用于注入脚本，页面入口全部由脚本 config 提供。
  Future<void> _openEntryPage() async {
    final web = _webController;
    if (web == null) return;
    try {
      final config = await AdapterNavigation.config(web, widget.script);
      if (!mounted) return;
      final entry = AdapterNavigation.pageUrl(
        config,
        widget.account == null ? 'login' : 'pay',
      );
      if (entry == null) {
        _notice('产品脚本未提供页面入口，请重新登录客户端', tone: BadgeTone.warn);
        return;
      }
      await _openUrl(entry.toString());
    } catch (e) {
      if (mounted) _notice('读取页面入口失败：$e', tone: BadgeTone.danger);
    }
  }

  @override
  void dispose() {
    _navigation.finish(loaded: false);
    _webController = null;
    _urlController.dispose();
    _urlFocusNode.dispose();
    unawaited(_session?.dispose());
    super.dispose();
  }

  Uri _validateHttpsUrl(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) {
      throw const FormatException('请输入有效的 HTTPS 网址');
    }
    final withScheme = trimmed.contains('://') ? trimmed : 'https://$trimmed';
    final uri = Uri.tryParse(withScheme);
    if (uri == null ||
        uri.scheme != 'https' ||
        uri.host.isEmpty ||
        uri.userInfo.isEmpty == false) {
      throw const FormatException('请输入有效的 HTTPS 网址');
    }
    return uri;
  }

  Future<void> _openUrl(String raw) async {
    if (_session == null) return;
    try {
      final uri = _validateHttpsUrl(raw);
      final target = uri.toString();
      _urlFocusNode.unfocus();

      if (_open && _webController != null) {
        setState(() {
          _loading = true;
          _currentUrl = target;
          _urlController.text = target;
        });
        await _webController!.loadUrl(
          urlRequest: URLRequest(url: WebUri(target)),
        );
      } else {
        setState(() {
          _sessionId++;
          _open = true;
          _loading = true;
          _progress = 0.1;
          _initialUrl = target;
          _currentUrl = target;
          _urlController.text = target;
        });
      }
    } on FormatException catch (e) {
      _notice(e.message, tone: BadgeTone.danger);
    } catch (e) {
      _notice(e.toString(), tone: BadgeTone.danger);
    }
  }

  Future<void> _syncHistory() async {
    final ctrl = _webController;
    if (ctrl == null) return;
    try {
      final back = await ctrl.canGoBack();
      final forward = await ctrl.canGoForward();
      if (mounted) {
        setState(() {
          _canGoBack = back;
          _canGoForward = forward;
        });
      }
    } catch (_) {}
  }

  Future<bool> _ensureAdapterInjected(InAppWebViewController web) async {
    final source = widget.script;
    if (source.trim().isEmpty) return false;
    // 页面通常已在文档结束时注入脚本，避免二次执行覆盖适配器状态。
    final injected = await web.evaluateJavascript(
      source: 'Boolean(window.__GRUPAY_ADAPTER__)',
    );
    if (injected != true) {
      await web.evaluateJavascript(source: source);
    }
    return true;
  }

  Future<void> _addCurrentAccount() async {
    final web = _webController;
    if (web == null || _busyAction) return;
    setState(() => _busyAction = true);
    try {
      final home = AdapterNavigation.pageUrl(
        await AdapterNavigation.config(web, widget.script),
        'home',
      );
      if (!mounted) return;
      if (home == null) {
        _notice('产品脚本未提供账号识别首页，请重新登录客户端', tone: BadgeTone.warn);
        return;
      }
      var loaded = false;
      try {
        loaded = await _navigation
            .open(web, home)
            .timeout(const Duration(seconds: 20), onTimeout: () {
              _navigation.finish(loaded: false);
              return false;
            });
      } catch (_) {
        loaded = false;
      }
      if (!mounted) return;
      final current = await web.getUrl().timeout(const Duration(seconds: 5));
      // 同源同路径才算进入识别首页，query 与 fragment 不参与。
      if (!AdapterNavigation.matches(home, current)) {
        _notice(
          loaded ? '未进入账号识别首页，请完成登录或验证后重试' : '账号识别首页加载失败，请重试',
          tone: BadgeTone.warn,
        );
        return;
      }
      if (!mounted) return;
      final injected = await _ensureAdapterInjected(web)
          .timeout(const Duration(seconds: 5));
      if (!mounted) return;
      if (!injected) {
        _notice('当前站点尚未下发适配脚本，请先在服务端配置脚本', tone: BadgeTone.warn);
        return;
      }
      final result = await web
          .callAsyncJavaScript(
            arguments: {'homeOrigin': home.origin, 'homePath': home.path.isEmpty ? '/' : home.path},
            functionBody: r'''
          const page = new URL(location.href);
          if (page.origin !== homeOrigin || page.pathname !== homePath) {
            return { ok: false, reason: '页面已跳转，请重新添加账号' };
          }
          if (!window.__GRUPAY_ADAPTER__ || typeof window.__GRUPAY_ADAPTER__.getUserInfo !== 'function') {
            return { ok: false, reason: '未找到当前站点适配脚本' };
          }
          return await window.__GRUPAY_ADAPTER__.getUserInfo();
        ''',
          )
          .timeout(const Duration(seconds: 20));

      final value = result?.value;
      if (value is Map && value['ok'] == true) {
        if (!mounted || ModalRoute.of(context)?.isCurrent != true) return;
        final saved = await widget.onEvent({
          'action': 'save',
          'externalId': value['externalId'],
          'nickname': value['nickname'],
          'balance': value['balance'],
          'avatarUrl': value['avatarUrl'],
          'userAgent': value['userAgent'],
        });
        if (!saved) _notice('账号未添加，请检查账号是否重复', tone: BadgeTone.warn);
        if (saved && mounted) {
          Navigator.of(context).pop(true);
        }
      } else {
        final reason =
            (value is Map ? value['reason']?.toString() : null) ?? '检测登录态失败';
        _notice(reason, tone: BadgeTone.warn);
      }
    } on TimeoutException {
      _notice('添加账号超时，请重试', tone: BadgeTone.warn);
    } catch (e) {
      _notice('读取页面登录态失败：$e', tone: BadgeTone.danger);
    } finally {
      if (mounted) setState(() => _busyAction = false);
    }
  }

  Future<void> _runNativeCreateOrderDialog() async {
    final acc = widget.account;
    var amountDraft = '100';
    var selectedChannel = PayChannel.wechat;
    var extractSchema = false;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('自动建单'),
          scrollable: true,
          content: SizedBox(
            width: 380,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextFormField(
                  initialValue: amountDraft,
                  keyboardType: TextInputType.number,
                  autofocus: true,
                  onChanged: (v) => amountDraft = v,
                  decoration: const InputDecoration(
                    labelText: '金额（分，100 分 = 1 元）',
                  ),
                ),
                const SizedBox(height: 12),
                PayChannelField(
                  onChanged: (value) => setDialogState(() {
                    selectedChannel = value;
                    if (!value.usesConfirm) {
                      extractSchema = false;
                    }
                  }),
                ),
                const SizedBox(height: 6),
                CheckboxListTile(
                  dense: true,
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: const Text(
                    '提取 Schema（weixin:// / alipay://）',
                    style: TextStyle(fontSize: 13),
                  ),
                  value: selectedChannel.usesConfirm && extractSchema,
                  onChanged: selectedChannel.usesConfirm
                      ? (v) => setDialogState(() => extractSchema = v == true)
                      : null,
                ),
              ],
            ),
          ),
          actions: [
            OutlinedButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('确定'),
            ),
          ],
        ),
      ),
    );
    final amountFen = int.tryParse(amountDraft.trim()) ?? 0;
    if (!mounted || confirmed != true || amountFen <= 0) return;

    final web = _webController;
    if (web == null) return;
    setState(() {
      _busyAction = true;
      _suppressNavigation = true;
    });
    try {
      final injected = await _ensureAdapterInjected(web);
      if (!mounted) return;
      if (!injected) {
        _notice('当前站点尚未下发适配脚本，请先在服务端配置脚本', tone: BadgeTone.warn);
        return;
      }
      final result = await WebViewOrderExecutor.createOnPage(
        web,
        amount: amountFen,
        ptcode: selectedChannel,
        extractSchema: extractSchema,
        userAgent: _effectiveUserAgent,
        session: _session!,
        scriptSource: widget.script,
        referer: _currentUrl.isNotEmpty ? _currentUrl : _initialUrl,
      );
      if (!mounted) return;
      if (acc != null) {
        await widget.onEvent({
          'action': 'record',
          'amount': amountFen,
          'channel': selectedChannel.name,
          ...result.toMap(),
        });
      } else {
        _notice(
          result.ok ? '建单成功（${result.tradeNo}），请先添加账号以便入码池' : result.reason,
          tone: result.ok ? BadgeTone.success : BadgeTone.danger,
        );
      }
    } catch (e) {
      _notice('自动建单失败：$e', tone: BadgeTone.danger);
    } finally {
      if (mounted) {
        setState(() {
          _busyAction = false;
          _suppressNavigation = false;
        });
      }
    }
  }

  String _cookieDomainFor(Uri uri) {
    final host = uri.host.toLowerCase();
    if (host.isEmpty ||
        host == 'localhost' ||
        RegExp(r'^\d{1,3}(\.\d{1,3}){3}$').hasMatch(host)) {
      return host;
    }
    final parts = host.split('.');
    if (parts.length >= 2) {
      return '.${parts.sublist(parts.length - 2).join('.')}';
    }
    return host;
  }

  Future<void> _showCookiesDialog() async {
    final targetUrl = _currentUrl.isNotEmpty ? _currentUrl : _initialUrl;
    try {
      final cookies = await _session!.cookies(targetUrl);
      final cookieStr = cookies.join('; ');

      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('当前站点 COOKIE (${cookies.length} 项)'),
          content: SizedBox(
            width: 460,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  targetUrl,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 12,
                    color: GruPayColors.muted,
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  constraints: const BoxConstraints(maxHeight: 240),
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: GruPayColors.bg,
                    borderRadius: BorderRadius.circular(10),
                    border: Border.all(color: GruPayColors.border),
                  ),
                  child: SingleChildScrollView(
                    child: SelectableText(
                      cookieStr.isEmpty ? '当前站点暂无 COOKIE' : cookieStr,
                      style: const TextStyle(
                        fontSize: 12,
                        fontFamily: 'monospace',
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          actions: [
            OutlinedButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('关闭'),
            ),
            FilledButton(
              onPressed: cookieStr.isEmpty
                  ? null
                  : () async {
                      await Clipboard.setData(ClipboardData(text: cookieStr));
                      _notice('已复制全部 COOKIE', tone: BadgeTone.success);
                      if (ctx.mounted) Navigator.of(ctx).pop();
                    },
              child: const Text('复制全部'),
            ),
          ],
        ),
      );
    } catch (e) {
      _notice('读取 COOKIE 失败：$e', tone: BadgeTone.danger);
    }
  }

  Future<void> _showSetCookiesDialog() async {
    final targetUrl = _currentUrl.isNotEmpty ? _currentUrl : _initialUrl;
    var draft = '';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('设置 COOKIE'),
        content: SizedBox(
          width: 460,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                '目标站点：$targetUrl',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12, color: GruPayColors.muted),
              ),
              const SizedBox(height: 10),
              TextFormField(
                initialValue: draft,
                maxLines: 6,
                autofocus: true,
                onChanged: (v) => draft = v,
                style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                decoration: const InputDecoration(
                  labelText: '粘贴 COOKIE',
                  hintText: '格式：key1=value1; key2=value2（支持分号或换行分隔）',
                  alignLabelWithHint: true,
                ),
              ),
            ],
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('写入并刷新'),
          ),
        ],
      ),
    );
    if (!mounted || ok != true) return;

    var raw = draft.trim();
    if (raw.toLowerCase().startsWith('cookie:')) {
      raw = raw.substring(7).trim();
    }
    if (raw.isEmpty) {
      _notice('请输入有效的 COOKIE', tone: BadgeTone.warn);
      return;
    }

    try {
      final uri = Uri.parse(targetUrl);
      final domain = _cookieDomainFor(uri);
      final segments = raw.split(RegExp(r'[;\r\n]+'));
      var count = 0;
      for (final seg in segments) {
        final item = seg.trim();
        if (item.isEmpty) continue;
        final eqIdx = item.indexOf('=');
        if (eqIdx <= 0) continue;
        final name = item.substring(0, eqIdx).trim();
        final value = item.substring(eqIdx + 1).trim();
        if (name.isEmpty) continue;
        await _session!.setCookie(targetUrl, domain, name, value);
        if (!mounted) return;
        count++;
      }
      if (count == 0) {
        _notice('未解析到有效的键值对', tone: BadgeTone.warn);
        return;
      }
      _notice('已写入 $count 项 COOKIE，正在刷新页面', tone: BadgeTone.success);
      await _webController?.reload();
    } catch (e) {
      _notice('设置 COOKIE 失败：$e', tone: BadgeTone.danger);
    }
  }

  Future<void> _handleMenuAction(_BrowserAction action) async {
    switch (action) {
      case _BrowserAction.reload:
        await _webController?.reload();
      case _BrowserAction.forward:
        await _webController?.goForward();
        await _syncHistory();
      case _BrowserAction.back:
        await _webController?.goBack();
        await _syncHistory();
      case _BrowserAction.addAccount:
        await _addCurrentAccount();
      case _BrowserAction.autoCreateOrder:
        await _runNativeCreateOrderDialog();
      case _BrowserAction.viewCookies:
        await _showCookiesDialog();
      case _BrowserAction.setCookies:
        await _showSetCookiesDialog();
    }
  }

  UnmodifiableListView<UserScript> _buildUserScripts() {
    final scripts = <UserScript>[];
    final screenScript = screenSpoofScript(
      _effectiveScreenWidth,
      _effectiveScreenHeight,
      _effectiveDpr,
    );
    if (screenScript.isNotEmpty) {
      scripts.add(
        UserScript(
          source: screenScript,
          injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
        ),
      );
    }

    // 全局加载当前关联产品脚本
    final activeScript = widget.script;
    if (activeScript.isNotEmpty) {
      scripts.add(
        UserScript(
          source: activeScript,
          injectionTime: UserScriptInjectionTime.AT_DOCUMENT_END,
        ),
      );
    }

    return UnmodifiableListView<UserScript>(scripts);
  }

  @override
  Widget build(BuildContext context) {
    final isSecure = _open && _currentUrl.startsWith('https://');

    return Scaffold(
      backgroundColor: GruPayColors.surface,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            Container(
              padding: const EdgeInsets.fromLTRB(8, 8, 10, 8),
              decoration: const BoxDecoration(
                color: GruPayColors.surface,
                border: Border(bottom: BorderSide(color: GruPayColors.border)),
              ),
              child: Row(
                children: [
                  _CircleToolbarButton(
                    icon: Icons.arrow_back,
                    tooltip: '返回',
                    borderless: true,
                    onPressed: () => Navigator.of(context).pop(false),
                  ),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Container(
                      height: 38,
                      padding: const EdgeInsets.only(left: 12, right: 6),
                      decoration: BoxDecoration(
                        color: GruPayColors.bg,
                        border: Border.all(color: GruPayColors.border),
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Row(
                        children: [
                          Icon(
                            isSecure ? Icons.lock_outline : Icons.public,
                            size: 16,
                            color: isSecure
                                ? GruPayColors.success
                                : GruPayColors.muted,
                          ),
                          const SizedBox(width: 6),
                          Expanded(
                            child: TextField(
                              controller: _urlController,
                              focusNode: _urlFocusNode,
                              keyboardType: TextInputType.url,
                              textInputAction: TextInputAction.go,
                              autocorrect: false,
                              style: const TextStyle(fontSize: 13),
                              decoration: const InputDecoration(
                                hintText: '输入 HTTPS 网址',
                                border: InputBorder.none,
                                enabledBorder: InputBorder.none,
                                focusedBorder: InputBorder.none,
                                filled: false,
                                isDense: true,
                                contentPadding: EdgeInsets.zero,
                              ),
                              onSubmitted: _openUrl,
                            ),
                          ),
                          if (_urlController.text.isNotEmpty)
                            IconButton(
                              icon: const Icon(Icons.close, size: 16),
                              padding: EdgeInsets.zero,
                              constraints: const BoxConstraints.tightFor(
                                width: 26,
                                height: 26,
                              ),
                              color: GruPayColors.muted,
                              tooltip: '清空',
                              onPressed: () {
                                _urlController.clear();
                                _urlFocusNode.requestFocus();
                              },
                            ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  _CircleToolbarButton(
                    icon: Icons.arrow_forward,
                    tooltip: '访问',
                    primary: true,
                    onPressed: () => _openUrl(_urlController.text),
                  ),
                  const SizedBox(width: 6),
                  PopupMenuButton<_BrowserAction>(
                    tooltip: '更多',
                    position: PopupMenuPosition.under,
                    offset: const Offset(0, 6),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                      side: const BorderSide(color: GruPayColors.border),
                    ),
                    color: GruPayColors.surface,
                    onSelected: _handleMenuAction,
                    itemBuilder: (ctx) => [
                      PopupMenuItem(
                        value: _BrowserAction.reload,
                        enabled: _open,
                        child: const _DropdownItem(
                          icon: Icons.refresh,
                          label: '刷新',
                        ),
                      ),
                      PopupMenuItem(
                        value: _BrowserAction.forward,
                        enabled: _open && _canGoForward,
                        child: const _DropdownItem(
                          icon: Icons.chevron_right,
                          label: '前进',
                        ),
                      ),
                      PopupMenuItem(
                        value: _BrowserAction.back,
                        enabled: _open && _canGoBack,
                        child: const _DropdownItem(
                          icon: Icons.chevron_left,
                          label: '后退',
                        ),
                      ),
                      const PopupMenuDivider(height: 8),
                      PopupMenuItem(
                        value: _BrowserAction.viewCookies,
                        enabled: _open,
                        child: const _DropdownItem(
                          icon: Icons.cookie_outlined,
                          label: '查看 COOKIE',
                        ),
                      ),
                      PopupMenuItem(
                        value: _BrowserAction.setCookies,
                        enabled: _open,
                        child: const _DropdownItem(
                          icon: Icons.edit_note_outlined,
                          label: '设置 COOKIE',
                        ),
                      ),
                      const PopupMenuDivider(height: 8),
                      PopupMenuItem(
                        value: _BrowserAction.addAccount,
                        enabled: _open && !_busyAction,
                        child: _DropdownItem(
                          icon: Icons.person_add_alt_1_outlined,
                          label: _busyAction ? '处理中…' : '添加账号',
                          primary: true,
                        ),
                      ),
                      PopupMenuItem(
                        value: _BrowserAction.autoCreateOrder,
                        enabled: _open && !_busyAction,
                        child: const _DropdownItem(
                          icon: Icons.bolt_outlined,
                          label: '自动建单',
                          primary: true,
                        ),
                      ),
                    ],
                    child: Container(
                      width: 38,
                      height: 38,
                      decoration: BoxDecoration(
                        color: GruPayColors.bg,
                        shape: BoxShape.circle,
                        border: Border.all(color: GruPayColors.border),
                      ),
                      child: const Icon(
                        Icons.more_vert,
                        size: 19,
                        color: GruPayColors.muted,
                      ),
                    ),
                  ),
                ],
              ),
            ),

            if (_open && (_loading || _busyAction))
              LinearProgressIndicator(
                value: (!_busyAction && _progress > 0 && _progress < 1)
                    ? _progress
                    : null,
                minHeight: 2,
                backgroundColor: GruPayColors.border,
                color: GruPayColors.primary,
              ),

            Expanded(
              child: _open
                  ? InAppWebView(
                      key: ValueKey(_sessionId),
                      webViewEnvironment: _session!.environment,
                      onPermissionRequest: WebSession.onPermissionRequest,
                      initialUrlRequest: URLRequest(url: WebUri(_initialUrl)),
                      initialUserScripts: _buildUserScripts(),
                      initialSettings: _session!.settings(
                        _effectiveUserAgent,
                        intercept: true,
                        interactive: true,
                      ),
                      onWebViewCreated: (controller) {
                        if (!mounted) return;
                        _webController = controller;
                      },
                      shouldOverrideUrlLoading: (controller, action) async {
                        final uri = action.request.url;
                        if (uri == null) return NavigationActionPolicy.CANCEL;
                        final raw = uri.toString();
                        if (_suppressNavigation) {
                          return NavigationActionPolicy.CANCEL;
                        }
                        if (raw == 'about:blank') {
                          return NavigationActionPolicy.ALLOW;
                        }
                        if (uri.scheme == 'https' &&
                            uri.host.isNotEmpty &&
                            uri.userInfo.isEmpty) {
                          return NavigationActionPolicy.ALLOW;
                        }
                        return NavigationActionPolicy.CANCEL;
                      },
                      onCreateWindow: (controller, createAction) async {
                        final target = createAction.request.url;
                        if (!mounted || _suppressNavigation) return false;
                        if (target != null &&
                            target.scheme == 'https' &&
                            target.host.isNotEmpty &&
                            target.userInfo.isEmpty) {
                          await controller.loadUrl(
                            urlRequest: URLRequest(url: target),
                          );
                        }
                        return false;
                      },
                      onReceivedError: (controller, request, error) {
                        if (request.isForMainFrame == true) {
                          _navigation.finish(
                            loaded: false,
                            url: request.url,
                          );
                        }
                      },
                      onReceivedHttpError: (controller, request, response) {
                        if (request.isForMainFrame == true) {
                          _navigation.finish(
                            loaded: false,
                            url: request.url,
                          );
                        }
                      },
                      onLoadStart: (controller, url) {
                        if (!mounted) return;
                        final u = url?.toString() ?? '';
                        setState(() {
                          _loading = true;
                          if (u.startsWith('https://')) {
                            _currentUrl = u;
                            if (!_urlFocusNode.hasFocus) {
                              _urlController.text = u;
                            }
                          }
                        });
                        unawaited(_syncHistory());
                      },
                      onLoadStop: (controller, url) {
                        if (!mounted) return;
                        _navigation.finish(loaded: true, url: url);
                        // 空白页加载完成后才能注入脚本并读取页面入口。
                        if (_entryPending) {
                          _entryPending = false;
                          unawaited(_openEntryPage());
                        }
                        final u = url?.toString() ?? '';
                        setState(() {
                          _loading = false;
                          _progress = 1;
                          if (u.startsWith('https://')) {
                            _currentUrl = u;
                            if (!_urlFocusNode.hasFocus) {
                              _urlController.text = u;
                            }
                          }
                        });
                        unawaited(_syncHistory());
                      },
                      onProgressChanged: (controller, progress) {
                        if (!mounted) return;
                        setState(() => _progress = progress / 100);
                      },
                      onUpdateVisitedHistory: (controller, url, isReload) {
                        if (!mounted) return;
                        final u = url?.toString() ?? '';
                        if (u.startsWith('https://')) {
                          setState(() {
                            _currentUrl = u;
                            if (!_urlFocusNode.hasFocus) {
                              _urlController.text = u;
                            }
                          });
                        }
                        unawaited(_syncHistory());
                      },
                    )
                  : Center(
                      child: Text(
                        _sessionError ?? '正在初始化独立会话…',
                        style: const TextStyle(
                          color: GruPayColors.muted,
                          fontSize: 13,
                        ),
                      ),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CircleToolbarButton extends StatelessWidget {
  const _CircleToolbarButton({
    required this.icon,
    required this.tooltip,
    this.primary = false,
    this.borderless = false,
    required this.onPressed,
  });

  final IconData icon;
  final String tooltip;
  final bool primary;
  final bool borderless;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    final bg = primary
        ? GruPayColors.primary
        : (borderless ? Colors.transparent : GruPayColors.bg);
    final fg = primary ? Colors.white : GruPayColors.muted;

    return Tooltip(
      message: tooltip,
      child: InkWell(
        onTap: onPressed,
        customBorder: const CircleBorder(),
        child: Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(
            color: bg,
            shape: BoxShape.circle,
            border: (primary || borderless)
                ? null
                : Border.all(color: GruPayColors.border),
          ),
          child: Icon(icon, size: 19, color: fg),
        ),
      ),
    );
  }
}

class _DropdownItem extends StatelessWidget {
  const _DropdownItem({
    required this.icon,
    required this.label,
    this.primary = false,
  });

  final IconData icon;
  final String label;
  final bool primary;

  @override
  Widget build(BuildContext context) {
    final color = primary ? GruPayColors.primary : GruPayColors.text;
    return Row(
      children: [
        Icon(
          icon,
          size: 18,
          color: primary ? GruPayColors.primary : GruPayColors.muted,
        ),
        const SizedBox(width: 10),
        Text(
          label,
          style: TextStyle(
            fontSize: 13.5,
            fontWeight: primary ? FontWeight.w600 : FontWeight.w500,
            color: color,
          ),
        ),
      ],
    );
  }
}
