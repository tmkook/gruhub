import { cleanupService } from "../services/cleanup.service";

/**
 * 数据归档命令（极薄外壳）
 *
 * 运行：bun src/commands/cleanup.ts
 * 环境变量：
 *   CLEANUP_BATCH_SIZE  单批删除条数，默认 5000
 * 保留期读取 settings.data_retention_days（默认 90 天）。
 */
try {
  const result = await cleanupService.run(
    Number(process.env.CLEANUP_BATCH_SIZE ?? 5000),
  );

  if (!result.acquired) {
    console.log("已有归档任务在执行，跳过");
  } else {
    console.log(
      `归档完成（保留 ${result.retention_days} 天）：订单 ${result.orders}，日志 ${result.logs}，统计 ${result.stats}，流水 ${result.ledgers}，已确认过期预订单 ${result.expiredCodes}`,
    );
  }

  process.exit(0);
} catch (err) {
  console.error("[cleanup] 执行失败", err);
  process.exit(1);
}
