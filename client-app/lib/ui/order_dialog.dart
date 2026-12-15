import 'package:material_ui/material_ui.dart';

import '../models/client_models.dart';
import 'theme.dart';

class PayChannelField extends StatelessWidget {
  const PayChannelField({super.key, required this.onChanged});

  final ValueChanged<PayChannel> onChanged;

  @override
  Widget build(BuildContext context) => DropdownButtonFormField<PayChannel>(
    initialValue: PayChannel.wechat,
    isExpanded: true,
    decoration: const InputDecoration(labelText: '支付方式'),
    items: [
      for (final method in PayChannel.values)
        DropdownMenuItem(
          value: method,
          child: Text('${method.label}（${method.name}）'),
        ),
    ],
    onChanged: (value) {
      if (value != null) onChanged(value);
    },
  );
}

typedef OrderOptions = ({
  int amount,
  int quantity,
  PayChannel channel,
  bool extractSchema,
});

Future<OrderOptions?> showOrderDialog(
  BuildContext context, {
  String? accountName,
}) {
  final batch = accountName == null;
  var amountDraft = batch ? '10000' : '100';
  var qtyDraft = '1';
  var channel = PayChannel.wechat;
  var extractSchema = false;
  var invalid = false;
  return showDialog<OrderOptions>(
    context: context,
    builder: (ctx) => StatefulBuilder(
      builder: (ctx, setDialogState) => AlertDialog(
        title: Text(batch ? '批量建单' : '测试建单'),
        scrollable: true,
        content: SizedBox(
          width: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                batch
                    ? '批量创建预订单并放入本地码池，收到建单请求时优先匹配。'
                    : '为「$accountName」测试建单一笔，成功后账号恢复正常并放入码池。',
                style: const TextStyle(
                  fontSize: 12.5,
                  color: GruPayColors.muted,
                ),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextFormField(
                      initialValue: amountDraft,
                      keyboardType: TextInputType.number,
                      onChanged: (v) => amountDraft = v,
                      decoration: const InputDecoration(labelText: '每笔金额（分）'),
                    ),
                  ),
                  if (batch) const SizedBox(width: 10),
                  if (batch)
                    Expanded(
                      child: TextFormField(
                        initialValue: qtyDraft,
                        keyboardType: TextInputType.number,
                        onChanged: (v) => qtyDraft = v,
                        decoration: const InputDecoration(
                          labelText: '数量（1~50）',
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 12),
              if (invalid) Text(batch ? '请输入正整数金额和 1 至 50 的数量' : '金额必须为正整数分'),
              PayChannelField(
                onChanged: (value) => setDialogState(() {
                  channel = value;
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
                value: channel.usesConfirm && extractSchema,
                onChanged: channel.usesConfirm
                    ? (v) => setDialogState(() => extractSchema = v == true)
                    : null,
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
            onPressed: () {
              final amount = int.tryParse(amountDraft.trim()) ?? 0;
              final qty = int.tryParse(qtyDraft.trim()) ?? 0;
              if (amount <= 0 || qty < 1 || qty > 50) {
                setDialogState(() => invalid = true);
                return;
              }
              Navigator.of(ctx).pop((
                amount: amount,
                quantity: qty,
                channel: channel,
                extractSchema: channel.usesConfirm && extractSchema,
              ));
            },
            child: const Text('开始建单'),
          ),
        ],
      ),
    ),
  );
}
