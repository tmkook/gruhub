import { retryUpstreamNotifications } from "../services/upstream-notify.service";
import { notifyService } from "../services/notify.service";

/**
 * 商户通知重试命令（极薄外壳）
 *
 * 运行：bun src/commands/notify-retry.ts
 * 环境变量：
 *   NOTIFY_BATCH_SIZE  单次最多处理订单数，默认 100
 */
try {
  const result = await notifyService.retryPending(
    Number(process.env.NOTIFY_BATCH_SIZE ?? 100),
  );

  await retryUpstreamNotifications(Number(process.env.NOTIFY_BATCH_SIZE ?? 100));

  if (!result.acquired) {
    console.log("已有通知重试任务在执行，跳过");
  } else {
    console.log(
      `通知重试完成：处理 ${result.processed} 笔，成功 ${result.succeeded}，失败 ${result.failed}`,
    );
  }

  process.exit(0);
} catch (err) {
  console.error("[notify-retry] 执行失败", err);
  process.exit(1);
}
