import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../models/client_models.dart';
import '../services/local_client_controller.dart';
import 'theme.dart';

enum _OrderFilter { all, pool, paid, expired }

class OrdersPage extends StatefulWidget {
  const OrdersPage({super.key, required this.controller});

  final LocalClientController controller;

  @override
  State<OrdersPage> createState() => _OrdersPageState();
}

class _OrdersPageState extends State<OrdersPage> {
  _OrderFilter _filter = _OrderFilter.all;
  final _searchCtrl = TextEditingController();
  String _searchQuery = '';
  bool _batchCreating = false;

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _showBatchCreateDialog() async {
    var amountDraft = '10000';
    var qtyDraft = '3';
    var channel = PayChannel.wechat;
    var extractSchema = false;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          title: const Text('批量建单'),
          content: SizedBox(
            width: 380,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  '批量创建预订单并放入本地码池，收到建单请求时优先匹配。',
                  style: TextStyle(fontSize: 12.5, color: GruPayColors.muted),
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
                    const SizedBox(width: 10),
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
                SegmentedButton<PayChannel>(
                  segments: PayChannel.values
                      .map((c) => ButtonSegment(value: c, label: Text(c.label)))
                      .toList(),
                  selected: {channel},
                  onSelectionChanged: (s) => setDialogState(() {
                    channel = s.first;
                    if (!channel.usesConfirm) {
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
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('取消'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('开始建单'),
            ),
          ],
        ),
      ),
    );
    final amount = int.tryParse(amountDraft.trim()) ?? 0;
    final qty = int.tryParse(qtyDraft.trim()) ?? 0;
    if (ok == true && amount > 0 && qty > 0 && !_batchCreating) {
      setState(() => _batchCreating = true);
      try {
        await widget.controller.batchCreatePoolOrders(
          amount: amount,
          channel: channel,
          quantity: qty,
          extractSchema: channel.usesConfirm && extractSchema,
        );
      } finally {
        if (mounted) setState(() => _batchCreating = false);
      }
    }
  }

  Future<void> _showOrderDetailDialog(LocalOrderRecord order) async {
    final accountLabel = order.accountUid.isNotEmpty
        ? '${order.accountNickname} (${order.accountUid})'
        : order.accountNickname;

    Future<void> copyText(String label, String value) async {
      if (value.isEmpty) return;
      await Clipboard.setData(ClipboardData(text: value));
      widget.controller.emitNotice('已复制$label', tone: BadgeTone.info);
    }

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('订单详情 · ¥${formatAmount(order.amount)}'),
        content: SizedBox(
          width: 420,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              _DetailRow(
                label: '账号',
                value: accountLabel,
                onCopy: () => copyText('账号', accountLabel),
              ),
              const Divider(height: 16, color: GruPayColors.border),
              _DetailRow(
                label: '订单号',
                value: order.orderNo.isNotEmpty ? order.orderNo : '未分配',
                monospace: true,
                onCopy: order.orderNo.isNotEmpty
                    ? () => copyText('订单号', order.orderNo)
                    : null,
              ),
              const Divider(height: 16, color: GruPayColors.border),
              _DetailRow(
                label: '交易号',
                value: order.tradeNo.isNotEmpty ? order.tradeNo : '—',
                monospace: true,
                onCopy: order.tradeNo.isNotEmpty
                    ? () => copyText('交易号', order.tradeNo)
                    : null,
              ),
              const Divider(height: 16, color: GruPayColors.border),
              _DetailRow(
                label: '支付链接',
                value: order.payUrl.isNotEmpty ? order.payUrl : '—',
                monospace: true,
                maxLines: 3,
                onCopy: order.payUrl.isNotEmpty
                    ? () => copyText('支付链接', order.payUrl)
                    : null,
              ),
              if (order.schemaUrl.isNotEmpty) ...[
                const Divider(height: 16, color: GruPayColors.border),
                _DetailRow(
                  label: 'Schema',
                  value: order.schemaUrl,
                  monospace: true,
                  maxLines: 3,
                  onCopy: () => copyText('Schema 链接', order.schemaUrl),
                ),
              ],
            ],
          ),
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final all = widget.controller.orders;
    final poolCount = all.where((o) => o.isPoolAvailable(now)).length;
    final paidCount = all
        .where((o) => o.status == OrderRecordStatus.paid)
        .length;
    final expiredCount = all
        .where((o) => o.status == OrderRecordStatus.expired)
        .length;

    final byStatus = switch (_filter) {
      _OrderFilter.all => all,
      _OrderFilter.pool => all.where((o) => o.isPoolAvailable(now)).toList(),
      _OrderFilter.paid =>
        all.where((o) => o.status == OrderRecordStatus.paid).toList(),
      _OrderFilter.expired =>
        all.where((o) => o.status == OrderRecordStatus.expired).toList(),
    };
    final q = _searchQuery.trim().toLowerCase();
    final filtered = q.isEmpty
        ? byStatus
        : byStatus
              .where(
                (o) =>
                    o.orderNo.toLowerCase().contains(q) ||
                    o.accountNickname.toLowerCase().contains(q) ||
                    o.accountUid.toLowerCase().contains(q),
              )
              .toList();

    return ListView(
      padding: const EdgeInsets.only(bottom: 20),
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            SizedBox(
              width: 210,
              child: TextField(
                controller: _searchCtrl,
                onChanged: (v) => setState(() => _searchQuery = v),
                style: const TextStyle(fontSize: 13),
                decoration: InputDecoration(
                  hintText: '搜索订单号 / 用户名',
                  prefixIcon: const Icon(Icons.search, size: 17),
                  prefixIconConstraints: const BoxConstraints(
                    minWidth: 34,
                    minHeight: 34,
                  ),
                  suffixIcon: _searchQuery.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.close, size: 15),
                          padding: EdgeInsets.zero,
                          onPressed: () {
                            _searchCtrl.clear();
                            setState(() => _searchQuery = '');
                          },
                        )
                      : null,
                  contentPadding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 9,
                  ),
                ),
              ),
            ),
            SizedBox(
              width: 150,
              child: DropdownButtonFormField<_OrderFilter>(
                initialValue: _filter,
                isDense: true,
                decoration: const InputDecoration(
                  contentPadding: EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                ),
                items: [
                  DropdownMenuItem(
                    value: _OrderFilter.all,
                    child: Text(
                      '全部 (${all.length})',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                  DropdownMenuItem(
                    value: _OrderFilter.pool,
                    child: Text(
                      '码池可用 ($poolCount)',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                  DropdownMenuItem(
                    value: _OrderFilter.paid,
                    child: Text(
                      '已支付 ($paidCount)',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                  DropdownMenuItem(
                    value: _OrderFilter.expired,
                    child: Text(
                      '已过期 ($expiredCount)',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _filter = v);
                },
              ),
            ),
            FilledButton.icon(
              onPressed: _batchCreating ? null : _showBatchCreateDialog,
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 38),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                textStyle: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
              icon: const Icon(Icons.playlist_add, size: 17),
              label: Text(_batchCreating ? '建单中…' : '批量建单'),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (filtered.isEmpty)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 34),
            decoration: BoxDecoration(
              color: GruPayColors.surface,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: GruPayColors.border),
            ),
            child: const Column(
              children: [
                Icon(
                  Icons.receipt_long_outlined,
                  size: 28,
                  color: GruPayColors.muted,
                ),
                SizedBox(height: 8),
                Text(
                  '暂无匹配订单记录',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: GruPayColors.muted, fontSize: 13),
                ),
              ],
            ),
          )
        else
          for (final order in filtered) ...[
            _OrderCard(
              order: order,
              now: now,
              onDetail: () => _showOrderDetailDialog(order),
              onQuery: order.status != OrderRecordStatus.paid &&
                      order.tradeNo.trim().isNotEmpty
                  ? () => widget.controller.queryOrderStatus(order.id)
                  : null,
              onNotify:
                  order.status == OrderRecordStatus.paid &&
                      order.orderNo.isNotEmpty &&
                      order.notifyStatus != NotifyServerStatus.success
                  ? () => widget.controller.retryNotifyServer(order.id)
                  : null,
            ),
            const SizedBox(height: 10),
          ],
      ],
    );
  }
}

class _OrderCard extends StatelessWidget {
  const _OrderCard({
    required this.order,
    required this.now,
    required this.onDetail,
    required this.onQuery,
    required this.onNotify,
  });

  final LocalOrderRecord order;
  final DateTime now;
  final VoidCallback onDetail;
  final VoidCallback? onQuery;
  final VoidCallback? onNotify;

  @override
  Widget build(BuildContext context) {
    final inPool = order.isPoolAvailable(now);
    final remSec = order.remainingExpirySeconds(now);
    final isPaid = order.status == OrderRecordStatus.paid;
    final badgeText = inPool
        ? '码池可用'
        : (order.status == OrderRecordStatus.pending && order.orderNo.isNotEmpty
              ? '已分配待付'
              : order.status.label);
    final badgeTone = inPool ? BadgeTone.info : order.status.tone;
    final accountText = order.accountUid.isNotEmpty
        ? '${order.accountNickname}(${order.accountUid})'
        : order.accountNickname;

    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: GruPayColors.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: GruPayColors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // 第一行：昵称(ID) + 渠道 + 状态 + 通知状态 ｜ 右侧金额
          Row(
            children: [
              Expanded(
                child: Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 170),
                      child: Text(
                        accountText,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                    PillBadge(
                      text: order.channel.label,
                      tone: BadgeTone.neutral,
                      showDot: false,
                    ),
                    PillBadge(text: badgeText, tone: badgeTone),
                    if (isPaid)
                      PillBadge(
                        text:
                            '${order.notifyStatus.label}(${order.notifyCount})',
                        tone: order.notifyStatus.tone,
                      ),
                    if (order.isTest)
                      const PillBadge(
                        text: '测试入池',
                        tone: BadgeTone.info,
                        showDot: false,
                      ),
                    if (!isPaid &&
                        order.status == OrderRecordStatus.pending &&
                        remSec > 0)
                      Text(
                        '剩 ${remSec ~/ 60}m${remSec % 60}s',
                        style: const TextStyle(
                          fontSize: 11.5,
                          color: GruPayColors.warn,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Text(
                '¥${formatAmount(order.amount)}',
                style: const TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          // 第二行：订单号 ｜ 右侧时间
          Row(
            children: [
              Expanded(
                child: Text(
                  '订单号：${order.orderNo.isNotEmpty ? order.orderNo : "未分配"}',
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: 12,
                    color: GruPayColors.muted,
                    fontFamily: 'monospace',
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Text(
                formatDateTimeShort(order.createdAt),
                style: const TextStyle(
                  fontSize: 12,
                  color: GruPayColors.muted,
                  fontFeatures: [FontFeature.tabularFigures()],
                ),
              ),
            ],
          ),
          const Divider(height: 20, color: GruPayColors.border),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              OutlinedButton(
                onPressed: onDetail,
                style: _btnStyle,
                child: const Text('详情'),
              ),
              OutlinedButton(
                onPressed: onQuery,
                style: _btnStyle,
                child: const Text('查单'),
              ),
              OutlinedButton(
                onPressed: onNotify,
                style: _btnStyle,
                child: const Text('通知'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  static final ButtonStyle _btnStyle = OutlinedButton.styleFrom(
    minimumSize: const Size(0, 32),
    padding: const EdgeInsets.symmetric(horizontal: 12),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
  );
}

class _DetailRow extends StatelessWidget {
  const _DetailRow({
    required this.label,
    required this.value,
    this.monospace = false,
    this.maxLines = 1,
    this.onCopy,
  });

  final String label;
  final String value;
  final bool monospace;
  final int maxLines;
  final VoidCallback? onCopy;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 64,
          child: Text(
            label,
            style: const TextStyle(fontSize: 12.5, color: GruPayColors.muted),
          ),
        ),
        Expanded(
          child: SelectableText(
            value,
            maxLines: maxLines,
            style: TextStyle(
              fontSize: 12.5,
              color: GruPayColors.text,
              fontFamily: monospace ? 'monospace' : null,
            ),
          ),
        ),
        if (onCopy != null)
          IconButton(
            tooltip: '复制$label',
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints.tightFor(width: 28, height: 28),
            icon: const Icon(
              Icons.copy_outlined,
              size: 15,
              color: GruPayColors.muted,
            ),
            onPressed: onCopy,
          ),
      ],
    );
  }
}
