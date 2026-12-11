import 'dart:async';

import 'package:flutter/material.dart';

import '../models/client_models.dart';
import '../services/device_service.dart';
import '../services/ws_client_service.dart';
import 'theme.dart';

class LoginPage extends StatefulWidget {
  const LoginPage({
    super.key,
    required this.client,
    this.initialCredentials,
  });

  final WsClientService client;
  final LoginCredentials? initialCredentials;

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  static const _defaultEndpoint = String.fromEnvironment('GRUPAY_ENDPOINT');
  static const _defaultUsername = String.fromEnvironment('GRUPAY_USERNAME');
  static const _defaultPassword = String.fromEnvironment('GRUPAY_PASSWORD');
  static const _defaultDeviceName = String.fromEnvironment('GRUPAY_DEVICE_NAME');

  final _formKey = GlobalKey<FormState>();
  final _endpointController = TextEditingController(text: _defaultEndpoint);
  final _usernameController = TextEditingController(text: _defaultUsername);
  final _passwordController = TextEditingController(text: _defaultPassword);
  final _deviceNameController = TextEditingController(text: _defaultDeviceName);
  bool _obscurePassword = true;

  @override
  void initState() {
    super.initState();
    _syncInitial(widget.initialCredentials);
    unawaited(_fillDefaultDeviceName());
  }

  Future<void> _fillDefaultDeviceName() async {
    if (_deviceNameController.text.trim().isNotEmpty) return;
    final name = await DeviceService.instance.getDefaultDeviceName();
    if (!mounted) return;
    if (_deviceNameController.text.trim().isEmpty && name.trim().isNotEmpty) {
      _deviceNameController.text = name.trim();
    }
  }

  @override
  void didUpdateWidget(covariant LoginPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialCredentials != oldWidget.initialCredentials &&
        widget.initialCredentials != null) {
      _syncInitial(widget.initialCredentials);
    }
  }

  void _syncInitial(LoginCredentials? creds) {
    if (creds == null) return;
    _endpointController.text = creds.endpoint;
    _usernameController.text = creds.username;
    if (creds.deviceName.trim().isNotEmpty) {
      _deviceNameController.text = creds.deviceName;
    }
  }

  @override
  void dispose() {
    _endpointController.dispose();
    _usernameController.dispose();
    _passwordController.dispose();
    _deviceNameController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!(_formKey.currentState?.validate() ?? false)) return;
    try {
      final normalizedEndpoint = validateEndpoint(_endpointController.text);
      final creds = LoginCredentials(
        endpoint: normalizedEndpoint,
        username: _usernameController.text.trim(),
        password: _passwordController.text,
        deviceName: _deviceNameController.text.trim(),
      );
      await widget.client.signIn(creds);
    } on FormatException catch (e) {
      if (mounted) showAppToast(context, e.message);
    } on StateError catch (e) {
      if (mounted) showAppToast(context, e.message);
    } catch (e) {
      if (mounted) showAppToast(context, e.toString());
    }
  }

  @override
  Widget build(BuildContext context) {
    final isBusy = widget.client.connectionTone == ConnectionTone.busy;

    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: RadialGradient(
            center: Alignment(0, -1.1),
            radius: 1.15,
            colors: [
              Color(0x1F1E88E5),
              GruPayColors.bg,
            ],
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
                          'GRUPAY 客户端',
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
                            prefixIcon: const Icon(Icons.lock_outline, size: 18),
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
                          child: isBusy
                              ? OutlinedButton.icon(
                                  onPressed: widget.client.cancelConnect,
                                  icon: const SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  ),
                                  label: const Text('连接中… 点击取消'),
                                )
                              : FilledButton(
                                  onPressed: _submit,
                                  child: const Text('登录'),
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
