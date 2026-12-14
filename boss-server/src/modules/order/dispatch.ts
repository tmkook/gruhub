import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { DIRECTION, PAY_STATUS, orders } from "#database/schema";
import type { Order } from "#database/schema";
import { generateOrderNo } from "#library/random-ids";
import { calcFee } from "#library/precision";
import { routingService } from "../routing";
import type { RouteMatch } from "../routing";
import { GatewayRejectedError } from "../../adapters/types";
import { GatewayCallFailedError } from "./errors";
import { findOrder, requestMatches } from "./lookup";

export async function dispatchOrder(order: Order, routes: RouteMatch[]): Promise<Order> {
  let lastError: unknown;
  for (const route of routes) {
    const requestNo = generateOrderNo();
    const costAmount = calcFee(order.amount, route.gateway.fee_rate, route.gateway.fee_fixed);
    const [attempt] = await db
      .update(orders)
      .set({
        product_id: route.product.id,
        channel_id: route.channel.id,
        gateway_id: route.gateway.id,
        gateway_request_no: requestNo,
        pay_type: route.gateway.pay_type,
        pay_status: PAY_STATUS.PROCESSING,
        cost_rate: route.gateway.fee_rate,
        cost_fixed: route.gateway.fee_fixed,
        cost_amount: costAmount,
        profit_amount: order.fee_amount - costAmount,
        updated_at: new Date(),
      })
      .where(
        and(
          eq(orders.id, order.id),
          eq(orders.pay_status, PAY_STATUS.PENDING),
          isNull(orders.deleted_at),
          requestMatches(order),
        ),
      )
      .returning();
    if (!attempt) return findOrder(order.id);
    const params = {
      orderNo: requestNo,
      merchantNo: order.merchant_no,
      amount: order.amount,
      currency: order.currency,
      payload: order.payload ?? {},
    };
    try {
      const response =
        order.direction === DIRECTION.PAYIN
          ? await routingService.requestPayin(route.gateway, params)
          : await routingService.requestPayout(route.gateway, params);
      const [updated] = await db
        .update(orders)
        .set({
          gateway_no: response.gatewayNo,
          pay_url: "payUrl" in response ? String(response.payUrl) : undefined,
          updated_at: new Date(),
        })
        .where(
          and(
            eq(orders.id, order.id),
            isNull(orders.deleted_at),
            eq(orders.pay_status, PAY_STATUS.PROCESSING),
            requestMatches(attempt),
          ),
        )
        .returning();
      return updated ?? findOrder(order.id);
    } catch (error) {
      if (!(error instanceof GatewayRejectedError)) {
        if (order.direction === DIRECTION.PAYIN) throw new GatewayCallFailedError(order.order_no, error);
        return findOrder(order.id);
      }
      lastError = error;
      const [pending] = await db
        .update(orders)
        .set({ pay_status: PAY_STATUS.PENDING, updated_at: new Date() })
        .where(
          and(
            eq(orders.id, order.id),
            eq(orders.pay_status, PAY_STATUS.PROCESSING),
            requestMatches(attempt),
          ),
        )
        .returning();
      if (!pending) return findOrder(order.id);
      order = pending;
      continue;
    }
  }
  await db
    .update(orders)
    .set({
      pay_status: PAY_STATUS.FAILED,
      settlement_amount: 0,
      failed_at: new Date(),
      updated_at: new Date(),
    })
    .where(
      and(eq(orders.id, order.id), eq(orders.pay_status, PAY_STATUS.PENDING), requestMatches(order)),
    );
  throw new GatewayCallFailedError(order.order_no, lastError);
}
