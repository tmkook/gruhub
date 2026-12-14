import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { DIRECTION, PAY_STATUS, gateways, orders } from "#database/schema";
import type { Order } from "#database/schema";
import { routingService } from "../routing";
import { OrderStateError } from "./errors";
import { findOrder, requestMatches } from "./lookup";
import { applyResult, fireNotify } from "./transition";

async function checkGateway(order: Order, remote = false) {
  if (!order.gateway_id || !order.gateway_request_no)
    throw new OrderStateError(order.id, "缺少网关请求");
  const [gateway] = await db.select().from(gateways).where(eq(gateways.id, order.gateway_id));
  if (!gateway) throw new OrderStateError(order.id, "网关不存在");
  const result = await routingService.queryGateway(gateway, order.gateway_request_no, remote);
  if (result.reservationExpired && order.gateway_no)
    throw new OrderStateError(order.id, "上游交易记录缺失");
  if (
    (result.amount !== undefined && result.amount !== order.amount) ||
    (order.gateway_no && result.gatewayNo && order.gateway_no !== result.gatewayNo)
  )
    throw new OrderStateError(order.id, "上游订单不匹配");
  return result;
}
export async function queryOrder(orderId: number, remote = false) {
  const order = await findOrder(orderId);
  if (order.pay_status === "closed") throw new OrderStateError(order.id, "订单已关闭");
  const result = await checkGateway(order, remote);
  const updated = await applyResult(order, result);
  return { order: updated ?? (await findOrder(order.id)), upstream_status: result.status };
}
export async function expire(orderId: number): Promise<Order> {
  const order = await findOrder(orderId);
  if (order.pay_status === PAY_STATUS.PROCESSING) {
    const result = await checkGateway(order);
    if (
      result.status === PAY_STATUS.PAID ||
      result.status === PAY_STATUS.FAILED ||
      (result.status === PAY_STATUS.RETURNED && order.direction === DIRECTION.PAYOUT)
    ) {
      return (await applyResult(order, result)) ?? (await findOrder(orderId));
    }
    const isOverdue = order.expires_at !== null && order.expires_at <= new Date();
    if (!isOverdue || result.status !== PAY_STATUS.PENDING) {
      throw new OrderStateError(orderId, "尚未确认订单超时未付");
    }
  } else if (order.pay_status !== PAY_STATUS.PENDING) {
    throw new OrderStateError(orderId, "当前状态不能标记超时");
  }
  const now = new Date();
  const [updated] = await db
    .update(orders)
    .set({
      pay_status: PAY_STATUS.EXPIRED,
      updated_at: now,
    })
    .where(
      and(
        isNull(orders.deleted_at),
        eq(orders.id, orderId),
        eq(orders.pay_status, order.pay_status),
        requestMatches(order),
      ),
    )
    .returning();

  if (!updated) throw new OrderStateError(orderId, "订单状态已变化");
  return updated;
}
export async function close(orderId: number): Promise<Order> {
  const order = await findOrder(orderId);
  if (order.pay_status === PAY_STATUS.PROCESSING || order.pay_status === PAY_STATUS.EXPIRED) {
    const result = await checkGateway(order);
    if (result.status === PAY_STATUS.PAID) {
      return (await applyResult(order, result)) ?? (await findOrder(orderId));
    }
    const isOverdue = order.expires_at !== null && order.expires_at <= new Date();
    const canCloseUpstream =
      result.status === PAY_STATUS.FAILED ||
      result.status === PAY_STATUS.RETURNED ||
      (isOverdue && result.status === PAY_STATUS.PENDING);
    if (!canCloseUpstream) {
      throw new OrderStateError(orderId, "尚未确认上游不会付款");
    }
  } else if (order.pay_status !== PAY_STATUS.RETURNED && order.pay_status !== PAY_STATUS.PENDING) {
    throw new OrderStateError(orderId, "当前状态不能关闭");
  }
  const now = new Date();
  const [updated] = await db
    .update(orders)
    .set({
      pay_status: PAY_STATUS.CLOSED,
      settlement_amount: 0,
      failed_at: now,
      updated_at: now,
    })
    .where(
      and(
        isNull(orders.deleted_at),
        eq(orders.id, orderId),
        eq(orders.pay_status, order.pay_status),
        requestMatches(order),
      ),
    )
    .returning();

  if (!updated) throw new OrderStateError(orderId, "订单状态已变化");
  fireNotify(orderId);
  return updated;
}
