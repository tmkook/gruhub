import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../services/local_client_controller.dart';
import 'theme.dart';

class LoginPage extends StatefulWidget {
  const LoginPage({super.key, required this.controller});

  final LocalClientController controller;

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  static const _defaultEndpoint = String.fromEnvironment(
    'GRUPAY_ENDPOINT',
    defaultValue: 'http://127.0.0.1:8787',
  );
  static const _defaultUsername = String.fromEnvironment('GRUPAY_USERNAME');
  static const _defaultPassword = String.fromEnvironment('GRUPAY_PASSWORD');

  final _formKey = GlobalKey<FormState>();
  late final TextEditingController _endpointController;
  late final TextEditingController _usernameController;
  late final TextEditingController _passwordController;
  late final TextEditingController _deviceNameController;
  StreamSubscription<UiNotice>? _noticeSub;
  bool _obscurePassword = true;

  @override
  void initState() {
    super.initState();
    final ctrl = widget.controller;
    _endpointController = TextEditingController(
      text: ctrl.serverEndpoint.isNotEmpty
          ? ctrl.serverEndpoint
          : _defaultEndpoint,
    );
    _usernameController = TextEditingController(
      text: ctrl.loginUsername.isNotEmpty
          ? ctrl.loginUsername
          : _defaultUsername,
    );
    _passwordController = TextEditingController(text: _defaultPassword);
    _deviceNameController = TextEditingController(text: ctrl.deviceName);
    _noticeSub = ctrl.notices.listen((event) {
      if (!mounted) return;
      final overlay = Overlay.maybeOf(context, rootOverlay: true);
      if (overlay != null) {
        showAppToast(overlay, event.message, tone: event.tone);
      }
    });
  }

  @override
  void dispose() {
    unawaited(_noticeSub?.cancel());
    _endpointController.dispose();
    _usernameController.dispose();
    _passwordController.dispose();
    _deviceNameController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    final endpoint = _endpointController.text.trim();
    final uri = Uri.tryParse(endpoint);
    if (uri == null ||
        (uri.scheme != 'ws' &&
            uri.scheme != 'wss' &&
            uri.scheme != 'http' &&
            uri.scheme != 'https') ||
        uri.host.isEmpty) {
      final overlay = Overlay.maybeOf(context, rootOverlay: true);
      if (overlay != null) {
        showAppToast(overlay, '请输入有效的服务端地址（ws:// 或 wss://）');
      }
      return;
    }

    await widget.controller.signIn(
      endpoint: endpoint,
      username: _usernameController.text.trim(),
      password: _passwordController.text,
      deviceName: _deviceNameController.text.trim(),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isBusy = widget.controller.signingIn;

    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: RadialGradient(
            center: Alignment(0, -1.1),
            radius: 1.15,
            colors: [Color(0x1F1E88E5), GruPayColors.bg],
          ),
        ),
        child: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 368),
                child: Container(
                  padding: const EdgeInsets.fromLTRB(24, 28, 24, 24),
                  decoration: BoxDecoration(
                    color: GruPayColors.surface,
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(color: GruPayColors.border),
                    boxShadow: const [
                      BoxShadow(
                        color: Color(0x12111827),
                        blurRadius: 28,
                        offset: Offset(0, 10),
                      ),
                    ],
                  ),
                  child: Form(
                    key: _formKey,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        ClipRRect(
                          borderRadius: BorderRadius.circular(14),
                          child: Image.asset(
                            'assets/icon.png',
                            width: 56,
                            height: 56,
                            fit: BoxFit.cover,
                          ),
                        ),
                        const SizedBox(height: 12),
                        const Text(
                          'GRUPAY 核销客户端',
                          style: TextStyle(
                            fontSize: 19,
                            fontWeight: FontWeight.w700,
                            letterSpacing: -0.3,
                          ),
                        ),
                        const SizedBox(height: 22),
                        TextFormField(
                          controller: _endpointController,
                          keyboardType: TextInputType.url,
                          autocorrect: false,
                          textInputAction: TextInputAction.next,
                          decoration: const InputDecoration(
                            labelText: '服务端地址',
                            hintText: 'wss://pay.example.com/ws/client',
                            prefixIcon: Icon(Icons.dns_outlined, size: 18),
                          ),
                          validator: (v) => (v == null || v.trim().isEmpty)
                              ? '请输入服务端地址'
                              : null,
                        ),
                        const SizedBox(height: 12),
                        TextFormField(
                          controller: _usernameController,
                          maxLength: 128,
                          autocorrect: false,
                          textInputAction: TextInputAction.next,
                          decoration: const InputDecoration(
                            labelText: '用户名',
                            prefixIcon: Icon(Icons.person_outline, size: 18),
                            counterText: '',
                          ),
                          validator: (v) =>
                              (v == null || v.trim().isEmpty) ? '请输入用户名' : null,
                        ),
                        const SizedBox(height: 12),
                        TextFormField(
                          controller: _passwordController,
                          maxLength: 128,
                          obscureText: _obscurePassword,
                          textInputAction: TextInputAction.next,
                          decoration: InputDecoration(
                            labelText: '密码',
                            prefixIcon: const Icon(
                              Icons.lock_outline,
                              size: 18,
                            ),
                            suffixIcon: IconButton(
                              icon: Icon(
                                _obscurePassword
                                    ? Icons.visibility_outlined
                                    : Icons.visibility_off_outlined,
                                size: 18,
                                color: GruPayColors.muted,
                              ),
                              onPressed: () => setState(
                                () => _obscurePassword = !_obscurePassword,
                              ),
                            ),
                            counterText: '',
                          ),
                          validator: (v) =>
                              (v == null || v.isEmpty) ? '请输入密码' : null,
                        ),
                        const SizedBox(height: 12),
                        TextFormField(
                          controller: _deviceNameController,
                          maxLength: 128,
                          textInputAction: TextInputAction.done,
                          onFieldSubmitted: (_) => _submit(),
                          decoration: const InputDecoration(
                            labelText: '设备名称',
                            prefixIcon: Icon(Icons.devices_outlined, size: 18),
                            counterText: '',
                          ),
                          validator: (v) => (v == null || v.trim().isEmpty)
                              ? '请输入设备名称'
                              : null,
                        ),
                        const SizedBox(height: 20),
                        SizedBox(
                          width: double.infinity,
                          height: 44,
                          child: FilledButton(
                            onPressed: isBusy ? null : _submit,
                            child: isBusy
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: Colors.white,
                                    ),
                                  )
                                : const Text('登录'),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
