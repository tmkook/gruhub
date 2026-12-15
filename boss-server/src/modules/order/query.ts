import { and, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { db } from "#database";
import { PAY_STATUS, orders, type Order } from "#database/schema";
import { OrderStateError } from "./errors";
import { fireNotify } from "./transition";

export function overdue(now: Date) {
  return and(
    isNull(orders.deleted_at),
    inArray(orders.pay_status, [PAY_STATUS.PENDING, PAY_STATUS.PROCESSING]),
    lte(orders.expires_at, now),
  );
}

export function closedFields(now: Date) {
  return {
    pay_status: PAY_STATUS.CLOSED,
    settlement_amount: 0,
    failed_at: now,
    updated_at: now,
  };
}

export async function expire(orderId: number) {
  const now = new Date();
  const [updated] = await db
    .update(orders)
    .set({ pay_status: PAY_STATUS.EXPIRED, updated_at: now })
    .where(and(eq(orders.id, orderId), overdue(now)))
    .returning();
  if (!updated) throw new OrderStateError(orderId, "订单尚未到期或状态已变化");
  return updated;
}

const closable = [PAY_STATUS.PENDING, PAY_STATUS.EXPIRED, PAY_STATUS.RETURNED];

export function canClose(order: Order) {
  return closable.some(status => status === order.pay_status) ||
    (order.pay_status === PAY_STATUS.PROCESSING && !!order.expires_at && order.expires_at <= new Date());
}

export async function close(orderId: number) {
  const now = new Date();
  const [updated] = await db
    .update(orders)
    .set(closedFields(now))
    .where(and(
      eq(orders.id, orderId),
      isNull(orders.deleted_at),
      or(
        inArray(orders.pay_status, closable),
        and(eq(orders.pay_status, PAY_STATUS.PROCESSING), lte(orders.expires_at, now)),
      ),
    ))
    .returning();
  if (!updated) throw new OrderStateError(orderId, "当前状态不能关闭或尚未超过支付有效期");
  fireNotify(orderId);
  return updated;
}
