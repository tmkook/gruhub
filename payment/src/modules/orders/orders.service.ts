import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "#database";
import {
  DIRECTION,
  LOG_RESULT,
  LOG_TYPE,
  PAY_STATUS,
  SETTLEMENT_STATUS,
  agent_pay_codes,
  gateways,
  merchants,
  merchant_ledgers,
  order_request_logs,
  orders,
  products,
} from "#database/schema";
import type { LogResult, NewOrder, Order } from "#database/schema";
import { generateOrderNo } from "#library/random-ids";
import { calcFee, payinSettlementAmount, payoutSettlementAmount } from "#library/precision";
import { notifyService } from "../../services/notify.service";
import { NoRouteAvailableError, routingService } from "../../services/routing.service";
import type { RouteMatch } from "../../services/routing.service";
import { settingsService } from "../../services/settings.service";
import { GatewayRejectedError } from "../../gateways/base-adapter";
import { unsettledAmounts } from "../../services/wallets.service";
import type { CreatePayinInput, CreatePayoutInput, OrderQuery } from "./orders.schema";

export class OrderDuplicateError extends Error {
  constructor(merchantNo: string) {
    super(`Order ${merchantNo} already exists`);
    this.name = "OrderDuplicateError";
  }
}

export class GatewayCallFailedError extends Error {
  constructor(orderNo: string, cause: unknown) {
    super(`Gateway call failed for ${orderNo}: ${String(cause)}`);
    this.name = "GatewayCallFailedError";
  }
}

/** 回调报文无法定位订单 */
export class CallbackPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallbackPayloadError";
  }
}

/** 回调指向的订单不存在 */
export class CallbackOrderNotFoundError extends Error {
  constructor(orderNo: string) {
    super(`Order ${orderNo} not found for callback`);
    this.name = "CallbackOrderNotFoundError";
  }
}

/** 订单状态不允许当前操作 */
export class OrderStateError extends Error {
  constructor(orderId: number, reason: string) {
    super(`Order ${orderId}: ${reason}`);
    this.name = "OrderStateError";
  }
}

/** 代付可用额度不足 */
export class InsufficientPayoutBalanceError extends Error {
  constructor(
    public readonly available: number,
    public readonly required: number,
  ) {
    super(`Payout balance ${available} < required ${required}`);
    this.name = "InsufficientPayoutBalanceError";
  }
}

/** 回调可驱动的目标状态 */
const CALLBACK_TARGET_STATUS = new Set<string>([
  PAY_STATUS.PAID,
  PAY_STATUS.FAILED,
  PAY_STATUS.RETURNED,
]);

/** 仅未彻底终态的订单接受回调或查单推进（含已超时待关单窗口） */
function isCallbackUpdatable(status: string): boolean {
  return (
    status === PAY_STATUS.PENDING ||
    status === PAY_STATUS.PROCESSING ||
    status === PAY_STATUS.EXPIRED
  );
}

export const ordersService = {
  /**
   * 代收建单：
   * 1. 路由匹配（产品 → 通道 → 网关），返回按策略排序的候选链
   * 2. 按首位候选快照费率并落库（pending）
   * 3. 依候选链调用适配器，失败则降级到下一网关/通道
   * 4. 全部明确拒绝后标记 failed
   */
  async createPayin(
    merchantId: number,
    appId: string,
    input: CreatePayinInput,
  ): Promise<Order> {
    const existing = await ordersService.getByMerchantNo(merchantId, input.merchant_no);
    if (existing) throw new OrderDuplicateError(input.merchant_no);
    const candidates = await routingService.matchRoutes({
      merchant_id: merchantId,
      product_code: input.product_code,
      direction: DIRECTION.PAYIN,
      amount: input.amount,
      currency: input.currency,
      pay_type: input.pay_type,
    });
    if (!candidates.length) throw new NoRouteAvailableError(input.product_code, input.currency, input.amount);
    const routes = candidates;
    const first = routes[0]!;

    const feeAmount = calcFee(
      input.amount,
      first.merchantProduct.fee_rate,
      first.merchantProduct.fee_fixed,
    );
    const initialCost = calcFee(
      input.amount,
      first.gateway.fee_rate,
      first.gateway.fee_fixed,
    );
    const settlementAmount = payinSettlementAmount(input.amount, feeAmount);
    const orderNo = generateOrderNo();
    const expiryMinutes = await settingsService.getNumber(
      "order_expiry_minutes",
      5,
    );

    let created: Order;
    try {
      const rows = await db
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
          direction: DIRECTION.PAYIN,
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
      created = rows[0]!;
    } catch (err) {
      if (isUniqueViolation(err)) throw new OrderDuplicateError(input.merchant_no);
      throw err;
    }

    return dispatchOrder(created, routes);
  },

  /**
   * 代付建单：
   * 1. 路由匹配（产品 → 通道 → 网关，方向 payout），返回候选链
   * 2. 可用额度校验（余额 + 未结算代收 − 未结算代付）
   * 3. 按首位候选快照费率落库（pending，payload 为收款方信息）
   * 4. 依候选链调用适配器，仅明确拒绝才降级
   */
  async createPayout(
    merchantId: number,
    appId: string,
    input: CreatePayoutInput,
  ): Promise<Order> {
    const existing = await ordersService.getByMerchantNo(merchantId, input.merchant_no);
    if (existing) throw new OrderDuplicateError(input.merchant_no);
    const routes = await routingService.matchRoutes({
      merchant_id: merchantId,
      product_code: input.product_code,
      direction: DIRECTION.PAYOUT,
      amount: input.amount,
      currency: input.currency,
      pay_type: input.pay_type,
    });
    const first = routes[0]!;

    const feeAmount = calcFee(
      input.amount,
      first.merchantProduct.fee_rate,
      first.merchantProduct.fee_fixed,
    );
    const initialCost = calcFee(
      input.amount,
      first.gateway.fee_rate,
      first.gateway.fee_fixed,
    );
    const settlementAmount = payoutSettlementAmount(input.amount, feeAmount);
    const orderNo = generateOrderNo();

    const expiryMinutes = await settingsService.getNumber("order_expiry_minutes", 5);
    let created: Order;
    try {
      created = await db.transaction(async (tx) => {
        await assertPayoutBalance(
          tx,
          merchantId,
          input.currency,
          settlementAmount, input.merchant_no,
        );
        const rows = await tx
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
            payload: { ...input.payload },
            extra: input.extra ?? null,
            notify_url: input.notify_url ?? null,
            direction: DIRECTION.PAYOUT,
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
            expires_at: new Date(Date.now() + expiryMinutes * 60_000),
          })
          .returning();
        return rows[0]!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new OrderDuplicateError(input.merchant_no);
      throw err;
    }

    return dispatchOrder(created, routes);
  },

  /**
   * 上游回调驱动订单终态：
   * 1. 从报文取 order_no，定位订单与网关
   * 2. 交给对应适配器验签并解析为 CallbackEvent
   * 3. 状态机允许时更新（条件更新保证并发/重复回调幂等）
   * 4. 支付成功后触发商户通知（失败由 notify-retry 命令重试）
   * 5. 每次回调落 order_request_logs
   */
  async handleCallback(
    raw: string,
    headers: Record<string, string>,
    meta: { url: string },
  ): Promise<{ order: Order; duplicate: boolean }> {
    const startedAt = Date.now();
    const orderNo = readCallbackOrderNo(raw);

    const [order] = await db
      .select()
      .from(orders)
      .where(and(or(eq(orders.gateway_request_no, orderNo), eq(orders.order_no, orderNo)), isNull(orders.deleted_at)))
      .limit(1);
    if (!order) throw new CallbackOrderNotFoundError(orderNo);
    if (order.gateway_id === null) {
      throw new CallbackPayloadError(`order ${orderNo} has no gateway`);
    }

    const [gateway] = await db
      .select()
      .from(gateways)
      .where(eq(gateways.id, order.gateway_id))
      .limit(1);
    if (!gateway) {
      throw new CallbackPayloadError(`gateway ${order.gateway_id} not found`);
    }

    try {
      const event = await routingService.parseCallback(gateway, raw, headers);
      if (event.orderNo !== order.gateway_request_no && (order.gateway_request_no !== null || event.orderNo !== order.order_no)) {
        throw new CallbackPayloadError("回调与当前网关请求不匹配");
      }
      if ((event.amount !== undefined && event.amount !== order.amount) ||
          (event.gatewayNo && order.gateway_no && event.gatewayNo !== order.gateway_no)) {
        throw new CallbackPayloadError("回调金额或网关订单号不匹配");
      }

      if (
        !CALLBACK_TARGET_STATUS.has(event.status) ||
        (event.status === PAY_STATUS.RETURNED && order.direction !== DIRECTION.PAYOUT) ||
        order.pay_status === event.status ||
        (order.pay_status !== PAY_STATUS.PROCESSING && order.pay_status !== PAY_STATUS.EXPIRED)
      ) {
        await recordCallbackLog(order, meta.url, raw, startedAt, LOG_RESULT.DUPLICATE, null);
        return { order, duplicate: true };
      }

      if (event.status === PAY_STATUS.PAID) {
        const confirmation = await routingService.queryGateway(gateway, event.orderNo);
        if (confirmation.status !== PAY_STATUS.PAID ||
            (confirmation.gatewayNo && event.gatewayNo && confirmation.gatewayNo !== event.gatewayNo)) {
          throw new CallbackPayloadError("网关查单尚未确认支付成功");
        }
      }

      const now = new Date();
      const patch: Partial<NewOrder> = {
        pay_status: event.status,
        updated_at: now,
      };
      if (event.gatewayNo) patch.gateway_no = event.gatewayNo;
      if (event.status === PAY_STATUS.PAID) {
        patch.paid_at = event.paidAt ?? now;
        patch.settlement_status = SETTLEMENT_STATUS.PROCESSING;
      }
      if (
        event.status === PAY_STATUS.FAILED ||
        event.status === PAY_STATUS.RETURNED
      ) {
        patch.failed_at = now;
        patch.settlement_amount = 0;
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx.update(orders).set(patch)
          .where(and(eq(orders.id, order.id), eq(orders.pay_status, order.pay_status), requestMatches(order))).returning();
        return row;
      });

      const settled = updated ?? await findOrder(order.id);
      const duplicate = !updated;
      await recordCallbackLog(
        order,
        meta.url,
        raw,
        startedAt,
        duplicate ? LOG_RESULT.DUPLICATE : LOG_RESULT.SUCCESS,
        null,
      );
      if (updated?.pay_status === PAY_STATUS.PAID) fireNotify(settled.id);

      return { order: settled, duplicate };
    } catch (err) {
      await recordCallbackLog(
        order,
        meta.url,
        raw,
        startedAt,
        LOG_RESULT.FAILED,
        String(err),
        400,
      );
      throw err;
    }
  },

  /** 后台查单：调用上游适配器，终态时可推进本地订单状态 */
  async queryOrder(orderId: number) {
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), isNull(orders.deleted_at)))
      .limit(1);
    if (!order) throw new OrderStateError(orderId, "订单不存在");
    if (order.pay_status === PAY_STATUS.CLOSED) {
      throw new OrderStateError(orderId, "已关闭的订单不能操作");
    }
    if (order.gateway_id === null) {
      throw new OrderStateError(orderId, "订单没有关联网关，无法查单");
    }
    const [gateway] = await db
      .select()
      .from(gateways)
      .where(eq(gateways.id, order.gateway_id))
      .limit(1);
    if (!gateway) throw new OrderStateError(orderId, "网关不存在，无法查单");

    const result = await routingService.queryGateway(gateway, order.gateway_request_no ?? order.order_no);
    const terminal = new Set<string>([
      PAY_STATUS.PAID,
      PAY_STATUS.FAILED,
      PAY_STATUS.RETURNED,
    ]);

    if (
      terminal.has(result.status) &&
      (result.status !== PAY_STATUS.RETURNED || order.direction === DIRECTION.PAYOUT) && (isCallbackUpdatable(order.pay_status) ||
        (order.pay_status === PAY_STATUS.FAILED && result.status === PAY_STATUS.PAID))
    ) {
      const now = new Date();
      const patch: Partial<NewOrder> = {
        pay_status: result.status,
        updated_at: now,
      };
      if (result.gatewayNo) patch.gateway_no = result.gatewayNo;
      if (result.status === PAY_STATUS.PAID) {
        patch.paid_at = result.paidAt ?? now;
        patch.settlement_amount = order.direction === DIRECTION.PAYIN
          ? payinSettlementAmount(order.amount, order.fee_amount)
          : payoutSettlementAmount(order.amount, order.fee_amount);
        patch.settlement_status = SETTLEMENT_STATUS.PROCESSING;
      } else {
        patch.failed_at = now;
        patch.settlement_amount = 0;
      }

      const updated = await db.transaction(async (tx) => {
        const [row] = await tx.update(orders).set(patch)
          .where(and(eq(orders.id, order.id), eq(orders.pay_status, order.pay_status), requestMatches(order))).returning();
        return row;
      });
      if (updated?.pay_status === PAY_STATUS.PAID) fireNotify(updated.id);
      return { order: updated ?? await findOrder(order.id), upstream_status: result.status };
    }

    return { order, upstream_status: result.status };
  },

  async reverse(orderId: number): Promise<Order> {
    const initial = await findOrder(orderId);
    return db.transaction(async (tx) => {
      const [merchant] = await tx.select().from(merchants).where(eq(merchants.id, initial.merchant_id)).for("update");
      const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for("update");
      if (!merchant || !order || order.deleted_at || order.pay_status !== PAY_STATUS.PAID) {
        throw new OrderStateError(orderId, "仅支付成功的订单可撤销");
      }
      const settled = order.settlement_status === SETTLEMENT_STATUS.SUCCESS;
      const now = new Date();
      if (settled) {
        const [entry] = await tx.select().from(merchant_ledgers)
          .where(and(eq(merchant_ledgers.order_id, orderId), eq(merchant_ledgers.event_type, "settlement")));
        if (!entry) throw new OrderStateError(orderId, "缺少原结算流水");
        const balance = merchant.balance - entry.event_amount;
        await tx.insert(merchant_ledgers).values({
          merchant_id: merchant.id, order_id: orderId, event_type: "reversal",
          event_amount: -entry.event_amount, balance_before: merchant.balance,
          balance_after: balance, remark: order.order_no,
        });
        await tx.update(merchants).set({ balance, updated_at: now }).where(eq(merchants.id, merchant.id));
      }
      const [updated] = await tx.update(orders).set({
        pay_status: PAY_STATUS.REVERSED,
        settlement_status: settled ? SETTLEMENT_STATUS.SUCCESS : SETTLEMENT_STATUS.PENDING,
        settlement_amount: settled ? order.settlement_amount : 0,
        failed_at: now, updated_at: now,
      }).where(eq(orders.id, orderId)).returning();
      return updated!;
    });
  },

  async retryReturned(orderId: number): Promise<Order> {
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
      const [updated] = await tx.update(orders).set({
        pay_status: PAY_STATUS.PENDING, fee_rate, fee_fixed, fee_amount: feeAmount,
        expires_at: new Date(Date.now() + expiryMinutes * 60_000), settlement_amount: settlementAmount,
        gateway_request_no: null, gateway_no: null, failed_at: null, updated_at: new Date(),
      }).where(and(eq(orders.id, orderId), eq(orders.pay_status, PAY_STATUS.RETURNED))).returning();
      if (!updated) throw new OrderStateError(orderId, "订单状态已变化");
      return updated;
    });
    return dispatchOrder(pending, routes);
  },

  /** 超过支付有效期：核实未付后置为 expired 并停止高频自动查单（保留码池记录待关单前核实） */
  async expire(orderId: number): Promise<Order> {
    const order = await findOrder(orderId);
    if (order.pay_status === PAY_STATUS.PROCESSING) {
      if (order.gateway_id === null) throw new OrderStateError(orderId, "缺少本次网关");
      const [gateway] = await db.select().from(gateways).where(eq(gateways.id, order.gateway_id));
      if (!gateway) throw new OrderStateError(orderId, "网关不存在");
      const result = await routingService.queryGateway(gateway, order.gateway_request_no ?? order.order_no);
      if (
        result.status === PAY_STATUS.PAID ||
        result.status === PAY_STATUS.FAILED ||
        (result.status === PAY_STATUS.RETURNED && order.direction === DIRECTION.PAYOUT)
      ) {
        return (await ordersService.queryOrder(orderId)).order;
      }
      const isOverdue = order.expires_at !== null && order.expires_at <= new Date();
      if (!isOverdue || result.status !== PAY_STATUS.PENDING) {
        throw new OrderStateError(orderId, "尚未确认订单超时未付");
      }
    } else if (order.pay_status !== PAY_STATUS.PENDING) {
      throw new OrderStateError(orderId, "当前状态不能标记超时");
    }
    const now = new Date();
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(orders).set({
        pay_status: PAY_STATUS.EXPIRED, updated_at: now,
      }).where(and(eq(orders.id, orderId), eq(orders.pay_status, order.pay_status), requestMatches(order))).returning();
      if (row) {
        await tx
          .update(agent_pay_codes)
          .set({ enabled: false, updated_at: now })
          .where(and(eq(agent_pay_codes.order_id, row.id), eq(agent_pay_codes.pay_status, 0)));
      }
      return row;
    });
    if (!updated) throw new OrderStateError(orderId, "订单状态已变化");
    return updated;
  },

  async close(orderId: number): Promise<Order> {
    const order = await findOrder(orderId);
    if (order.pay_status === PAY_STATUS.PROCESSING || order.pay_status === PAY_STATUS.EXPIRED) {
      if (order.gateway_id === null) throw new OrderStateError(orderId, "缺少本次网关");
      const [gateway] = await db.select().from(gateways).where(eq(gateways.id, order.gateway_id));
      if (!gateway) throw new OrderStateError(orderId, "网关不存在");
      const result = await routingService.queryGateway(gateway, order.gateway_request_no ?? order.order_no);
      if (result.status === PAY_STATUS.PAID) {
        return (await ordersService.queryOrder(orderId)).order;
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
    const updated = await db.transaction(async (tx) => {
      const [row] = await tx.update(orders).set({
        pay_status: PAY_STATUS.CLOSED, settlement_amount: 0, failed_at: now, updated_at: now,
      }).where(and(eq(orders.id, orderId), eq(orders.pay_status, order.pay_status), requestMatches(order))).returning();
      if (row) {
        await tx
          .update(agent_pay_codes)
          .set({ pay_status: 2, enabled: false, updated_at: now })
          .where(and(eq(agent_pay_codes.order_id, row.id), eq(agent_pay_codes.pay_status, 0)));
      }
      return row;
    });
    if (!updated) throw new OrderStateError(orderId, "订单状态已变化");
    fireNotify(orderId);
    return updated;
  },

  /** 商户范围内按 merchant_no 或 order_no 查单（二选一） */
  async findForMerchant(
    merchantId: number,
    query: Pick<OrderQuery, "merchant_no" | "order_no">,
  ): Promise<Order | undefined> {
    const conditions = [
      eq(orders.merchant_id, merchantId),
      isNull(orders.deleted_at),
    ];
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
  },

  async getByMerchantNo(
    merchantId: number,
    merchantNo: string,
  ): Promise<Order | undefined> {
    const [row] = await db
      .select()
      .from(orders)
      .where(
        and(
          eq(orders.merchant_id, merchantId),
          eq(orders.merchant_no, merchantNo),
          isNull(orders.deleted_at),
        ),
      )
      .limit(1);
    return row;
  },
};

/** 回调报文中的 order_no（仅用于定位订单，验签在适配器内完成） */
function readCallbackOrderNo(raw: string): string {
  try {
    const body: unknown = JSON.parse(raw);
    if (body && typeof body === "object") {
      const orderNo = (body as { order_no?: unknown }).order_no;
      if (typeof orderNo === "string" && orderNo !== "") return orderNo;
    }
  } catch {
    // 非 JSON 报文按缺少 order_no 处理
  }
  throw new CallbackPayloadError("callback body must contain order_no");
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** 成交路由确定后写回订单：通道/网关/成本快照与上游单号 */
async function findOrder(id: number) {
  const [order] = await db.select().from(orders).where(and(eq(orders.id, id), isNull(orders.deleted_at)));
  if (!order) throw new OrderStateError(id, "订单不存在");
  return order;
}

function requestMatches(order: Order) {
  return order.gateway_request_no ? eq(orders.gateway_request_no, order.gateway_request_no) : isNull(orders.gateway_request_no);
}

async function dispatchOrder(order: Order, routes: RouteMatch[]): Promise<Order> {
  let lastError: unknown;
  for (const route of routes) {
    const requestNo = generateOrderNo();
    const costAmount = calcFee(order.amount, route.gateway.fee_rate, route.gateway.fee_fixed);
    const [attempt] = await db.update(orders).set({
      product_id: route.product.id, channel_id: route.channel.id, gateway_id: route.gateway.id,
      gateway_request_no: requestNo, pay_type: route.gateway.pay_type, pay_status: PAY_STATUS.PROCESSING,
      cost_rate: route.gateway.fee_rate, cost_fixed: route.gateway.fee_fixed,
      cost_amount: costAmount, profit_amount: order.fee_amount - costAmount, updated_at: new Date(),
    }).where(and(eq(orders.id, order.id), eq(orders.pay_status, PAY_STATUS.PENDING),
      isNull(orders.deleted_at), requestMatches(order))).returning();
    if (!attempt) return findOrder(order.id);
    const params = {
      orderId: order.id, gatewayId: route.gateway.id,
      orderNo: requestNo, merchantNo: order.merchant_no, amount: order.amount,
      currency: order.currency, notifyUrl: order.notify_url, payload: order.payload ?? {},
    };
    try {
      const response = order.direction === DIRECTION.PAYIN
        ? await routingService.requestPayin(route.gateway, params)
        : await routingService.requestPayout(route.gateway, params);
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx.select().from(orders).where(and(eq(orders.id,order.id),
          eq(orders.pay_status,PAY_STATUS.PROCESSING),requestMatches(attempt))).for("update");
        if (!row) return;
        const payUrl = "payUrl" in response ? String(response.payUrl) : undefined;
        const [saved] = await tx.update(orders).set({
          gateway_no: response.gatewayNo, ...(payUrl ? {pay_url:payUrl} : {}), updated_at:new Date(),
        }).where(eq(orders.id,row.id)).returning();
        return saved;
      });
      return updated ?? findOrder(order.id);
    } catch (error) {
      if (!(error instanceof GatewayRejectedError)) {
        if (order.direction === DIRECTION.PAYIN) throw new GatewayCallFailedError(order.order_no, error);
        return findOrder(order.id);
      }
      lastError = error;
      const [pending] = await db.update(orders).set({ pay_status: PAY_STATUS.PENDING, updated_at: new Date() })
        .where(and(eq(orders.id, order.id), eq(orders.pay_status, PAY_STATUS.PROCESSING), requestMatches(attempt))).returning();
      if (!pending) return findOrder(order.id);
      order = pending;
      continue;
    }

  }
  await db.update(orders).set({
    pay_status: PAY_STATUS.FAILED, settlement_amount: 0, failed_at: new Date(), updated_at: new Date(),
  }).where(and(eq(orders.id, order.id), eq(orders.pay_status, PAY_STATUS.PENDING), requestMatches(order)));
  throw new GatewayCallFailedError(order.order_no, lastError);
}

async function assertPayoutBalance(tx: Tx, merchantId: number, currency: string, required: number, merchantNo?: string): Promise<void> {
  const [merchant] = await tx.select().from(merchants)
    .where(and(eq(merchants.id, merchantId), eq(merchants.currency, currency), isNull(merchants.deleted_at)))
    .for("update");
  if (!merchant || !merchant.enabled) throw new InsufficientPayoutBalanceError(0, required);
  if (merchantNo) {
    const [existing] = await tx.select({ id: orders.id }).from(orders)
      .where(and(eq(orders.merchant_id, merchantId), eq(orders.merchant_no, merchantNo)));
    if (existing) throw new OrderDuplicateError(merchantNo);
  }
  const { payin, payout } = await unsettledAmounts(tx, merchantId, currency);
  const available = merchant.balance + payin - payout;
  if (available <= required) throw new InsufficientPayoutBalanceError(available, required);
}

function fireNotify(orderId: number): void {
  void notifyService.notify(orderId).catch((err) => console.error("[notify] 触发失败", err));
}

/** 回调日志：append-only，写失败不影响回调主流程 */
async function recordCallbackLog(
  order: Order,
  url: string,
  raw: string,
  startedAt: number,
  result: LogResult,
  error: string | null,
  responseCode = 200,
): Promise<void> {
  try {
    await db.insert(order_request_logs).values({
      order_id: order.id,
      order_no: order.order_no,
      log_type: LOG_TYPE.CALLBACK,
      request_url: url,
      request_body: raw,
      response_code: responseCode,
      response_body:
        result === LOG_RESULT.FAILED
          ? JSON.stringify({ code: 40001, message: error ?? "callback failed" })
          : JSON.stringify({ code: 0, message: "ok" }),
      duration_ms: Date.now() - startedAt,
      result,
      error,
    });
  } catch (err) {
    console.error("[callback] 记录回调日志失败", err);
  }
}

/** Drizzle 会把驱动错误包在 DrizzleQueryError.cause 里 */
function isUniqueViolation(err: unknown): boolean {
  const direct = (err as { code?: string })?.code;
  const cause = (err as { cause?: { code?: string } })?.cause?.code;
  return direct === "23505" || cause === "23505";
}
