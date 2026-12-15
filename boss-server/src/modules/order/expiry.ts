import { and, asc, inArray, isNull, lte } from "drizzle-orm";
import { db } from "#database";
import { orders, PAY_STATUS } from "#database/schema";
import { settingsService } from "../system/settings";
import { closedFields, overdue } from "./query";
import { fireNotify } from "./transition";

export const expiryService = {
  async expireOverdue(batchSize = 1000) {
    const now = new Date();
    const closeMinutes = Math.max(1, await settingsService.getNumber("order_close_minutes", 1440));
    const closeCutoff = new Date(now.getTime() - closeMinutes * 60_000);

    // 选择与更新在同一条 SQL 中完成，跳过回调、冲正或其他任务正在处理的订单。
    const expireIds = db.select({ id: orders.id }).from(orders)
      .where(overdue(now))
      .orderBy(asc(orders.expires_at), asc(orders.id))
      .limit(batchSize)
      .for("update", { skipLocked: true });
    const expired = await db.update(orders)
      .set({ pay_status: PAY_STATUS.EXPIRED, updated_at: now })
      .where(inArray(orders.id, expireIds))
      .returning({ id: orders.id });

    const closeIds = db.select({ id: orders.id }).from(orders)
      .where(and(
        isNull(orders.deleted_at),
        lte(orders.created_at, closeCutoff),
        inArray(orders.pay_status, [PAY_STATUS.EXPIRED, PAY_STATUS.RETURNED]),
      ))
      .orderBy(asc(orders.created_at), asc(orders.id))
      .limit(batchSize)
      .for("update", { skipLocked: true });
    const closed = await db.update(orders)
      .set(closedFields(now))
      .where(inArray(orders.id, closeIds))
      .returning({ id: orders.id });

    for (const { id } of closed) fireNotify(id);
    return { acquired: true, expired: expired.length, closed: closed.length, failed: 0 };
  },
};
