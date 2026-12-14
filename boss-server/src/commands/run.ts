import { drainNotifications } from "../modules/order/transition";
import { client } from "#database";
import { logger } from "#library/logger";
import { acquireJobLock } from "#library/job-lock";
import { reconcile } from "../modules/order/reconcile";
import { expiryService } from "../modules/order/expiry";
import { settlementService } from "../modules/settlement";
import { notifyService } from "../modules/notify";
import { statsService } from "../modules/statistics";
import { cleanupService } from "../modules/system/cleanup";

const jobs = {
  "order-reconcile": () => reconcile(),
  "order-expire": () => expiryService.expireOverdue(),
  "notify-retry": () => notifyService.retryPending(100),
  settlement: async () => {
    const { wallets, ...counts } = await settlementService.execute({
      dryRun: process.env.SETTLEMENT_DRY_RUN === "true",
    });
    return { ...counts, merchants: wallets.length };
  },
  "stats-daily": () =>
    statsService.rebuild(process.env.STAT_DATE ? Number(process.env.STAT_DATE) : undefined),
  cleanup: () => cleanupService.run(),
};

export async function run(job: keyof typeof jobs) {
  const start = Date.now();
  const log = logger.child({ job });
  let release;
  try {
    if (job === "order-expire" || job === "order-reconcile") {
      release = await acquireJobLock("boss:" + job);
      if (!release) {
        log.info("已有任务在执行");
        return;
      }
    }
    const result = await jobs[job]();
    const failed =
      ("failed" in result && result.failed > 0) ||
      ("failed_orders" in result && result.failed_orders > 0);
    log[failed ? "error" : "info"]({ ...result, duration_ms: Date.now() - start }, "任务结束");
    if (failed) process.exitCode = 1;
  } catch (error) {
    log.error(
      { error: error instanceof Error ? error.name : "unknown", duration_ms: Date.now() - start },
      "任务执行失败",
    );
    process.exitCode = 1;
  } finally {
    await release?.();
    await drainNotifications();
    await client.end();
  }
}
