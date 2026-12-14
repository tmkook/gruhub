import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../models/client_models.dart';
import '../services/local_client_controller.dart';
import 'theme.dart';

class LogsPage extends StatefulWidget {
  const LogsPage({super.key, required this.controller});

  final LocalClientController controller;

  @override
  State<LogsPage> createState() => _LogsPageState();
}

class _LogsPageState extends State<LogsPage> {
  LogCategory? _category;
  final _searchCtrl = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _showLogDetail(LocalLogEntry entry) async {
    final fullText = [
      '时间：${formatDateTimeShort(entry.createdAt)}',
      '分类：${entry.category.label} · ${entry.level.label}',
      '动作：${entry.action}',
      '说明：${entry.message}',
      if (entry.payload.isNotEmpty) '详情：\n${entry.payload}',
    ].join('\n');

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Row(
          children: [
            PillBadge(text: entry.category.label, tone: entry.category.tone),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                entry.action,
                style: const TextStyle(
                  fontSize: 14,
                  fontFamily: 'monospace',
                  fontWeight: FontWeight.w600,
                ),
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
        content: SizedBox(
          width: 460,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  '${formatDateTimeShort(entry.createdAt)} · ${entry.level.label}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: GruPayColors.muted,
                  ),
                ),
                const SizedBox(height: 8),
                SelectableText(
                  entry.message,
                  style: const TextStyle(fontSize: 13.5),
                ),
                if (entry.payload.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Container(
                    constraints: const BoxConstraints(maxHeight: 220),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: GruPayColors.bg,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: GruPayColors.border),
                    ),
                    child: SingleChildScrollView(
                      child: SelectableText(
                        entry.payload,
                        style: const TextStyle(
                          fontSize: 12,
                          fontFamily: 'monospace',
                        ),
                      ),
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: fullText));
              widget.controller.emitNotice('已复制日志内容', tone: BadgeTone.info);
            },
            child: const Text('复制'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('关闭'),
          ),
        ],
      ),
    );
  }

  Future<void> _confirmClear() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('清空日志'),
        content: const Text('确认清空所有本地 WS 与操作日志记录？'),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: GruPayColors.danger),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('确认清空'),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      widget.controller.clearLogs();
    }
  }

  @override
  Widget build(BuildContext context) {
    final all = widget.controller.logs;
    final byCategory = _category == null
        ? all
        : all.where((e) => e.category == _category).toList();
    final q = _query.trim().toLowerCase();
    final filtered = q.isEmpty
        ? byCategory
        : byCategory
              .where(
                (e) =>
                    e.message.toLowerCase().contains(q) ||
                    e.action.toLowerCase().contains(q) ||
                    e.payload.toLowerCase().contains(q),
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
                onChanged: (v) => setState(() => _query = v),
                style: const TextStyle(fontSize: 13),
                decoration: InputDecoration(
                  hintText: '搜索关键词 / 动作',
                  prefixIcon: const Icon(Icons.search, size: 17),
                  prefixIconConstraints: const BoxConstraints(
                    minWidth: 34,
                    minHeight: 34,
                  ),
                  suffixIcon: _query.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.close, size: 15),
                          padding: EdgeInsets.zero,
                          onPressed: () {
                            _searchCtrl.clear();
                            setState(() => _query = '');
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
              width: 144,
              child: DropdownButtonFormField<LogCategory?>(
                initialValue: _category,
                isDense: true,
                decoration: const InputDecoration(
                  contentPadding: EdgeInsets.symmetric(
                    horizontal: 12,
                    vertical: 9,
                  ),
                ),
                items: [
                  DropdownMenuItem<LogCategory?>(
                    value: null,
                    child: Text(
                      '全部 (${all.length})',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                  for (final c in LogCategory.values)
                    DropdownMenuItem<LogCategory?>(
                      value: c,
                      child: Text(
                        '${c.label} (${all.where((e) => e.category == c).length})',
                        style: const TextStyle(fontSize: 13),
                      ),
                    ),
                ],
                onChanged: (v) => setState(() => _category = v),
              ),
            ),
            OutlinedButton.icon(
              onPressed: all.isEmpty ? null : _confirmClear,
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(0, 38),
                padding: const EdgeInsets.symmetric(horizontal: 12),
                textStyle: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                ),
              ),
              icon: const Icon(Icons.delete_sweep_outlined, size: 17),
              label: const Text('清空'),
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
                  Icons.article_outlined,
                  size: 28,
                  color: GruPayColors.muted,
                ),
                SizedBox(height: 8),
                Text(
                  '暂无匹配的日志记录',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: GruPayColors.muted, fontSize: 13),
                ),
              ],
            ),
          )
        else
          Material(
            color: GruPayColors.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: GruPayColors.border),
            ),
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                for (var i = 0; i < filtered.length; i++) ...[
                  if (i > 0)
                    const Divider(height: 1, color: GruPayColors.border),
                  _LogRow(
                    entry: filtered[i],
                    onTap: () => _showLogDetail(filtered[i]),
                  ),
                ],
              ],
            ),
          ),
      ],
    );
  }
}

class _LogRow extends StatelessWidget {
  const _LogRow({required this.entry, required this.onTap});

  final LocalLogEntry entry;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                PillBadge(
                  text: entry.category.label,
                  tone: entry.category.tone,
                  showDot: false,
                ),
                if (entry.level != LogLevel.info) ...[
                  const SizedBox(width: 6),
                  PillBadge(
                    text: entry.level.label,
                    tone: entry.level.tone,
                    showDot: false,
                  ),
                ],
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    entry.action,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 12,
                      fontFamily: 'monospace',
                      color: GruPayColors.muted,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  formatDateTimeShort(entry.createdAt),
                  style: const TextStyle(
                    fontSize: 11.5,
                    color: GruPayColors.muted,
                    fontFeatures: [FontFeature.tabularFigures()],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(
              entry.message,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 13, color: GruPayColors.text),
            ),
          ],
        ),
      ),
    );
  }
}
