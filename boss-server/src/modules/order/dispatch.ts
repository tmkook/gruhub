import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { DIRECTION, PAY_STATUS, gateways, orders } from "#database/schema";
import type { Order } from "#database/schema";
import { generateOrderNo } from "#library/random-ids";
import { calcFee } from "#library/precision";
import { routingService } from "../routing";
import type { RouteMatch } from "../routing";
import { GatewayRejectedError } from "../../adapters/types";
import { GatewayCallFailedError } from "./errors";
import { findOrder, requestMatches } from "./lookup";

const MAX_FAIL_REASON_LENGTH = 500;

export function formatGatewayError(error: unknown, maxLength = MAX_FAIL_REASON_LENGTH): string {
  const parts: string[] = [];
  let current: unknown = error;
  const seen = new Set<unknown>();
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    const msg =
      current instanceof Error
        ? current.message.trim()
        : typeof current === "string"
          ? current.trim()
          : String(current).trim();
    if (msg && !parts.includes(msg)) parts.push(msg);
    current = current instanceof Error ? current.cause : undefined;
  }
  const text = parts.join(": ").replace(/\s+/g, " ").trim() || "网关调用失败";
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export function formatRouteFailures(
  failures: Array<{ gateway: string; reason: string }>,
  maxLength = MAX_FAIL_REASON_LENGTH,
): string {
  if (failures.length === 0) return "网关调用失败";
  const text =
    failures.length === 1
      ? failures[0]!.reason
      : failures.map((item) => `[${item.gateway}] ${item.reason}`).join("；");
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

export async function dispatchOrder(order: Order, routes: RouteMatch[]): Promise<Order> {
  let lastError: unknown;
  const routeFailures: Array<{ gateway: string; reason: string }> = [];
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
      // 路由候选可能在前一网关等待期间被编辑。绑定订单后再读取凭证，
      // 后续修改由网关更新事务中的在途订单检查拦截。
      const [current] = await db.select().from(gateways)
        .where(and(eq(gateways.id, route.gateway.id), isNull(gateways.deleted_at)));
      if (!current?.enabled || current.adapter_uri !== route.gateway.adapter_uri ||
          current.pay_type !== route.gateway.pay_type || current.direction !== order.direction ||
          current.currency !== order.currency)
        throw new GatewayRejectedError("网关配置已变化，未提交订单");
      const response =
        order.direction === DIRECTION.PAYIN
          ? await routingService.requestPayin(current, params)
          : await routingService.requestPayout(current, params);
      const [updated] = await db
        .update(orders)
        .set({
          gateway_no: response.gatewayNo,
          pay_url: "payUrl" in response ? String(response.payUrl) : undefined,
          fail_reason: null,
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
      const reason = formatGatewayError(error);
      if (!(error instanceof GatewayRejectedError)) {
        await db
          .update(orders)
          .set({
            fail_reason: reason,
            updated_at: new Date(),
          })
          .where(
            and(
              eq(orders.id, order.id),
              isNull(orders.deleted_at),
              eq(orders.pay_status, PAY_STATUS.PROCESSING),
              requestMatches(attempt),
            ),
          );
        if (order.direction === DIRECTION.PAYIN) throw new GatewayCallFailedError(order.order_no, error);
        return findOrder(order.id);
      }
      lastError = error;
      routeFailures.push({ gateway: route.gateway.name, reason });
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
      fail_reason: formatRouteFailures(routeFailures),
      updated_at: new Date(),
    })
    .where(
      and(eq(orders.id, order.id), eq(orders.pay_status, PAY_STATUS.PENDING), requestMatches(order)),
    );
  throw new GatewayCallFailedError(order.order_no, lastError);
}
