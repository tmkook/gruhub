import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:path_provider/path_provider.dart';

import '../models/client_models.dart';
import '../services/device_service.dart';
import '../services/ws_client_service.dart';
import 'authorization_dialog.dart';
import 'theme.dart';

enum _BrowserAction {
  reloadOrStop,
  back,
  forward,
  ua,
  cookies,
  clearData,
  close,
  manualGrant,
  submitCurrentCookies,
}

class BrowserPage extends StatefulWidget {
  const BrowserPage({
    super.key,
    required this.client,
    this.accountId,
  });

  final WsClientService client;
  final int? accountId;

  @override
  State<BrowserPage> createState() => _BrowserPageState();
}

class _BrowserPageState extends State<BrowserPage> {
  static const _uaPresets = <(String, String)>[
    ('系统默认', ''),
    (
      'Chrome 桌面',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    ),
    (
      'Android',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    ),
    (
      'iPhone',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    ),
  ];

  static WebViewEnvironment? _sharedWindowsEnv;
  static Future<WebViewEnvironment?>? _windowsEnvFuture;

  static Future<WebViewEnvironment?> _ensureWindowsWebViewEnv() {
    if (kIsWeb || !Platform.isWindows) return Future.value(null);
    if (_sharedWindowsEnv != null) return Future.value(_sharedWindowsEnv);
    return _windowsEnvFuture ??= () async {
      final version = await WebViewEnvironment.getAvailableVersion();
      if (version == null || version.isEmpty) {
        return null;
      }
      final supportDir = await getApplicationSupportDirectory();
      final dataDir = Directory(
        '${supportDir.path}${Platform.pathSeparator}webview2',
      );
      await dataDir.create(recursive: true);
      final env = await WebViewEnvironment.create(
        settings: WebViewEnvironmentSettings(userDataFolder: dataDir.path),
      );
      _sharedWindowsEnv = env;
      return env;
    }().catchError((Object _) {
      _windowsEnvFuture = null;
      return null;
    });
  }

  final _urlController = TextEditingController();
  final _urlFocusNode = FocusNode();

  InAppWebViewController? _webController;
  WebViewEnvironment? _webViewEnvironment;
  int _sessionId = 0;

  bool _open = false;
  bool _loading = false;
  bool _submittingCookies = false;
  bool _canGoBack = false;
  bool _canGoForward = false;
  double _progress = 0;

  String _initialUrl = '';
  String _currentUrl = '';
  String _currentUa = '';

  String? get _authorizationUrl => widget.client.snapshot?.authorizationUrl;

  CookieManager get _cookieManager =>
      CookieManager.instance(webViewEnvironment: _webViewEnvironment);

  @override
  void initState() {
    super.initState();
    _urlController.addListener(() => setState(() {}));
    unawaited(_init());
  }

  Future<void> _init() async {
    try {
      final ua = await DeviceService.instance.loadUserAgent();
      if (mounted) setState(() => _currentUa = ua);
    } catch (_) {}

    if (!kIsWeb && Platform.isWindows) {
      final env = await _ensureWindowsWebViewEnv();
      if (!mounted) return;
      if (env == null) {
        showAppToast(
          context,
          '未检测到 WebView2 运行时，请先安装 Microsoft Edge WebView2 Runtime',
        );
        return;
      }
      _webViewEnvironment = env;
    }

    final authUrl = _authorizationUrl;
    if (mounted && authUrl != null && authUrl.isNotEmpty) {
      if (widget.accountId != null) {
        await _injectAccountCookie(widget.accountId!, authUrl);
      }
      if (mounted) {
        await _openUrl(authUrl);
      }
    }
  }

  Future<void> _injectAccountCookie(int accountId, String targetUrl) async {
    try {
      // 点击已有账号前先清除上一个会话的数据，再注入目标账号 Cookie
      await _clearBrowsingData();
      if (!mounted) return;

      final rawCookie = await DeviceService.instance.loadAccountCookie(accountId);
      if (!mounted || rawCookie == null || rawCookie.isEmpty) return;

      final uri = Uri.tryParse(targetUrl);
      if (uri == null || uri.host.isEmpty) return;

      final cookieManager = _cookieManager;

      final hostParts = uri.host.split('.');
      final rootDomain = hostParts.length >= 2
          ? '.${hostParts.sublist(hostParts.length - 2).join('.')}'
          : uri.host;

      var injected = 0;
      for (final segment in rawCookie.split(';')) {
        final trimmed = segment.trim();
        final eq = trimmed.indexOf('=');
        if (eq <= 0) continue;
        final name = trimmed.substring(0, eq).trim();
        final value = trimmed.substring(eq + 1).trim();
        if (name.isEmpty) continue;
        await cookieManager.setCookie(
          url: WebUri(targetUrl),
          name: name,
          value: value,
          domain: rootDomain,
          path: '/',
        );
        injected++;
      }
      if (mounted && injected > 0) {
        showAppToast(context, '已注入该账号 Cookie', tone: ToastTone.info);
      }
    } catch (_) {
      // Fall back to opening the authorization page cleanly if cookie fetch fails.
    }
  }

  @override
  void dispose() {
    _urlController.dispose();
    _urlFocusNode.dispose();
    super.dispose();
  }

  Future<void> _openUrl(String raw) async {
    try {
      final uri = validateHttpsUrl(raw);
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
        if (!kIsWeb && Platform.isWindows && _webViewEnvironment == null) {
          final env = await _ensureWindowsWebViewEnv();
          if (!mounted) return;
          if (env == null) {
            showAppToast(
              context,
              '未检测到 WebView2 运行时，请先安装 Microsoft Edge WebView2 Runtime',
            );
            return;
          }
          _webViewEnvironment = env;
        }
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
      if (mounted) showAppToast(context, e.message);
    } catch (e) {
      if (mounted) showAppToast(context, e.toString());
    }
  }

  Future<void> _closeWebPage() async {
    _webController = null;
    if (mounted) {
      setState(() {
        _open = false;
        _loading = false;
        _canGoBack = false;
        _canGoForward = false;
        _progress = 0;
        _initialUrl = '';
        _currentUrl = '';
      });
    }
  }

  Future<void> _clearBrowsingData() async {
    if (!kIsWeb && Platform.isWindows && _webViewEnvironment == null) return;
    try {
      await _cookieManager.deleteAllCookies();
    } catch (_) {}
    try {
      await InAppWebViewController.clearAllCache();
    } catch (_) {}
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

  Future<List<BrowserCookieItem>> _readCookiesForCurrentUrl() async {
    if (!_open || _currentUrl.isEmpty) return const [];
    final uri = Uri.tryParse(_currentUrl);
    if (uri == null || uri.scheme != 'https' || uri.host.isEmpty) {
      return const [];
    }
    final rawCookies = await _cookieManager.getCookies(
      url: WebUri(_currentUrl),
      webViewController: _webController,
    );
    final items = rawCookies
        .map(
          (c) => BrowserCookieItem(
            name: c.name,
            value: c.value?.toString() ?? '',
            domain: c.domain ?? '',
            path: c.path ?? '/',
            isHttpOnly: c.isHttpOnly ?? false,
            isSecure: c.isSecure ?? false,
          ),
        )
        .toList();
    items.sort((a, b) {
      final cmp = a.name.compareTo(b.name);
      return cmp != 0 ? cmp : a.domain.compareTo(b.domain);
    });
    return items;
  }

  Future<void> _submitCurrentPageCookies() async {
    if (_submittingCookies) return;
    if (!_open || _currentUrl.isEmpty) {
      showAppToast(context, '请先打开 HTTPS 网页');
      return;
    }

    setState(() => _submittingCookies = true);
    try {
      final cookies = await _readCookiesForCurrentUrl();
      final header = cookies.map((c) => '${c.name}=${c.value}').join('; ');
      if (header.isEmpty) {
        if (mounted) showAppToast(context, '当前页面暂无可用 Cookie');
        return;
      }

      var ua = _currentUa.trim();
      if (ua.isEmpty && _webController != null) {
        try {
          final rawUa = await _webController!.evaluateJavascript(
            source: 'navigator.userAgent',
          );
          if (rawUa is String && rawUa.trim().isNotEmpty) {
            ua = rawUa.trim();
          }
        } catch (_) {}
      }

      await widget.client.authorizeAccount(
        accountId: widget.accountId,
        grant: header,
        userAgent: ua,
      );
      await _clearBrowsingData();
      if (mounted) {
        showAppToast(context, '已提交当前页面凭据', tone: ToastTone.success);
        Navigator.of(context).pop(true);
      }
    } on StateError catch (e) {
      if (mounted) showAppToast(context, e.message);
    } catch (e) {
      if (mounted) showAppToast(context, e.toString());
    } finally {
      if (mounted) setState(() => _submittingCookies = false);
    }
  }

  Future<void> _showUaDialog() async {
    final controller = TextEditingController(text: _currentUa);

    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          final currentVal = controller.text.trim();
          return AlertDialog(
            titlePadding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
            contentPadding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
            actionsPadding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
            title: const Text(
              '设置 User-Agent',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
            ),
            content: SizedBox(
              width: 380,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      for (final (label, uaVal) in _uaPresets)
                        ChoiceChip(
                          label: Text(label, style: const TextStyle(fontSize: 12)),
                          selected: currentVal == uaVal,
                          selectedColor: GruPayColors.primarySoft,
                          onSelected: (_) {
                            setDialogState(() => controller.text = uaVal);
                          },
                        ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: controller,
                    maxLines: 3,
                    maxLength: 512,
                    style: const TextStyle(fontFamily: 'monospace', fontSize: 12),
                    decoration: const InputDecoration(
                      labelText: 'User-Agent',
                      hintText: '留空使用系统默认（仅限可打印英文字符）',
                      counterText: '',
                    ),
                    onChanged: (_) => setDialogState(() {}),
                  ),
                ],
              ),
            ),
            actions: [
              OutlinedButton(
                onPressed: () => Navigator.of(ctx).pop(),
                child: const Text('取消'),
              ),
              FilledButton(
                onPressed: () async {
                  try {
                    final saved = await DeviceService.instance.saveUserAgent(
                      controller.text,
                    );
                    if (mounted) setState(() => _currentUa = saved);
                    if (_open && _webController != null) {
                      await _webController!.setSettings(
                        settings: _buildWebSettings(saved),
                      );
                      await _webController!.reload();
                    }
                    if (ctx.mounted) Navigator.of(ctx).pop();
                  } on FormatException catch (e) {
                    if (ctx.mounted) showAppToast(ctx, e.message);
                  } catch (e) {
                    if (ctx.mounted) showAppToast(ctx, e.toString());
                  }
                },
                child: Text(_open ? '保存并刷新' : '保存'),
              ),
            ],
          );
        },
      ),
    );
    controller.dispose();
  }

  Future<void> _showCookiesDialog() async {
    await showDialog<void>(
      context: context,
      builder: (ctx) => _CookieDialog(
        currentUrl: _open ? _currentUrl : '',
        loadCookies: _readCookiesForCurrentUrl,
        onClearCookies: () async {
          await _clearBrowsingData();
          if (mounted) {
            showAppToast(context, '已清除浏览数据', tone: ToastTone.info);
          }
        },
      ),
    );
  }

  Future<void> _confirmClearData() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('清除浏览数据'),
        content: const Text('确定清除当前会话的全部 Cookie 和缓存吗？'),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: GruPayColors.danger),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('清除'),
          ),
        ],
      ),
    );
    if (ok == true) {
      try {
        await _clearBrowsingData();
        if (mounted) {
          showAppToast(context, '已清除 Cookie 和缓存', tone: ToastTone.info);
        }
      } catch (e) {
        if (mounted) showAppToast(context, e.toString());
      }
    }
  }

  Future<void> _handleMenuAction(_BrowserAction action) async {
    switch (action) {
      case _BrowserAction.reloadOrStop:
        final ctrl = _webController;
        if (ctrl == null) return;
        if (_loading) {
          await ctrl.stopLoading();
          if (mounted) setState(() => _loading = false);
        } else {
          await ctrl.reload();
        }
      case _BrowserAction.back:
        await _webController?.goBack();
        await _syncHistory();
      case _BrowserAction.forward:
        await _webController?.goForward();
        await _syncHistory();
      case _BrowserAction.ua:
        await _showUaDialog();
      case _BrowserAction.cookies:
        await _showCookiesDialog();
      case _BrowserAction.clearData:
        await _confirmClearData();
      case _BrowserAction.close:
        await _closeWebPage();
      case _BrowserAction.manualGrant:
        final ok = await showAuthorizationDialog(
          context: context,
          client: widget.client,
          accountId: widget.accountId,
        );
        if (ok) {
          await _clearBrowsingData();
          if (mounted) Navigator.of(context).pop(true);
        }
      case _BrowserAction.submitCurrentCookies:
        await _submitCurrentPageCookies();
    }
  }

  InAppWebViewSettings _buildWebSettings(String ua) {
    return InAppWebViewSettings(
      // macOS/iOS 开启 incognito 会使用 nonPersistent WKWebsiteDataStore，
      // 导致 CookieManager（读写 default().httpCookieStore）完全无法读写 Cookie。
      // 会话隔离改为在打开新账号与关闭浏览器时主动清空 Cookie 和缓存。
      incognito: false,
      javaScriptEnabled: true,
      domStorageEnabled: true,
      useShouldOverrideUrlLoading: true,
      javaScriptCanOpenWindowsAutomatically: false,
      supportMultipleWindows: true,
      allowFileAccess: false,
      allowContentAccess: false,
      mixedContentMode: MixedContentMode.MIXED_CONTENT_NEVER_ALLOW,
      userAgent: ua,
    );
  }

  @override
  Widget build(BuildContext context) {
    final isSecure = _open && _currentUrl.startsWith('https://');
    final hasCustomUa = _currentUa.isNotEmpty;

    return Scaffold(
      backgroundColor: GruPayColors.surface,
      body: SafeArea(
        bottom: false,
        child: Column(
          children: [
            // 页头：返回 + 地址栏 + 访问(->) + 更多(Dropdown)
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
                    enabled: true,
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
                    enabled: true,
                    primary: true,
                    onPressed: () => _openUrl(_urlController.text),
                  ),
                  const SizedBox(width: 6),
                  Stack(
                    children: [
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
                            value: _BrowserAction.reloadOrStop,
                            enabled: _open,
                            child: _DropdownItem(
                              icon: _loading ? Icons.close : Icons.refresh,
                              label: _loading ? '停止加载' : '刷新',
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
                          PopupMenuItem(
                            value: _BrowserAction.forward,
                            enabled: _open && _canGoForward,
                            child: const _DropdownItem(
                              icon: Icons.chevron_right,
                              label: '前进',
                            ),
                          ),
                          const PopupMenuDivider(height: 8),
                          PopupMenuItem(
                            value: _BrowserAction.ua,
                            child: _DropdownItem(
                              icon: Icons.devices_outlined,
                              label: hasCustomUa ? '设置 UA（已自定义）' : '设置 UA',
                            ),
                          ),
                          const PopupMenuItem(
                            value: _BrowserAction.cookies,
                            child: _DropdownItem(
                              icon: Icons.cookie_outlined,
                              label: '获取 Cookie',
                            ),
                          ),
                          const PopupMenuItem(
                            value: _BrowserAction.clearData,
                            child: _DropdownItem(
                              icon: Icons.delete_outline,
                              label: '清除数据',
                            ),
                          ),
                          PopupMenuItem(
                            value: _BrowserAction.close,
                            enabled: _open,
                            child: const _DropdownItem(
                              icon: Icons.close,
                              label: '关闭网页',
                            ),
                          ),
                          const PopupMenuDivider(height: 8),
                          const PopupMenuItem(
                            value: _BrowserAction.manualGrant,
                            child: _DropdownItem(
                              icon: Icons.key_outlined,
                              label: '填写授权凭据',
                              primary: true,
                            ),
                          ),
                          PopupMenuItem(
                            value: _BrowserAction.submitCurrentCookies,
                            enabled: _open && !_submittingCookies,
                            child: _DropdownItem(
                              icon: Icons.cloud_upload_outlined,
                              label: _submittingCookies ? '提交中…' : '提交当前凭据',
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
                      if (hasCustomUa)
                        Positioned(
                          top: 6,
                          right: 6,
                          child: IgnorePointer(
                            child: Container(
                              width: 7,
                              height: 7,
                              decoration: BoxDecoration(
                                color: GruPayColors.primary,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: GruPayColors.surface,
                                  width: 1.5,
                                ),
                              ),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ),

            if (_open && (_loading || _submittingCookies))
              LinearProgressIndicator(
                value: (!_submittingCookies && _progress > 0 && _progress < 1)
                    ? _progress
                    : null,
                minHeight: 2,
                backgroundColor: GruPayColors.border,
                color: GruPayColors.primary,
              ),

            // 全屏 WebView
            Expanded(
              child: _open
                  ? InAppWebView(
                      key: ValueKey(_sessionId),
                      webViewEnvironment: _webViewEnvironment,
                      initialUrlRequest: URLRequest(url: WebUri(_initialUrl)),
                      initialSettings: _buildWebSettings(_currentUa),
                      onWebViewCreated: (controller) {
                        _webController = controller;
                      },
                      shouldOverrideUrlLoading: (controller, action) async {
                        final uri = action.request.url;
                        if (uri == null) return NavigationActionPolicy.CANCEL;
                        if (uri.toString() == 'about:blank') {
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
                      onLoadStart: (controller, url) {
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
                      onReceivedError: (controller, request, error) {
                        if (request.isForMainFrame == true) {
                          setState(() => _loading = false);
                        }
                      },
                      onReceivedHttpError: (controller, request, response) {
                        if (request.isForMainFrame == true) {
                          setState(() => _loading = false);
                        }
                      },
                      onUpdateVisitedHistory: (controller, url, isReload) {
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
                      onProgressChanged: (controller, progress) {
                        setState(() {
                          _progress = progress / 100.0;
                          if (progress >= 100) {
                            _loading = false;
                          }
                        });
                      },
                    )
                  : _BrowserEmptyState(
                      authorizationUrl: _authorizationUrl,
                      onOpenAuth: () {
                        final url = _authorizationUrl;
                        if (url != null && url.isNotEmpty) {
                          unawaited(_openUrl(url));
                        }
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _BrowserEmptyState extends StatelessWidget {
  const _BrowserEmptyState({
    required this.authorizationUrl,
    required this.onOpenAuth,
  });

  final String? authorizationUrl;
  final VoidCallback onOpenAuth;

  @override
  Widget build(BuildContext context) {
    return Container(
      color: GruPayColors.bg,
      alignment: Alignment.center,
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: GruPayColors.primarySoft,
              borderRadius: BorderRadius.circular(16),
            ),
            child: const Icon(
              Icons.public,
              color: GruPayColors.primary,
              size: 26,
            ),
          ),
          const SizedBox(height: 12),
          const Text(
            '安全浏览器',
            style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
          ),
          if (authorizationUrl != null && authorizationUrl!.isNotEmpty) ...[
            const SizedBox(height: 14),
            FilledButton(
              onPressed: onOpenAuth,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 36),
                padding: const EdgeInsets.symmetric(horizontal: 16),
              ),
              child: const Text('打开渠道授权页', style: TextStyle(fontSize: 13)),
            ),
          ],
        ],
      ),
    );
  }
}

class _CircleToolbarButton extends StatelessWidget {
  const _CircleToolbarButton({
    required this.icon,
    required this.tooltip,
    required this.enabled,
    required this.onPressed,
    this.primary = false,
    this.borderless = false,
  });

  final IconData icon;
  final String tooltip;
  final bool enabled;
  final bool primary;
  final bool borderless;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: tooltip,
      child: InkWell(
        onTap: enabled ? onPressed : null,
        borderRadius: BorderRadius.circular(999),
        child: Opacity(
          opacity: enabled ? 1 : 0.45,
          child: Container(
            width: 38,
            height: 38,
            decoration: BoxDecoration(
              color: primary
                  ? GruPayColors.primarySoft
                  : borderless
                      ? Colors.transparent
                      : GruPayColors.bg,
              shape: BoxShape.circle,
              border: borderless
                  ? null
                  : Border.all(
                      color: primary
                          ? GruPayColors.primary.withValues(alpha: 0.35)
                          : GruPayColors.border,
                    ),
            ),
            child: Icon(
              icon,
              size: 19,
              color: primary ? GruPayColors.primary : GruPayColors.muted,
            ),
          ),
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
            fontSize: 13,
            fontWeight: primary ? FontWeight.w600 : FontWeight.w500,
            color: color,
          ),
        ),
      ],
    );
  }
}

class _CookieDialog extends StatefulWidget {
  const _CookieDialog({
    required this.currentUrl,
    required this.loadCookies,
    required this.onClearCookies,
  });

  final String currentUrl;
  final Future<List<BrowserCookieItem>> Function() loadCookies;
  final Future<void> Function() onClearCookies;

  @override
  State<_CookieDialog> createState() => _CookieDialogState();
}

class _CookieDialogState extends State<_CookieDialog> {
  bool _loading = true;
  String? _error;
  List<BrowserCookieItem> _cookies = const [];
  String? _copiedKey;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.loadCookies();
      if (mounted) {
        setState(() {
          _cookies = list;
          _loading = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = '获取 Cookie 失败：$e';
          _loading = false;
        });
      }
    }
  }

  Future<void> _copy(String text, String key) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    setState(() => _copiedKey = key);
    Future.delayed(const Duration(milliseconds: 1400), () {
      if (mounted && _copiedKey == key) {
        setState(() => _copiedKey = null);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final host = Uri.tryParse(widget.currentUrl)?.host ?? '';
    final header = _cookies.map((c) => '${c.name}=${c.value}').join('; ');
    final screenSize = MediaQuery.sizeOf(context);
    final maxDialogHeight = (screenSize.height - 210).clamp(140.0, 420.0);

    return AlertDialog(
      titlePadding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
      contentPadding: const EdgeInsets.fromLTRB(20, 8, 20, 12),
      actionsPadding: const EdgeInsets.fromLTRB(20, 0, 20, 14),
      title: const Text(
        '页面 Cookie',
        style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      ),
      content: ConstrainedBox(
        constraints: BoxConstraints(
          maxWidth: 460,
          maxHeight: maxDialogHeight,
        ),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(12),
          clipBehavior: Clip.antiAlias,
          decoration: BoxDecoration(
            color: GruPayColors.bg,
            border: Border.all(color: GruPayColors.border),
            borderRadius: BorderRadius.circular(10),
          ),
          child: _loading
              ? const Text('正在获取 Cookie…', style: TextStyle(fontSize: 13))
              : _error != null
                  ? Text(
                      _error!,
                      style: const TextStyle(
                        fontSize: 13,
                        color: GruPayColors.danger,
                      ),
                    )
                  : host.isEmpty
                      ? const Text(
                          '请先打开 HTTPS 网页',
                          style: TextStyle(fontSize: 13),
                        )
                      : Column(
                          mainAxisSize: MainAxisSize.min,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              mainAxisAlignment: MainAxisAlignment.spaceBetween,
                              children: [
                                Expanded(
                                  child: Text(
                                    '$host (${_cookies.length})',
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                      fontSize: 13,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                                if (_cookies.isNotEmpty)
                                  OutlinedButton(
                                    onPressed: () => _copy(header, '_all'),
                                    style: OutlinedButton.styleFrom(
                                      minimumSize: const Size(0, 28),
                                      padding: const EdgeInsets.symmetric(
                                        horizontal: 10,
                                      ),
                                    ),
                                    child: Text(
                                      _copiedKey == '_all' ? '已复制' : '复制全部',
                                      style: const TextStyle(fontSize: 12),
                                    ),
                                  ),
                              ],
                            ),
                            const SizedBox(height: 8),
                            if (_cookies.isEmpty)
                              const Text(
                                '暂无 Cookie',
                                style: TextStyle(
                                  fontSize: 12,
                                  color: GruPayColors.muted,
                                ),
                              )
                            else ...[
                              Container(
                                width: double.infinity,
                                constraints: const BoxConstraints(maxHeight: 56),
                                padding: const EdgeInsets.all(8),
                                decoration: BoxDecoration(
                                  color: GruPayColors.surface,
                                  border: Border.all(color: GruPayColors.border),
                                  borderRadius: BorderRadius.circular(8),
                                ),
                                child: SingleChildScrollView(
                                  child: SelectableText(
                                    header,
                                    style: const TextStyle(
                                      fontFamily: 'monospace',
                                      fontSize: 11,
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(height: 8),
                              Flexible(
                                child: ListView.separated(
                                  itemCount: _cookies.length,
                                  separatorBuilder: (_, _) =>
                                      const SizedBox(height: 6),
                                  itemBuilder: (_, index) {
                                    final c = _cookies[index];
                                    final key = '${c.name}_$index';
                                    return Container(
                                      padding: const EdgeInsets.all(8),
                                      decoration: BoxDecoration(
                                        color: GruPayColors.surface,
                                        border: Border.all(
                                          color: GruPayColors.border,
                                        ),
                                        borderRadius: BorderRadius.circular(8),
                                      ),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Row(
                                            children: [
                                              Expanded(
                                                child: Text(
                                                  c.name,
                                                  style: const TextStyle(
                                                    fontWeight: FontWeight.w600,
                                                    fontSize: 12,
                                                  ),
                                                  overflow:
                                                      TextOverflow.ellipsis,
                                                ),
                                              ),
                                              if (c.isHttpOnly)
                                                const _CookieFlag(
                                                  text: 'HttpOnly',
                                                ),
                                              if (c.isSecure)
                                                const _CookieFlag(text: 'Secure'),
                                              const SizedBox(width: 4),
                                              InkWell(
                                                onTap: () =>
                                                    _copy(c.value, key),
                                                child: Container(
                                                  padding: const EdgeInsets
                                                      .symmetric(
                                                    horizontal: 8,
                                                    vertical: 2,
                                                  ),
                                                  decoration: BoxDecoration(
                                                    color: GruPayColors.surfaceAlt,
                                                    border: Border.all(
                                                      color: GruPayColors.border,
                                                    ),
                                                    borderRadius:
                                                        BorderRadius.circular(6),
                                                  ),
                                                  child: Text(
                                                    _copiedKey == key
                                                        ? '已复制'
                                                        : '复制值',
                                                    style: const TextStyle(
                                                      fontSize: 11,
                                                    ),
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                          const SizedBox(height: 4),
                                          SelectableText(
                                            c.value,
                                            style: const TextStyle(
                                              fontFamily: 'monospace',
                                              fontSize: 11,
                                              color: GruPayColors.muted,
                                            ),
                                          ),
                                        ],
                                      ),
                                    );
                                  },
                                ),
                              ),
                            ],
                          ],
                        ),
        ),
      ),
      actions: [
        if (host.isNotEmpty)
          TextButton(
            style: TextButton.styleFrom(foregroundColor: GruPayColors.danger),
            onPressed: () async {
              await widget.onClearCookies();
              await _refresh();
            },
            child: const Text('清除'),
          ),
        OutlinedButton(onPressed: _refresh, child: const Text('刷新')),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('关闭'),
        ),
      ],
    );
  }
}

class _CookieFlag extends StatelessWidget {
  const _CookieFlag({required this.text});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(left: 4),
      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
      decoration: BoxDecoration(
        color: GruPayColors.primarySoft,
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w600,
          color: GruPayColors.primary,
        ),
      ),
    );
  }
}
