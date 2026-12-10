import { and, asc, eq, inArray, isNull, lt } from "drizzle-orm";
import { db } from "#database";
import { orders } from "#database/schema";
import { OrderStateError, ordersService } from "../modules/orders/orders.service";

export const expiryService = {
  async expireOverdue(batchSize = 1000) {
    const now = new Date();
    const candidates = await db.select({ id: orders.id }).from(orders).where(and(
      isNull(orders.deleted_at), lt(orders.expires_at, now),
      inArray(orders.pay_status, ["pending", "processing", "returned"]),
    )).orderBy(asc(orders.updated_at), asc(orders.id)).limit(batchSize);
    let expired = 0;
    for (const { id } of candidates) {
      try {
        if ((await ordersService.close(id)).pay_status === "closed") expired += 1;
      } catch (error) {
        if (!(error instanceof OrderStateError)) console.error("[expiry] 查单失败", id, error);
        await db.update(orders).set({ updated_at: now }).where(and(
          inArray(orders.pay_status, ["pending", "processing", "returned"]),
          eq(orders.id, id),
        ));
      }
    }
    return { acquired: true, expired };
  },
};
