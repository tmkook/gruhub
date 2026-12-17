import { logger } from "#library/logger";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db } from "#database";
import { LOG_RESULT, LOG_TYPE, order_request_logs, PAY_STATUS, SETTLEMENT_STATUS, NOTIFY_STATUS, merchants, merchant_ledgers, orders } from "#database/schema";
import type { NewOrder, Order } from "#database/schema";
import { payinSettlementAmount, payoutSettlementAmount } from "#library/precision";
import { notifyService } from "../notify";
import type { QueryResult } from "../../adapters/types";
import { CallbackPayloadError, OrderStateError } from "./errors";
import { findOrder, requestMatches } from "./lookup";

function paymentFields(order: Order, paidAt: Date) {
  const calculate = order.direction === "payin" ? payinSettlementAmount : payoutSettlementAmount;
  return {
    paid_at: paidAt,
    failed_at: null,
    fail_reason: null,
    settlement_status: SETTLEMENT_STATUS.PROCESSING,
    settlement_amount: calculate(order.amount, order.fee_amount),
  };
}

// 回调核验期间可能刚好过期，仍可入账。已关单或已冲正的订单不能被覆盖。
export async function applyResult(order: Order, result: QueryResult) {
  if (
    (result.amount !== undefined && result.amount !== order.amount) ||
    (result.gatewayNo && order.gateway_no && result.gatewayNo !== order.gateway_no)
  )
    throw new CallbackPayloadError("查单金额或交易号不匹配");
  if (result.status === "unknown" || result.status === "pending") return;
  if (result.status === "returned" && order.direction !== "payout") return;
  const where = and(
    eq(orders.id, order.id),
    inArray(orders.pay_status, [PAY_STATUS.PROCESSING, PAY_STATUS.EXPIRED]),
    isNull(orders.deleted_at),
    requestMatches(order),
  );
  const paid = result.status === "paid";
  const now = new Date();
  const patch: Partial<NewOrder> = paid
    ? paymentFields(order, result.paidAt ?? now)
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

export function canConfirmPayin(order: Pick<Order, "direction" | "pay_status" | "gateway_request_no">) {
  return order.direction === "payin" && Boolean(order.gateway_request_no) &&
    ["processing", "expired", "failed", "closed"].includes(order.pay_status);
}

interface Correction {
  operatorId: string;
  expectedSettlement: string;
  orderNo: string;
  expectedStatus: string;
  amount: string;
  tradeNo: string;
  reason: string;
}

export async function reverse(orderId: number, input: Correction): Promise<Order> {
  if (!input.reason || input.reason.length > 500 || !input.operatorId)
    throw new OrderStateError(orderId, "请填写核验依据（最多 500 字）");
  const initial = await findOrder(orderId);
  return db.transaction(async (tx) => {
    const [merchant] = await tx
      .select()
      .from(merchants)
      .where(eq(merchants.id, initial.merchant_id))
      .for("update");
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
    if (!merchant || !order || order.deleted_at || order.merchant_id !== merchant.id ||
        order.order_no !== input.orderNo || order.pay_status !== input.expectedStatus ||
        order.settlement_status !== input.expectedSettlement)
      throw new OrderStateError(orderId, "订单状态已变化，请刷新后重新核实");
    if (input.amount !== String(order.amount))
      throw new OrderStateError(orderId, "核实金额与订单金额不一致");

    const now = new Date();
    const settled = order.settlement_status === SETTLEMENT_STATUS.SUCCESS;
    let patch: Partial<NewOrder>;
    if (order.pay_status !== PAY_STATUS.PAID) {
      if (!canConfirmPayin(order) || order.paid_at || settled || order.settlement_at || !order.gateway_id)
        throw new OrderStateError(orderId, "该订单不可补记支付");
      if (!input.tradeNo || input.tradeNo.length > 128 ||
          (order.gateway_no && order.gateway_no !== input.tradeNo))
        throw new OrderStateError(orderId, "请核对原网关交易号");
      // 同网关的不同商户可能同时提交同一核验凭据。
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${order.gateway_id + ":" + input.tradeNo}, 0))`);
      const [duplicate] = await tx.select({ id: orders.id }).from(orders).where(and(
        eq(orders.gateway_id, order.gateway_id), eq(orders.gateway_no, input.tradeNo), ne(orders.id, orderId),
      )).limit(1);
      if (duplicate) throw new OrderStateError(orderId, "交易号已关联其他订单");
      patch = {
        pay_status: PAY_STATUS.PAID,
        gateway_no: input.tradeNo,
        ...paymentFields(order, now),
        notify_status: NOTIFY_STATUS.HOLD,
        notify_count: 0,
      };
    } else {
      patch = {
        pay_status: PAY_STATUS.REVERSED,
        settlement_status: settled ? SETTLEMENT_STATUS.SUCCESS : SETTLEMENT_STATUS.PENDING,
        settlement_amount: settled ? order.settlement_amount : 0,
        failed_at: now,
      };
    }
    if (settled) {
      const [entry] = await tx
        .select()
        .from(merchant_ledgers)
        .where(
          and(eq(merchant_ledgers.order_id, orderId), eq(merchant_ledgers.event_type, "settlement")),
        );
      const expected = order.direction === "payin" ? order.settlement_amount : -order.settlement_amount;
      if (!entry || entry.merchant_id !== merchant.id || entry.event_amount !== expected)
        throw new OrderStateError(orderId, "原结算流水缺失或金额不一致，请核对账单");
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
      .set({ ...patch, updated_at: now })
      .where(eq(orders.id, orderId))
      .returning();
    await tx.insert(order_request_logs).values({
      order_id: orderId,
      order_no: order.order_no,
      log_type: LOG_TYPE.CORRECTION,
      request_url: `/admin/orders/${orderId}/reverse`,
      request_body: JSON.stringify({ ...input, mode: settled ? "reverse_settlement" : order.pay_status === "paid" ? "cancel" : "confirm", tradeNo: updated!.gateway_no, settled,
        previousNotifyStatus: order.notify_status, previousNotifyCount: order.notify_count }),
      response_body: JSON.stringify(patch),
      result: LOG_RESULT.SUCCESS,
    });
    return updated!;
  });
}
