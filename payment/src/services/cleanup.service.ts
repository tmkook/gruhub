import { and, eq, sql } from "drizzle-orm";
import { db } from "#database";
import { settings } from "#database/schema";

/** 归档任务互斥锁名 */
const LOCK_NAME = "gateway:cleanup";

const DEFAULT_RETENTION_DAYS = 90;

export interface CleanupResult {
  acquired: boolean;
  retention_days: number;
  expiredCodes: number;
  orders: number;
  logs: number;
  stats: number;
  ledgers: number;
}

/**
 * 数据归档：订单 / 回调通知日志 / 日统计 / 钱包流水 超过保留期后硬删除。
 * - 订单只删终态且不再需要结算的（失败/退回/过期，或已结算成功）
 * - 每类按 batchSize 分页删除，避免长事务
 */
export const cleanupService = {
  async run(batchSize = 5000): Promise<CleanupResult> {
    const size =
      Number.isInteger(batchSize) && batchSize > 0 ? batchSize : 5000;
    const acquired = await tryAcquireLock();
    if (!acquired) {
      return {
        acquired: false,
        retention_days: 0,
        expiredCodes: 0,
        orders: 0,
        logs: 0,
        stats: 0,
        ledgers: 0,
      };
    }

    try {
      const retentionDays = await getRetentionDays();
      const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
      const statCutoff = Number(
        `${cutoff.getUTCFullYear()}${String(cutoff.getUTCMonth() + 1).padStart(2, "0")}${String(
          cutoff.getUTCDate(),
        ).padStart(2, "0")}`,
      );

      // 先删日志（引用订单），再删订单
      const logs = await deleteInBatches(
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

      const expiredCodes = await deleteInBatches(
        sql`delete from agent_pay_codes where pay_status = 2 and id in (
          select id from agent_pay_codes where pay_status = 2
            and greatest(pay_expires, updated_at) < now() - interval '30 days'
          limit ${size}
        ) returning id`,
        size,
      );

      const orders = await deleteInBatches(
        sql`
        delete from orders
        where id in (
          select id from orders
          where not exists (select 1 from agent_pay_codes p where p.order_id = orders.id)
            and deleted_at < ${cutoff.toISOString()}::timestamptz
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
        (await deleteInBatches(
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
        (await deleteInBatches(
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

      const ledgers = await deleteInBatches(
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
        retention_days: retentionDays,
        expiredCodes,
        orders,
        logs,
        stats,
        ledgers,
      };
    } finally {
      await releaseLock();
    }
  },
};

async function deleteInBatches(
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

async function getRetentionDays(): Promise<number> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.key, "data_retention_days"), eq(settings.enabled, true)))
    .limit(1);
  const parsed = Number(row?.value ?? DEFAULT_RETENTION_DAYS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_RETENTION_DAYS;
}

async function tryAcquireLock(): Promise<boolean> {
  const rows = await db.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_lock(hashtext(${LOCK_NAME})) as locked`,
  );
  return Boolean(rows[0]?.locked);
}

async function releaseLock(): Promise<void> {
  await db.execute(sql`select pg_advisory_unlock(hashtext(${LOCK_NAME}))`);
}
