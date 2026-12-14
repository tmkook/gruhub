import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { orders } from "#database/schema";
import type { Order } from "#database/schema";
import type { OrderQuery } from "./schema";
import { OrderStateError } from "./errors";

export async function findForMerchant(
  merchantId: number,
  query: Pick<OrderQuery, "merchant_no" | "order_no">,
): Promise<Order | undefined> {
  const conditions = [eq(orders.merchant_id, merchantId), isNull(orders.deleted_at)];
  if (query.merchant_no) {
    conditions.push(eq(orders.merchant_no, query.merchant_no));
  }
  if (query.order_no) conditions.push(eq(orders.order_no, query.order_no));

  const [row] = await db
    .select()
    .from(orders)
    .where(and(...conditions))
    .limit(1);
  return row;
}
export async function getByMerchantNo(
  merchantId: number,
  merchantNo: string,
): Promise<Order | undefined> {
  return findForMerchant(merchantId, { merchant_no: merchantNo });
}
export async function findOrder(id: number) {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, id), isNull(orders.deleted_at)));
  if (!order) throw new OrderStateError(id, "订单不存在");
  return order;
}

export function requestMatches(order: Order) {
  return order.gateway_request_no
    ? eq(orders.gateway_request_no, order.gateway_request_no)
    : isNull(orders.gateway_request_no);
}
