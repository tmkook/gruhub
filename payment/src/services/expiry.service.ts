import { sql } from "drizzle-orm";
import { db } from "#database";
import { notifyService } from "./notify.service";

const LOCK_NAME = "gateway:expire-orders";

export interface ExpireOrdersResult {
  acquired: boolean;
  expired: number;
}

/**
 * 订单过期：将超过 expires_at 且仍未终态的代收订单置为 expired，
 * 并触发商户通知（失败由 notify-retry 命令兜底）。
 */
export const expiryService = {
  async expireOverdue(batchSize = 1000): Promise<ExpireOrdersResult> {
    const acquired = await tryAcquireLock();
    if (!acquired) return { acquired: false, expired: 0 };

    try {
      const now = new Date();
      const rows = await db.execute<{ id: number }>(sql`
        update orders
        set pay_status = 'expired',
            failed_at = ${now.toISOString()}::timestamptz,
            updated_at = ${now.toISOString()}::timestamptz
        where id in (
          select id from orders
          where deleted_at is null
            and expires_at is not null
            and expires_at < ${now.toISOString()}::timestamptz
            and pay_status in ('pending', 'processing')
          order by id
          limit ${batchSize}
          for update skip locked
        )
        returning id
      `);

      const ids = rows.map((row) => Number(row.id));
      await Promise.allSettled(ids.map((id) => notifyService.notify(id)));

      return { acquired: true, expired: ids.length };
    } finally {
      await releaseLock();
    }
  },
};

async function tryAcquireLock(): Promise<boolean> {
  const rows = await db.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_lock(hashtext(${LOCK_NAME})) as locked`,
  );
  return Boolean(rows[0]?.locked);
}

async function releaseLock(): Promise<void> {
  await db.execute(sql`select pg_advisory_unlock(hashtext(${LOCK_NAME}))`);
}
