import { settlementService } from "../services/settlement.service";

/**
 * 批量结算命令（极薄外壳）
 *
 * 运行：bun src/commands/settlement.ts
 * 环境变量：
 *   SETTLEMENT_BATCH_SIZE  单次最多处理订单数，默认 5000
 *   SETTLEMENT_DRY_RUN     true 时只预览不写库
 */
try {
  const result = await settlementService.execute({
    batchSize: Number(process.env.SETTLEMENT_BATCH_SIZE ?? 5000),
    dryRun: process.env.SETTLEMENT_DRY_RUN === "true",
  });

  if (!result.acquired) {
    console.log("已有结算任务在执行，跳过");
  } else {
    console.log(
      `结算完成：订单 ${result.processed_orders} 笔${result.dryRun ? "（dry-run）" : ""}，失败 ${result.failed_orders} 笔`,
    );
    for (const wallet of result.wallets) {
      console.log(
        `  商户 ${wallet.merchant_id} ${wallet.currency}：${wallet.orders} 笔，净变动 ${wallet.net_amount}${wallet.failed ? "（余额不足，已标记失败）" : ""}`,
      );
    }
  }

  process.exit(0);
} catch (err) {
  console.error("[settlement] 执行失败", err);
  process.exit(1);
}
