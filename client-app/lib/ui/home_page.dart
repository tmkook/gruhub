import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import '../models/client_models.dart';
import '../services/local_client_controller.dart';
import 'order_dialog.dart';
import 'theme.dart';

class HomePage extends StatelessWidget {
  const HomePage({
    super.key,
    required this.controller,
    required this.onAddAccount,
    required this.onOpenBrowser,
  });

  final LocalClientController controller;
  final void Function(DeviceProfile profile) onAddAccount;
  final void Function(String accountId) onOpenBrowser;

  Future<void> _editAccountSettings(
    BuildContext context,
    LocalAccount account,
  ) async {
    var targetDraft = account.rechargeTarget;
    var weightDraft = '${account.weight}';
    var dailyYuanDraft = account.dailyLimit > 0
        ? (account.dailyLimit / 100).toStringAsFixed(
            account.dailyLimit % 100 == 0 ? 0 : 2,
          )
        : '0';
    var totalYuanDraft = account.totalLimit > 0
        ? (account.totalLimit / 100).toStringAsFixed(
            account.totalLimit % 100 == 0 ? 0 : 2,
          )
        : '0';

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('账号设置'),
        content: SizedBox(
          width: 380,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '当前登录账号：${account.externalId.isEmpty ? "未识别" : account.externalId}',
                  style: const TextStyle(
                    fontSize: 12.5,
                    color: GruPayColors.muted,
                  ),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  initialValue: targetDraft,
                  onChanged: (v) => targetDraft = v,
                  decoration: const InputDecoration(
                    labelText: '帮充目标账号',
                    hintText: '留空表示为本账号自充',
                  ),
                ),
                const SizedBox(height: 12),
                TextFormField(
                  initialValue: weightDraft,
                  keyboardType: TextInputType.number,
                  onChanged: (v) => weightDraft = v,
                  decoration: const InputDecoration(
                    labelText: '调度权重（1~9999，越大越优先建单）',
                    hintText: '默认 100',
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextFormField(
                        initialValue: dailyYuanDraft,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        onChanged: (v) => dailyYuanDraft = v,
                        decoration: const InputDecoration(
                          labelText: '日限额（元）',
                          hintText: '0 表示不限',
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: TextFormField(
                        initialValue: totalYuanDraft,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        onChanged: (v) => totalYuanDraft = v,
                        decoration: const InputDecoration(
                          labelText: '总限额（元）',
                          hintText: '0 表示不限',
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    if (ok == true) {
      final dailyYuan = double.tryParse(dailyYuanDraft.trim()) ?? 0;
      final totalYuan = double.tryParse(totalYuanDraft.trim()) ?? 0;
      final weight = int.tryParse(weightDraft.trim()) ?? account.weight;
      controller.updateAccountSettings(
        accountId: account.id,
        rechargeTarget: targetDraft.trim(),
        dailyLimit: dailyYuan > 0 ? (dailyYuan * 100).round() : 0,
        totalLimit: totalYuan > 0 ? (totalYuan * 100).round() : 0,
        weight: weight,
      );
    }
  }

  Future<void> _showUpdateDialog(BuildContext context) async {
    final url = controller.updateUrl;
    final notes = controller.updateNotes;
    final open = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('发现新版本 v${controller.latestVersion}'),
        content: SizedBox(
          width: 380,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '当前版本 v${LocalClientController.appVersion}',
                  style: const TextStyle(
                    fontSize: 12.5,
                    color: GruPayColors.muted,
                  ),
                ),
                if (notes.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  const Text(
                    '更新说明',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 6),
                  SelectableText(
                    notes,
                    style: const TextStyle(fontSize: 13, height: 1.5),
                  ),
                ],
                if (url.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  const Text(
                    '下载地址',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 6),
                  SelectableText(
                    url,
                    style: const TextStyle(
                      fontSize: 12.5,
                      color: GruPayColors.primary,
                    ),
                  ),
                ],
              ],
            ),
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('稍后'),
          ),
          if (url.isNotEmpty)
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('打开下载页'),
            ),
        ],
      ),
    );
    if (open == true) {
      final opened = await openExternalUrl(url);
      if (!opened) {
        await Clipboard.setData(ClipboardData(text: url));
        controller.emitNotice('无法打开浏览器，下载链接已复制', tone: BadgeTone.info);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final accounts = controller.accounts;
    final cap = controller.capacity;
    final cfg = controller.config;
    final now = DateTime.now();

    return ListView(
      padding: const EdgeInsets.only(bottom: 20),
      children: [
        // 新版本提示（服务端 WS 下发或手动检查后展示）
        if (controller.hasNewVersion) ...[
          InkWell(
            onTap: () => _showUpdateDialog(context),
            borderRadius: BorderRadius.circular(10),
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
              decoration: BoxDecoration(
                color: GruPayColors.primarySoft,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(
                  color: GruPayColors.primary.withValues(alpha: 0.35),
                ),
              ),
              child: Row(
                children: [
                  const Icon(
                    Icons.system_update_alt,
                    size: 16,
                    color: GruPayColors.primary,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '发现新版本 v${controller.latestVersion}，点击查看更新说明',
                      style: const TextStyle(
                        fontSize: 12.5,
                        color: GruPayColors.primary,
                      ),
                    ),
                  ),
                  const Icon(
                    Icons.chevron_right,
                    size: 16,
                    color: GruPayColors.primary,
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        // 全局接单未开启提示（紧贴顶栏开关下方）
        if (!controller.deviceReady) ...[
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: GruPayColors.warnSoft,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(
                color: GruPayColors.warn.withValues(alpha: 0.35),
              ),
            ),
            child: Row(
              children: [
                Icon(Icons.info_outline, size: 16, color: GruPayColors.warn),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    controller.versionBlocked
                        ? '当前版本 v${LocalClientController.appVersion} 低于最低支持版本 v${controller.minVersion}，请更新后再开启接单。'
                        : '当前全局接单状态未开启，请准备好后在设置中开启。',
                    style: TextStyle(fontSize: 12.5, color: GruPayColors.warn),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],
        // 可用余额 / 今日支付 / 昨日支付 一行三列
        Row(
          children: [
            Expanded(
              child: _StatCard(
                icon: Icons.account_balance_wallet_outlined,
                iconBg: GruPayColors.primarySoft,
                iconColor: GruPayColors.primary,
                label: '可用余额',
                value: formatAmount(controller.availableBalance),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _StatCard(
                icon: Icons.today_outlined,
                iconBg: GruPayColors.primarySoft,
                iconColor: GruPayColors.primary,
                label: '今日支付',
                value: formatAmount(controller.totalTodayAmount),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: _StatCard(
                icon: Icons.history_outlined,
                iconBg: GruPayColors.primarySoft,
                iconColor: GruPayColors.primary,
                label: '昨日支付',
                value: formatAmount(controller.totalYesterdayAmount),
              ),
            ),
          ],
        ),
        const SizedBox(height: 18),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              children: [
                Text(
                  '账号列表 (${accounts.length})',
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(width: 8),
                Text(
                  '就绪 ${cap.readyAccountCount} · 可用 ${cap.freeSlots}',
                  style: const TextStyle(
                    fontSize: 12,
                    color: GruPayColors.muted,
                  ),
                ),
              ],
            ),
            PopupMenuButton<DeviceProfile>(
              tooltip: '选择模拟设备添加账号',
              position: PopupMenuPosition.under,
              offset: const Offset(0, 6),
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(12),
                side: const BorderSide(color: GruPayColors.border),
              ),
              color: GruPayColors.surface,
              onSelected: onAddAccount,
              itemBuilder: (ctx) => [
                for (final p in controller.devices)
                  PopupMenuItem<DeviceProfile>(
                    value: p,
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          p.name,
                          style: const TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                        const SizedBox(width: 14),
                        Text(
                          p.screenLabel,
                          style: const TextStyle(
                            fontSize: 11.5,
                            color: GruPayColors.muted,
                          ),
                        ),
                      ],
                    ),
                  ),
              ],
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  color: GruPayColors.primary,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: const Icon(Icons.add, size: 20, color: Colors.white),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        if (accounts.isEmpty)
          const _EmptyCard(
            icon: Icons.person_add_alt_1_outlined,
            text: '暂无账号，点击右上角 + 添加并登录',
          )
        else
          for (final account in accounts) ...[
            _AccountCard(
              account: account,
              now: now,
              config: cfg,
              onEditSettings: () => _editAccountSettings(context, account),
              onOpenBrowser: () => onOpenBrowser(account.id),
              onToggleAccept: () => controller.setAccountAcceptStatus(
                account.id,
                account.acceptStatus == AcceptStatus.receiving
                    ? AcceptStatus.paused
                    : AcceptStatus.receiving,
              ),
              isTesting: controller.isAccountTesting(account.id),
              onTestRecover: () async {
                final options = await showOrderDialog(
                  context,
                  accountName: account.nickname,
                );
                if (!context.mounted || options == null) return;
                await controller.testRecoverAccount(
                  account.id,
                  amount: options.amount,
                  channel: options.channel,
                  extractSchema: options.extractSchema,
                );
              },
              onDelete: () async {
                final confirmed = await showDialog<bool>(
                  context: context,
                  builder: (ctx) => AlertDialog(
                    title: const Text('移除账号'),
                    content: Text('确认删除「${account.nickname}」及其全部关联订单？删除后无法恢复。'),
                    actions: [
                      OutlinedButton(
                        onPressed: () => Navigator.of(ctx).pop(false),
                        child: const Text('取消'),
                      ),
                      FilledButton(
                        style: FilledButton.styleFrom(
                          backgroundColor: GruPayColors.danger,
                        ),
                        onPressed: () => Navigator.of(ctx).pop(true),
                        child: const Text('确认移除'),
                      ),
                    ],
                  ),
                );
                if (confirmed == true) {
                  controller.removeAccount(account.id);
                }
              },
            ),
            const SizedBox(height: 10),
          ],
      ],
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.icon,
    required this.iconBg,
    required this.iconColor,
    required this.label,
    required this.value,
  });

  final IconData icon;
  final Color iconBg;
  final Color iconColor;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: GruPayColors.surface,
        border: Border.all(color: GruPayColors.border),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 24,
                height: 24,
                decoration: BoxDecoration(
                  color: iconBg,
                  borderRadius: BorderRadius.circular(7),
                ),
                child: Icon(icon, size: 14, color: iconColor),
              ),
              const SizedBox(width: 6),
              Flexible(
                child: Text(
                  label,
                  style: const TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: GruPayColors.muted,
                  ),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            value,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w700,
              letterSpacing: -0.3,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
          ),
        ],
      ),
    );
  }
}

class _EmptyCard extends StatelessWidget {
  const _EmptyCard({required this.icon, required this.text});

  final IconData icon;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 34),
      decoration: BoxDecoration(
        color: GruPayColors.surface,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: GruPayColors.border),
      ),
      child: Column(
        children: [
          Icon(
            icon,
            size: 28,
            color: GruPayColors.muted.withValues(alpha: 0.6),
          ),
          const SizedBox(height: 8),
          Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: GruPayColors.muted, fontSize: 13),
          ),
        ],
      ),
    );
  }
}

class _AccountCard extends StatelessWidget {
  const _AccountCard({
    required this.account,
    required this.now,
    required this.config,
    required this.onEditSettings,
    required this.onOpenBrowser,
    required this.onToggleAccept,
    required this.isTesting,
    required this.onTestRecover,
    required this.onDelete,
  });

  final LocalAccount account;
  final DateTime now;
  final SchedulerConfig config;
  final VoidCallback onEditSettings;
  final VoidCallback onOpenBrowser;
  final VoidCallback onToggleAccept;
  final bool isTesting;
  final VoidCallback onTestRecover;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final isAbnormal = account.accountStatus == AccountHealthStatus.abnormal;
    final isReceiving = account.acceptStatus == AcceptStatus.receiving;
    final healthBadge = account.accountStatus == AccountHealthStatus.normal
        ? '正常'
        : switch (account.abnormalType) {
            AccountAbnormalType.frequent => '异常(操作频繁)',
            AccountAbnormalType.risk => '异常(违规操作)',
            AccountAbnormalType.authExpired => '异常(登录失效)',
            AccountAbnormalType.needsVerify => '异常(需验证)',
            AccountAbnormalType.none => '异常',
          };
    final stateSub = account.displayStatusSubtitle(
      now,
      config.minCooldownSeconds,
    );

    final uidText = account.externalId.isEmpty ? '未识别账号' : account.externalId;
    final avatarChar = account.nickname.trim().isNotEmpty
        ? account.nickname.trim().substring(0, 1).toUpperCase()
        : '账';
    final dailyLimitText = account.dailyLimit > 0
        ? '${formatAmount(account.todayAmount)}/${formatAmount(account.dailyLimit)}'
        : '不限';

    return Material(
      color: GruPayColors.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: const BorderSide(color: GruPayColors.border),
      ),
      clipBehavior: Clip.antiAlias,
      child: Padding(
        padding: const EdgeInsets.all(15),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // 顶行：头像 + 昵称/uid/限额  |  右侧：接单状态 + 账号状态 + 状态说明
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                CircleAvatar(
                  radius: 20,
                  backgroundColor: GruPayColors.primarySoft,
                  backgroundImage: account.avatarUrl.isNotEmpty
                      ? NetworkImage(account.avatarUrl)
                      : null,
                  child: account.avatarUrl.isEmpty
                      ? Text(
                          avatarChar,
                          style: const TextStyle(
                            color: GruPayColors.primary,
                            fontWeight: FontWeight.w700,
                            fontSize: 15,
                          ),
                        )
                      : null,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              account.nickname,
                              style: const TextStyle(
                                fontSize: 14.5,
                                fontWeight: FontWeight.w600,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          const SizedBox(width: 6),
                          PillBadge(
                            text: account.deviceName,
                            tone: BadgeTone.neutral,
                            showDot: false,
                          ),
                        ],
                      ),
                      const SizedBox(height: 3),
                      InkWell(
                        onTap: onEditSettings,
                        borderRadius: BorderRadius.circular(6),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 2),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Flexible(
                                child: Text(
                                  'ID: $uidText  权重: ${account.weight}  限额: $dailyLimitText',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color:
                                        (account.isDailyLimitReached ||
                                            account.isTotalLimitReached)
                                        ? GruPayColors.danger
                                        : GruPayColors.primary,
                                    fontWeight: FontWeight.w500,
                                    fontFeatures: const [
                                      FontFeature.tabularFigures(),
                                    ],
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                              const SizedBox(width: 4),
                              const Icon(
                                Icons.edit_outlined,
                                size: 13,
                                color: GruPayColors.primary,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 10),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Wrap(
                      spacing: 5,
                      runSpacing: 4,
                      alignment: WrapAlignment.end,
                      children: [
                        PillBadge(
                          text: isReceiving ? '启用' : '暂停',
                          tone: isReceiving
                              ? BadgeTone.success
                              : BadgeTone.neutral,
                        ),
                        PillBadge(
                          text: healthBadge,
                          tone: account.accountStatus.tone,
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 180),
                      child: Text(
                        stateSub,
                        textAlign: TextAlign.right,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          color:
                              (isAbnormal ||
                                  account.isDailyLimitReached ||
                                  account.isTotalLimitReached)
                              ? GruPayColors.danger
                              : (isReceiving
                                    ? GruPayColors.success
                                    : GruPayColors.muted),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
            const SizedBox(height: 12),
            // 统计行：今日/昨日支付、今日/昨日订单、今日/昨日成率
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: GruPayColors.surfaceAlt,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: GruPayColors.border),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: _PairMetric(
                      label: '今日 / 昨日支付',
                      value:
                          '${formatAmount(account.todayAmount)} / ${formatAmount(account.yesterdayAmount)}',
                    ),
                  ),
                  Container(width: 1, height: 24, color: GruPayColors.border),
                  Expanded(
                    child: _PairMetric(
                      label: '今日 / 昨日订单',
                      value:
                          '${account.todayOrderCount} / ${account.yesterdayOrderCount}',
                    ),
                  ),
                  Container(width: 1, height: 24, color: GruPayColors.border),
                  Expanded(
                    child: _PairMetric(
                      label: '今日 / 昨日成率',
                      value:
                          '${account.todaySuccessRateText} / ${account.yesterdaySuccessRateText}',
                    ),
                  ),
                ],
              ),
            ),
            const Divider(height: 20, color: GruPayColors.border),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton(
                  onPressed: onOpenBrowser,
                  style: _smallBtnStyle,
                  child: const Text('打开'),
                ),
                OutlinedButton(
                  onPressed: onToggleAccept,
                  style: _smallBtnStyle,
                  child: Text(isReceiving ? '暂停' : '启用'),
                ),
                OutlinedButton(
                  onPressed: isTesting ? null : onTestRecover,
                  style: _smallBtnStyle.copyWith(
                    foregroundColor: const WidgetStatePropertyAll(
                      GruPayColors.primary,
                    ),
                    side: const WidgetStatePropertyAll(
                      BorderSide(color: GruPayColors.primary),
                    ),
                  ),
                  child: Text(isTesting ? '测试中…' : '测试'),
                ),
                OutlinedButton(
                  onPressed: onDelete,
                  style: _smallBtnStyle.copyWith(
                    backgroundColor: const WidgetStatePropertyAll(
                      GruPayColors.dangerSoft,
                    ),
                    foregroundColor: const WidgetStatePropertyAll(
                      GruPayColors.danger,
                    ),
                    side: const WidgetStatePropertyAll(
                      BorderSide(color: GruPayColors.dangerBorder),
                    ),
                  ),
                  child: const Text('删除'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  static final ButtonStyle _smallBtnStyle = OutlinedButton.styleFrom(
    minimumSize: const Size(0, 32),
    padding: const EdgeInsets.symmetric(horizontal: 12),
    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
    textStyle: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
  );
}

class _PairMetric extends StatelessWidget {
  const _PairMetric({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 11, color: GruPayColors.muted),
            overflow: TextOverflow.ellipsis,
          ),
          const SizedBox(height: 2),
          Text(
            value,
            style: const TextStyle(
              fontSize: 12.5,
              fontWeight: FontWeight.w600,
              fontFeatures: [FontFeature.tabularFigures()],
            ),
            overflow: TextOverflow.ellipsis,
          ),
        ],
      ),
    );
  }
}
