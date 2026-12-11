import 'package:flutter/material.dart';

import '../services/ws_client_service.dart';
import 'theme.dart';

Future<bool> showAuthorizationDialog({
  required BuildContext context,
  required WsClientService client,
  int? accountId,
}) async {
  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: true,
    builder: (ctx) => _AuthorizationDialog(
      client: client,
      accountId: accountId,
    ),
  );
  return result == true;
}

class _AuthorizationDialog extends StatefulWidget {
  const _AuthorizationDialog({
    required this.client,
    this.accountId,
  });

  final WsClientService client;
  final int? accountId;

  @override
  State<_AuthorizationDialog> createState() => _AuthorizationDialogState();
}

class _AuthorizationDialogState extends State<_AuthorizationDialog> {
  final _grantController = TextEditingController();
  bool _submitting = false;

  @override
  void dispose() {
    _grantController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final grant = _grantController.text.trim();
    if (grant.isEmpty) {
      showAppToast(context, '请输入授权凭据');
      return;
    }
    setState(() => _submitting = true);
    try {
      await widget.client.authorizeAccount(
        accountId: widget.accountId,
        grant: grant,
      );
      if (mounted) {
        showAppToast(context, '授权成功', tone: ToastTone.success);
        Navigator.of(context).pop(true);
      }
    } on StateError catch (e) {
      if (mounted) {
        setState(() => _submitting = false);
        showAppToast(context, e.message);
      }
    } catch (e) {
      if (mounted) {
        setState(() => _submitting = false);
        showAppToast(context, e.toString());
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      titlePadding: const EdgeInsets.fromLTRB(20, 20, 20, 8),
      contentPadding: const EdgeInsets.fromLTRB(20, 8, 20, 14),
      actionsPadding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
      title: const Text(
        '填写授权凭据',
        style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
      ),
      content: SizedBox(
        width: 380,
        child: TextField(
          controller: _grantController,
          minLines: 2,
          maxLines: 5,
          maxLength: 8192,
          autocorrect: false,
          autofocus: true,
          style: const TextStyle(fontFamily: 'monospace', fontSize: 12.5),
          decoration: const InputDecoration(
            labelText: '授权凭据',
            hintText: '粘贴渠道签发的授权凭据以完成绑定',
            alignLabelWithHint: true,
            counterText: '',
          ),
        ),
      ),
      actions: [
        OutlinedButton(
          onPressed: _submitting ? null : () => Navigator.of(context).pop(false),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: _submitting ? null : _submit,
          child: Text(_submitting ? '提交中…' : '提交'),
        ),
      ],
    );
  }
}
