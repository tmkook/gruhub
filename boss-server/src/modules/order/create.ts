import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { DIRECTION, PAY_STATUS, SETTLEMENT_STATUS, merchants, orders, products } from "#database/schema";
import type { Order } from "#database/schema";
import { generateOrderNo } from "#library/random-ids";
import { calcFee, payinSettlementAmount, payoutSettlementAmount } from "#library/precision";
import { NoRouteAvailableError, routingService } from "../routing";
import { settingsService } from "../system/settings";
import { unsettledAmounts } from "../wallet";
import type { CreatePayinInput, CreatePayoutInput } from "./schema";
import { InsufficientPayoutBalanceError, OrderDuplicateError, OrderStateError } from "./errors";
import { findOrder, getByMerchantNo } from "./lookup";
import { dispatchOrder } from "./dispatch";

async function create(
  merchantId: number,
  appId: string,
  input: CreatePayinInput | CreatePayoutInput,
  direction: "payin" | "payout",
) {
  const existing = await getByMerchantNo(merchantId, input.merchant_no);
  if (existing) throw new OrderDuplicateError(input.merchant_no);
  const routes = await routingService.matchRoutes({
    merchant_id: merchantId,
    product_code: input.product_code,
    direction,
    amount: input.amount,
    currency: input.currency,
    pay_type: input.pay_type,
  });
  if (!routes.length) throw new NoRouteAvailableError(input.product_code, input.currency, input.amount);

  const first = routes[0]!;

  const feeAmount = calcFee(
    input.amount,
    first.merchantProduct.fee_rate,
    first.merchantProduct.fee_fixed,
  );
  const initialCost = calcFee(input.amount, first.gateway.fee_rate, first.gateway.fee_fixed);
  const settlementAmount = (direction === "payin" ? payinSettlementAmount : payoutSettlementAmount)(
    input.amount,
    feeAmount,
  );
  const orderNo = generateOrderNo();
  const expiryMinutes = await settingsService.getNumber("order_expiry_minutes", 5);

  let created: Order;
  try {
    created = await db.transaction(async (tx) => {
      if (direction === "payout")
        await assertPayoutBalance(tx, merchantId, input.currency, settlementAmount, input.merchant_no);
      const [row] = await tx
        .insert(orders)
        .values({
          merchant_id: merchantId,
          app_id: appId,
          product_id: first.product.id,
          channel_id: first.channel.id,
          gateway_id: first.gateway.id,
          merchant_no: input.merchant_no,
          order_no: orderNo,
          currency: input.currency,
          amount: input.amount,
          payload: input.payload ?? null,
          extra: input.extra ?? null,
          notify_url: input.notify_url ?? null,
          direction,
          pay_type: input.pay_type ?? first.gateway.pay_type,
          pay_status: PAY_STATUS.PENDING,
          fee_rate: first.merchantProduct.fee_rate,
          fee_fixed: first.merchantProduct.fee_fixed,
          fee_amount: feeAmount,
          cost_rate: first.gateway.fee_rate,
          cost_fixed: first.gateway.fee_fixed,
          cost_amount: initialCost,
          profit_amount: feeAmount - initialCost,
          settlement_amount: settlementAmount,
          settlement_status: SETTLEMENT_STATUS.PENDING,
          expires_at: new Date(Date.now() + expiryMinutes * 60 * 1000),
        })
        .returning();
      return row!;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new OrderDuplicateError(input.merchant_no);
    throw err;
  }
  return dispatchOrder(created, routes);
}

export const createPayin = (id: number, app: string, input: CreatePayinInput) =>
  create(id, app, input, "payin");
export const createPayout = (id: number, app: string, input: CreatePayoutInput) =>
  create(id, app, input, "payout");
export async function retryReturned(orderId: number): Promise<Order> {
  const order = await findOrder(orderId);
  if (order.pay_status !== PAY_STATUS.RETURNED || order.direction !== DIRECTION.PAYOUT) {
    throw new OrderStateError(orderId, "仅代付退单可重试");
  }
  if (order.product_id === null) {
    throw new OrderStateError(orderId, "订单缺少产品信息，无法重试");
  }
  const [product] = await db
    .select({ code: products.code })
    .from(products)
    .where(eq(products.id, order.product_id))
    .limit(1);
  if (!product) throw new OrderStateError(orderId, "产品不存在，无法重试");

  const routes = await routingService.matchRoutes({
    merchant_id: order.merchant_id,
    product_code: product.code,
    direction: order.direction as (typeof DIRECTION)[keyof typeof DIRECTION],
    amount: order.amount,
    currency: order.currency,
  });

  const { fee_rate, fee_fixed } = routes[0]!.merchantProduct;
  const feeAmount = calcFee(order.amount, fee_rate, fee_fixed);
  const settlementAmount = payoutSettlementAmount(order.amount, feeAmount);
  const expiryMinutes = await settingsService.getNumber("order_expiry_minutes", 5);
  const pending = await db.transaction(async (tx) => {
    await assertPayoutBalance(tx, order.merchant_id, order.currency, settlementAmount);
    const [updated] = await tx
      .update(orders)
      .set({
        pay_status: PAY_STATUS.PENDING,
        fee_rate,
        fee_fixed,
        fee_amount: feeAmount,
        expires_at: new Date(Date.now() + expiryMinutes * 60_000),
        settlement_amount: settlementAmount,
        gateway_request_no: null,
        gateway_no: null,
        failed_at: null,
        fail_reason: null,
        updated_at: new Date(),
      })
      .where(and(eq(orders.id, orderId), eq(orders.pay_status, PAY_STATUS.RETURNED)))
      .returning();
    if (!updated) throw new OrderStateError(orderId, "订单状态已变化");
    return updated;
  });
  return dispatchOrder(pending, routes);
}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
async function assertPayoutBalance(
  tx: Tx,
  merchantId: number,
  currency: string,
  required: number,
  merchantNo?: string,
): Promise<void> {
  const [merchant] = await tx
    .select()
    .from(merchants)
    .where(
      and(eq(merchants.id, merchantId), eq(merchants.currency, currency), isNull(merchants.deleted_at)),
    )
    .for("update");
  if (!merchant || !merchant.enabled) throw new InsufficientPayoutBalanceError(0, required);
  if (merchantNo) {
    const [existing] = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.merchant_id, merchantId), eq(orders.merchant_no, merchantNo)));
    if (existing) throw new OrderDuplicateError(merchantNo);
  }
  const { payin, payout } = await unsettledAmounts(tx, merchantId, currency);
  const available = merchant.balance + payin - payout;
  if (available <= required) throw new InsufficientPayoutBalanceError(available, required);
}
/** Drizzle 会把驱动错误包在 DrizzleQueryError.cause 里 */
function isUniqueViolation(err: unknown): boolean {
  const direct = (err as { code?: string })?.code;
  const cause = (err as { cause?: { code?: string } })?.cause?.code;
  return direct === "23505" || cause === "23505";
}
