import { acquireJobLock } from "#library/job-lock";
import { formatStatDate } from "#library/timezone";
import { and, eq, sql } from "drizzle-orm";
import { db } from "#database";
import { settings } from "#database/schema";

/** 归档任务互斥锁名 */
const LOCK_NAME = "gateway:cleanup";

const DEFAULT_RETENTION_DAYS = 90;

export interface CleanupResult {
  acquired: boolean;
  soft_deleted_orders: number;
  retention_days: number;
  orders: number;
  logs: number;
  stats: number;
  ledgers: number;
}

/**
 * 数据归档：订单 / 回调通知日志 / 日统计 / 钱包流水 超过保留期后硬删除。
 * - 订单创建满 7 天软删除，超过归档期后仅清除失败、关闭、冲正或已结算订单
 * - 每类按 batchSize 分页删除，避免长事务
 */
export const cleanupService = {
  async run(batchSize = 5000): Promise<CleanupResult> {
    const size =
      Number.isInteger(batchSize) && batchSize > 0 ? batchSize : 5000;
    const release = await acquireJobLock(LOCK_NAME);
    if (!release) {
      return {
        acquired: false,
        soft_deleted_orders: 0,
        retention_days: 0,
        orders: 0,
        logs: 0,
        stats: 0,
        ledgers: 0,
      };
    }

    try {
      const retentionDays = await getRetentionDays();
      const now = Date.now();
      const softCutoff = new Date(now - 7 * 86_400_000);
      const cutoff = new Date(now - retentionDays * 86_400_000);
      const statCutoff = formatStatDate(cutoff);

      const softDeletedOrders = await runInBatches(
        sql`
          update orders set deleted_at = now()
          where deleted_at is null and id in (
            select id from orders
            where deleted_at is null and created_at <= ${softCutoff.toISOString()}::timestamptz
            order by id
            limit ${size}
          )
          returning id
        `,
        size,
      );

      // 先删日志（引用订单），再删订单
      const logs = await runInBatches(
        sql`
        delete from order_request_logs
        where id in (
          select id from order_request_logs
          where deleted_at < ${cutoff.toISOString()}::timestamptz
          limit ${size}
        )
        returning id
      `,
        size,
      );

      const orders = await runInBatches(
        sql`
        delete from orders
        where id in (
          select id from orders
          where deleted_at < ${cutoff.toISOString()}::timestamptz
            and (
              pay_status in ('failed', 'closed', 'reversed')
              or settlement_status = 'success'
            )
          limit ${size}
        )
        returning id
      `,
        size,
      );

      const stats =
        (await runInBatches(
          sql`
        delete from merchant_daily_stats
        where id in (
          select id from merchant_daily_stats
          where stat_date < ${statCutoff}
          limit ${size}
        )
        returning id
      `,
          size,
        )) +
        (await runInBatches(
          sql`
        delete from gateway_daily_stats
        where id in (
          select id from gateway_daily_stats
          where stat_date < ${statCutoff}
          limit ${size}
        )
        returning id
      `,
          size,
        ));

      const ledgers = await runInBatches(
        sql`
        delete from merchant_ledgers
        where id in (
          select id from merchant_ledgers
          where deleted_at < ${cutoff.toISOString()}::timestamptz
          limit ${size}
        )
        returning id
      `,
        size,
      );

      return {
        acquired: true,
        soft_deleted_orders: softDeletedOrders,
        retention_days: retentionDays,
        orders,
        logs,
        stats,
        ledgers,
      };
    } finally {
      await release();
    }
  },
};

async function runInBatches(
  statement: ReturnType<typeof sql>,
  batchSize: number,
): Promise<number> {
  let total = 0;
  while (true) {
    const rows = await db.execute<{ id: number }>(statement);
    total += rows.length;
    if (rows.length < batchSize) return total;
  }
}

export async function getRetentionDays(): Promise<number> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.key, "data_retention_days"), eq(settings.enabled, true)))
    .limit(1);
  const parsed = Number(row?.value ?? DEFAULT_RETENTION_DAYS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_RETENTION_DAYS;
}
