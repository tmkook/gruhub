import { expiryService } from "../services/expiry.service";

/**
 * 订单过期命令（极薄外壳）
 *
 * 运行：bun src/commands/expire-orders.ts
 * 环境变量：
 *   EXPIRE_BATCH_SIZE  单次最多处理订单数，默认 1000
 * 建议调度：每分钟执行一次
 */
try {
  const result = await expiryService.expireOverdue(
    Number(process.env.EXPIRE_BATCH_SIZE ?? 1000),
  );

  if (!result.acquired) {
    console.log("已有过期任务在执行，跳过");
  } else {
    console.log(`过期处理完成：超时 ${result.expired} 笔，关闭 ${result.closed} 笔`);
  }

  process.exit(0);
} catch (err) {
  console.error("[expire-orders] 执行失败", err);
  process.exit(1);
}
