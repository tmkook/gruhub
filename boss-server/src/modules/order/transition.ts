import { logger } from "#library/logger";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { PAY_STATUS, SETTLEMENT_STATUS, merchants, merchant_ledgers, orders } from "#database/schema";
import type { NewOrder, Order } from "#database/schema";
import { payinSettlementAmount, payoutSettlementAmount } from "#library/precision";
import { notifyService } from "../notify";
import type { QueryResult } from "../../adapters/types";
import { CallbackPayloadError, OrderStateError } from "./errors";
import { findOrder, requestMatches } from "./lookup";

// 回调、查单、到期核实共享一次条件写入。只由写入成功的请求通知商户。
export async function applyResult(order: Order, result: QueryResult) {
  if (
    (result.amount !== undefined && result.amount !== order.amount) ||
    (result.gatewayNo && order.gateway_no && result.gatewayNo !== order.gateway_no)
  )
    throw new CallbackPayloadError("查单金额或交易号不匹配");
  if (
    !["processing", "expired", "pending"].includes(order.pay_status) &&
    !(order.pay_status === "failed" && result.status === "paid")
  )
    return;
  if (result.status === "unknown") return;
  if (result.status === "returned" && order.direction !== "payout") return;
  const where = and(
    eq(orders.id, order.id),
    eq(orders.pay_status, order.pay_status),
    isNull(orders.deleted_at),
    requestMatches(order),
  );
  if (result.status === "pending") {
    if (order.gateway_no || !result.gatewayNo || !result.payUrl) return;
    const [restored] = await db
      .update(orders)
      .set({ gateway_no: result.gatewayNo, pay_url: result.payUrl, updated_at: new Date() })
      .where(and(where, isNull(orders.gateway_no)))
      .returning();
    return restored;
  }
  const paid = result.status === "paid";
  const now = new Date();
  const patch: Partial<NewOrder> = paid
    ? {
        paid_at: result.paidAt ?? now,
        failed_at: null,
        settlement_status: SETTLEMENT_STATUS.PROCESSING,
        settlement_amount: (order.direction === "payin"
          ? payinSettlementAmount
          : payoutSettlementAmount)(order.amount, order.fee_amount),
      }
    : { failed_at: now, settlement_amount: 0 };
  const [updated] = await db
    .update(orders)
    .set({
      ...patch,
      pay_status: result.status,
      updated_at: now,
      gateway_no: result.gatewayNo ?? order.gateway_no,
      pay_url: result.payUrl ?? order.pay_url,
    })
    .where(where)
    .returning();
  if (updated && paid) fireNotify(order.id);
  return updated;
}

const notifications = new Set<Promise<unknown>>();
export function drainNotifications() {
  return Promise.allSettled(notifications);
}
export function fireNotify(orderId: number): void {
  const task = notifyService
    .notify(orderId)
    .catch((err) =>
      logger.error({ error: err instanceof Error ? err.name : "unknown" }, "[notify] 触发失败"),
    );
  notifications.add(task);
  void task.finally(() => notifications.delete(task));
}
export async function reverse(orderId: number): Promise<Order> {
  const initial = await findOrder(orderId);
  return db.transaction(async (tx) => {
    const [merchant] = await tx
      .select()
      .from(merchants)
      .where(eq(merchants.id, initial.merchant_id))
      .for("update");
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!merchant || !order || order.deleted_at || order.pay_status !== PAY_STATUS.PAID) {
      throw new OrderStateError(orderId, "仅支付成功的订单可撤销");
    }
    const settled = order.settlement_status === SETTLEMENT_STATUS.SUCCESS;
    const now = new Date();
    if (settled) {
      const [entry] = await tx
        .select()
        .from(merchant_ledgers)
        .where(
          and(eq(merchant_ledgers.order_id, orderId), eq(merchant_ledgers.event_type, "settlement")),
        );
      if (!entry) throw new OrderStateError(orderId, "缺少原结算流水");
      const balance = merchant.balance - entry.event_amount;
      await tx.insert(merchant_ledgers).values({
        merchant_id: merchant.id,
        order_id: orderId,
        event_type: "reversal",
        event_amount: -entry.event_amount,
        balance_before: merchant.balance,
        balance_after: balance,
        remark: order.order_no,
      });
      await tx.update(merchants).set({ balance, updated_at: now }).where(eq(merchants.id, merchant.id));
    }
    const [updated] = await tx
      .update(orders)
      .set({
        pay_status: PAY_STATUS.REVERSED,
        settlement_status: settled ? SETTLEMENT_STATUS.SUCCESS : SETTLEMENT_STATUS.PENDING,
        settlement_amount: settled ? order.settlement_amount : 0,
        failed_at: now,
        updated_at: now,
      })
      .where(eq(orders.id, orderId))
      .returning();
    return updated!;
  });
}
