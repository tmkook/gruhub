import { and, asc, eq, gt, isNotNull, isNull, lt } from "drizzle-orm";
import { db } from "#database";
import { orders } from "#database/schema";
import { logger } from "#library/logger";
import { queryOrder } from "./query";

// 仅访问核销服务的本地查单接口。按最近检查时间轮转，避免长时间未付订单占满首批。
export async function reconcile(limit = 100) {
  const now = new Date();
  const rows = await db
    .select({ id: orders.id, request: orders.gateway_request_no })
    .from(orders)
    .where(
      and(
        eq(orders.pay_status, "processing"),
        isNotNull(orders.gateway_request_no),
        isNull(orders.deleted_at),
        gt(orders.expires_at, now),
        lt(orders.updated_at, new Date(+now - 30000)),
      ),
    )
    .orderBy(asc(orders.updated_at), asc(orders.id))
    .limit(limit);
  let failed = 0,
    paid = 0;
  for (const { id, request } of rows) {
    try {
      const result = await queryOrder(id);
      if (result.order.pay_status === "paid") paid++;
    } catch {
      failed++;
      logger.warn({ order_id: id }, "订单补查失败");
    }
    await db
      .update(orders)
      .set({ updated_at: new Date() })
      .where(
        and(
          eq(orders.id, id),
          eq(orders.pay_status, "processing"),
          eq(orders.gateway_request_no, request!),
          lt(orders.updated_at, now),
        ),
      );
  }
  return { processed: rows.length, paid, failed };
}
