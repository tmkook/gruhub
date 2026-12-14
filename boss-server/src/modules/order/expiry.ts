import { logger } from "#library/logger";
import { and, asc, eq, inArray, isNull, lt } from "drizzle-orm";
import { db } from "#database";
import { orders, PAY_STATUS } from "#database/schema";
import { OrderStateError, ordersService } from "./index";
import { settingsService } from "../system/settings";

export const expiryService = {
  async expireOverdue(batchSize = 1000) {
    const now = new Date();
    let expired = 0;
    let closed = 0,
      failed = 0;

    // 1. 超过支付有效期（expires_at）：pending / processing → expired（停止高频自动查单）
    const expireCandidates = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          isNull(orders.deleted_at),
          lt(orders.expires_at, now),
          inArray(orders.pay_status, [PAY_STATUS.PENDING, PAY_STATUS.PROCESSING]),
        ),
      )
      .orderBy(asc(orders.updated_at), asc(orders.id))
      .limit(batchSize);

    for (const { id } of expireCandidates) {
      try {
        if ((await ordersService.expire(id)).pay_status === PAY_STATUS.EXPIRED) {
          expired += 1;
        }
      } catch (error) {
        if (!(error instanceof OrderStateError)) failed++;
        if (!(error instanceof OrderStateError))
          logger.error(
            { resource_id: id, error: error instanceof Error ? error.name : "unknown" },
            "[expiry] 超时核实失败",
          );
        await db
          .update(orders)
          .set({ updated_at: now })
          .where(
            and(
              inArray(orders.pay_status, [PAY_STATUS.PENDING, PAY_STATUS.PROCESSING]),
              eq(orders.id, id),
            ),
          );
      }
    }

    // 2. 超过彻底关闭时间（created_at + order_close_minutes）：兜底查单后 → closed
    const closeMinutes = Math.max(1, await settingsService.getNumber("order_close_minutes", 1440));
    const closeCutoff = new Date(now.getTime() - closeMinutes * 60_000);
    const closeCandidates = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          isNull(orders.deleted_at),
          lt(orders.created_at, closeCutoff),
          inArray(orders.pay_status, [
            PAY_STATUS.EXPIRED,
            PAY_STATUS.RETURNED,
            PAY_STATUS.PENDING,
            PAY_STATUS.PROCESSING,
          ]),
        ),
      )
      .orderBy(asc(orders.updated_at), asc(orders.id))
      .limit(batchSize);

    for (const { id } of closeCandidates) {
      try {
        if ((await ordersService.close(id)).pay_status === PAY_STATUS.CLOSED) {
          closed += 1;
        }
      } catch (error) {
        if (!(error instanceof OrderStateError)) failed++;
        if (!(error instanceof OrderStateError))
          logger.error(
            { resource_id: id, error: error instanceof Error ? error.name : "unknown" },
            "[expiry] 关单核实失败",
          );
        await db
          .update(orders)
          .set({ updated_at: now })
          .where(
            and(
              inArray(orders.pay_status, [
                PAY_STATUS.EXPIRED,
                PAY_STATUS.RETURNED,
                PAY_STATUS.PENDING,
                PAY_STATUS.PROCESSING,
              ]),
              eq(orders.id, id),
            ),
          );
      }
    }

    return { acquired: true, expired, closed, failed };
  },
};
