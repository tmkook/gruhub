import { statsService } from "../services/stats.service";

/**
 * 日终统计命令（极薄外壳）
 *
 * 运行：bun src/commands/stats-daily.ts
 * 环境变量：
 *   STATS_DATE  统计日期 YYYYMMDD，默认昨天（系统配置时区）
 *   （调度示例：0 0 * * *，每日汇总前一天）
 */
try {
  const raw = process.env.STATS_DATE;
  const result = await statsService.rebuild(raw ? Number(raw) : undefined);

  if (!result.acquired) {
    console.log("已有统计任务在执行，跳过");
  } else {
    console.log(
      `统计完成：${result.stat_date}，商户 ${result.merchant_rows} 行，网关 ${result.gateway_rows} 行`,
    );
  }

  process.exit(0);
} catch (err) {
  console.error("[stats-daily] 执行失败", err);
  process.exit(1);
}
