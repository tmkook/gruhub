import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  DIRECTION,
  LOG_RESULT,
  LOG_TYPE,
  PAY_STATUS,
  SETTLEMENT_STATUS,
  gateways,
  merchant_wallets,
  order_request_logs,
  orders,
  products,
} from "#database/schema";
import type { LogResult, NewOrder, Order } from "#database/schema";
import { generateOrderNo } from "#library/random-ids";
import { calcFee, payinSettlementAmount, payoutSettlementAmount } from "#library/precision";
import { notifyService } from "../../services/notify.service";
import { routingService } from "../../services/routing.service";
import type { RouteMatch } from "../../services/routing.service";
import { settingsService } from "../../services/settings.service";
import { AdapterUnsupportedError } from "../../gateways/base-adapter";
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
  PAY_STATUS.EXPIRED,
]);

/** 仅未终态订单接受回调推进 */
function isCallbackUpdatable(status: string): boolean {
  return status === PAY_STATUS.PENDING || status === PAY_STATUS.PROCESSING;
}

export const ordersService = {
  /**
   * 代收建单：
   * 1. 路由匹配（产品 → 通道 → 网关），返回按策略排序的候选链
   * 2. 按首位候选快照费率并落库（pending）
   * 3. 依候选链调用适配器，失败则降级到下一网关/通道
   * 4. 全部失败标记 failed 并通知商户
   */
  async createPayin(
    merchantId: number,
    appId: string,
    input: CreatePayinInput,
  ): Promise<Order> {
    const routes = await routingService.matchRoutes({
      merchant_id: merchantId,
      product_code: input.product_code,
      direction: DIRECTION.PAYIN,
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
    const settlementAmount = payinSettlementAmount(input.amount, feeAmount);
    const orderNo = generateOrderNo();
    const expiryMinutes = await settingsService.getNumber(
      "order_expiry_minutes",
      30,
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
          payload: input.payload,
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

    let lastError: unknown = null;
    for (const route of routes) {
      try {
        const result = await routingService.requestPayin(route.gateway, {
          orderNo,
          merchantNo: input.merchant_no,
          amount: input.amount,
          currency: input.currency,
          notifyUrl: input.notify_url,
          subject: input.description,
        });
        return updateOrderRoute(
          created.id,
          route,
          input.amount,
          feeAmount,
          {
            gateway_no: result.gatewayNo,
            pay_url: result.payUrl,
            pay_status: PAY_STATUS.PROCESSING,
            settlement_amount: settlementAmount,
          },
        );
      } catch (err) {
        lastError = err;
      }
    }

    await markFailed(created.id);
    fireNotify(created.id);
    throw new GatewayCallFailedError(orderNo, lastError);
  },

  /**
   * 代付建单：
   * 1. 路由匹配（产品 → 通道 → 网关，方向 payout），返回候选链
   * 2. 可用额度校验（余额 + 未结算代收 − 未结算代付）
   * 3. 按首位候选快照费率落库（pending，payload 为收款方信息）
   * 4. 依候选链调用适配器，失败降级；全部失败标记 failed 并通知
   */
  async createPayout(
    merchantId: number,
    appId: string,
    input: CreatePayoutInput,
  ): Promise<Order> {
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

    let created: Order;
    try {
      created = await db.transaction(async (tx) => {
        await assertPayoutBalance(
          tx,
          merchantId,
          input.currency,
          settlementAmount,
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
          })
          .returning();
        return rows[0]!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new OrderDuplicateError(input.merchant_no);
      throw err;
    }

    let lastError: unknown = null;
    for (const route of routes) {
      try {
        const result = await routingService.requestPayout(route.gateway, {
          orderNo,
          merchantNo: input.merchant_no,
          amount: input.amount,
          currency: input.currency,
          notifyUrl: input.notify_url,
          subject: input.description,
          payload: { ...input.payload },
        });
        return updateOrderRoute(
          created.id,
          route,
          input.amount,
          feeAmount,
          {
            gateway_no: result.gatewayNo,
            pay_status: PAY_STATUS.PROCESSING,
            settlement_amount: settlementAmount,
          },
        );
      } catch (err) {
        lastError = err;
      }
    }

    await markFailed(created.id);
    fireNotify(created.id);
    throw new GatewayCallFailedError(orderNo, lastError);
  },

  /**
   * 上游回调驱动订单终态：
   * 1. 从报文取 order_no，定位订单与网关
   * 2. 交给对应适配器验签并解析为 CallbackEvent
   * 3. 状态机允许时更新（条件更新保证并发/重复回调幂等）
   * 4. 终态触发商户通知（失败由 notify-retry 命令重试）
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
      .where(and(eq(orders.order_no, orderNo), isNull(orders.deleted_at)))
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

      if (
        !CALLBACK_TARGET_STATUS.has(event.status) ||
        order.pay_status === event.status ||
        !isCallbackUpdatable(order.pay_status)
      ) {
        await recordCallbackLog(order, meta.url, raw, startedAt, LOG_RESULT.DUPLICATE, null);
        return { order, duplicate: true };
      }

      const now = new Date();
      const patch: Partial<NewOrder> = {
        pay_status: event.status,
        updated_at: now,
      };
      if (event.gatewayNo) patch.gateway_no = event.gatewayNo;
      if (event.status === PAY_STATUS.PAID) {
        patch.paid_at = event.paidAt ?? now;
      }
      if (
        event.status === PAY_STATUS.FAILED ||
        event.status === PAY_STATUS.RETURNED
      ) {
        patch.failed_at = now;
      }

      const [updated] = await db
        .update(orders)
        .set(patch)
        .where(
          and(eq(orders.id, order.id), eq(orders.pay_status, order.pay_status)),
        )
        .returning();

      const settled = updated ?? order;
      const duplicate = !updated;
      await recordCallbackLog(
        order,
        meta.url,
        raw,
        startedAt,
        duplicate ? LOG_RESULT.DUPLICATE : LOG_RESULT.SUCCESS,
        null,
      );
      if (!duplicate) fireNotify(settled.id);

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
    if (order.gateway_id === null) {
      throw new OrderStateError(orderId, "订单没有关联网关，无法查单");
    }
    const [gateway] = await db
      .select()
      .from(gateways)
      .where(eq(gateways.id, order.gateway_id))
      .limit(1);
    if (!gateway) throw new OrderStateError(orderId, "网关不存在，无法查单");

    const result = await routingService.queryGateway(gateway, order.order_no);
    const terminal = new Set<string>([
      PAY_STATUS.PAID,
      PAY_STATUS.FAILED,
      PAY_STATUS.RETURNED,
      PAY_STATUS.REFUNDED,
      PAY_STATUS.REVERSED,
      PAY_STATUS.EXPIRED,
    ]);

    if (
      terminal.has(result.status) &&
      !terminal.has(order.pay_status) &&
      result.status !== "unknown"
    ) {
      const now = new Date();
      const patch: Partial<NewOrder> = {
        pay_status: result.status,
        updated_at: now,
      };
      if (result.gatewayNo) patch.gateway_no = result.gatewayNo;
      if (result.status === PAY_STATUS.PAID) {
        patch.paid_at = result.paidAt ?? now;
      } else {
        patch.failed_at = now;
      }

      const [updated] = await db
        .update(orders)
        .set(patch)
        .where(
          and(eq(orders.id, order.id), eq(orders.pay_status, order.pay_status)),
        )
        .returning();
      if (updated) fireNotify(updated.id);
      return { order: updated ?? order, upstream_status: result.status };
    }

    return { order, upstream_status: result.status };
  },

  /** 冲正：仅失败订单，且未结算；settlement_amount 取反后随下次结算逆向入账 */
  async reverse(orderId: number): Promise<Order> {
    return negateSettlement(orderId, PAY_STATUS.FAILED, PAY_STATUS.REVERSED);
  },

  /**
   * 退单重试：returned 订单重新走完整路由，成功后回到 processing。
   * 费用快照保留商户费率，上游成本按新网关重新快照。
   */
  async retryReturned(orderId: number): Promise<Order> {
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), isNull(orders.deleted_at)))
      .limit(1);
    if (!order) throw new OrderStateError(orderId, "订单不存在");
    if (order.pay_status !== PAY_STATUS.RETURNED) {
      throw new OrderStateError(orderId, "仅退单订单可以重试");
    }
    if (order.settlement_status !== SETTLEMENT_STATUS.PENDING) {
      throw new OrderStateError(orderId, "订单已结算，不能重试");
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

    let lastError: unknown = null;
    for (const route of routes) {
      try {
        if (order.direction === DIRECTION.PAYIN) {
          const expiryMinutes = await settingsService.getNumber(
            "order_expiry_minutes",
            30,
          );
          const result = await routingService.requestPayin(route.gateway, {
            orderNo: order.order_no,
            merchantNo: order.merchant_no,
            amount: order.amount,
            currency: order.currency,
            notifyUrl: order.notify_url,
          });
          return updateOrderRoute(
            order.id,
            route,
            order.amount,
            order.fee_amount,
            {
              gateway_no: result.gatewayNo,
              pay_url: result.payUrl,
              pay_status: PAY_STATUS.PROCESSING,
              failed_at: null,
              expires_at: new Date(Date.now() + expiryMinutes * 60 * 1000),
              settlement_amount: order.settlement_amount,
            },
          );
        }

        const result = await routingService.requestPayout(route.gateway, {
          orderNo: order.order_no,
          merchantNo: order.merchant_no,
          amount: order.amount,
          currency: order.currency,
          notifyUrl: order.notify_url,
          payload: order.payload ?? {},
        });
        return updateOrderRoute(
          order.id,
          route,
          order.amount,
          order.fee_amount,
          {
            gateway_no: result.gatewayNo,
            pay_status: PAY_STATUS.PROCESSING,
            failed_at: null,
            settlement_amount: order.settlement_amount,
          },
        );
      } catch (err) {
        lastError = err;
      }
    }

    await markFailed(order.id);
    fireNotify(order.id);
    throw new GatewayCallFailedError(order.order_no, lastError);
  },

  /**
   * 退款：仅退单订单，且未结算。
   * 先调用上游退款（网关不支持时返回错误），成功后将 settlement_amount 取反，
   * 随下次批量结算逆向入账。
   */
  async refund(orderId: number): Promise<Order> {
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), isNull(orders.deleted_at)))
      .limit(1);
    if (!order) throw new OrderStateError(orderId, "订单不存在");
    if (order.pay_status !== PAY_STATUS.RETURNED) {
      throw new OrderStateError(orderId, "仅退单订单可以退款");
    }
    if (order.settlement_status !== SETTLEMENT_STATUS.PENDING) {
      throw new OrderStateError(orderId, "订单已结算，不能直接退款");
    }
    if (order.gateway_id === null) {
      throw new OrderStateError(orderId, "订单没有关联网关，无法退款");
    }
    const [gateway] = await db
      .select()
      .from(gateways)
      .where(eq(gateways.id, order.gateway_id))
      .limit(1);
    if (!gateway) throw new OrderStateError(orderId, "网关不存在，无法退款");

    try {
      await routingService.refundGateway(gateway, {
        orderNo: order.order_no,
        gatewayNo: order.gateway_no,
        amount: order.amount,
        currency: order.currency,
      });
    } catch (err) {
      if (err instanceof AdapterUnsupportedError) {
        throw new OrderStateError(orderId, "网关不支持退款");
      }
      throw err;
    }

    return negateSettlement(orderId, PAY_STATUS.RETURNED, PAY_STATUS.REFUNDED);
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

  /** 商户订单分页列表 */
  async list(merchantId: number, query: OrderQuery) {
    const conditions = [
      eq(orders.merchant_id, merchantId),
      isNull(orders.deleted_at),
    ];
    if (query.pay_status) {
      conditions.push(eq(orders.pay_status, query.pay_status));
    }
    if (query.direction) {
      conditions.push(eq(orders.direction, query.direction));
    }
    if (query.created_from) {
      conditions.push(gte(orders.created_at, new Date(query.created_from)));
    }
    if (query.created_to) {
      conditions.push(lte(orders.created_at, new Date(query.created_to)));
    }
    if (query.product_code) {
      conditions.push(
        inArray(
          orders.product_id,
          db
            .select({ id: products.id })
            .from(products)
            .where(eq(products.code, query.product_code)),
        ),
      );
    }

    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db
        .select({ total: sql<number>`count(*)` })
        .from(orders)
        .where(where),
      db
        .select()
        .from(orders)
        .where(where)
        .orderBy(desc(orders.id))
        .limit(query.limit)
        .offset(offset),
    ]);

    const total = Number(countRow[0]?.total ?? 0);
    return {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      items,
    };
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
async function updateOrderRoute(
  orderId: number,
  route: RouteMatch,
  amount: number,
  feeAmount: number,
  patch: Partial<NewOrder>,
): Promise<Order> {
  const costAmount = calcFee(
    amount,
    route.gateway.fee_rate,
    route.gateway.fee_fixed,
  );
  const [updated] = await db
    .update(orders)
    .set({
      product_id: route.product.id,
      channel_id: route.channel.id,
      gateway_id: route.gateway.id,
      pay_type: route.gateway.pay_type,
      cost_rate: route.gateway.fee_rate,
      cost_fixed: route.gateway.fee_fixed,
      cost_amount: costAmount,
      profit_amount: feeAmount - costAmount,
      ...patch,
      updated_at: new Date(),
    })
    .where(eq(orders.id, orderId))
    .returning();
  return updated!;
}

async function markFailed(orderId: number): Promise<void> {
  await db
    .update(orders)
    .set({
      pay_status: PAY_STATUS.FAILED,
      failed_at: new Date(),
      updated_at: new Date(),
    })
    .where(eq(orders.id, orderId));
}

/**
 * 代付可用额度 = 钱包余额 + 未结算代收 − 未结算代付。
 * 未结算 = pay_status=paid 且 settlement_status=pending。
 * 在事务内对钱包行加锁，避免并发建单重复占用。
 * 校验条件：可用额度 > amount + fee_amount。
 */
async function assertPayoutBalance(
  tx: Tx,
  merchantId: number,
  currency: string,
  required: number,
): Promise<void> {
  const [wallet] = await tx
    .select()
    .from(merchant_wallets)
    .where(
      and(
        eq(merchant_wallets.merchant_id, merchantId),
        eq(merchant_wallets.currency, currency),
      ),
    )
    .for("update")
    .limit(1);

  if (!wallet || !wallet.enabled) {
    throw new InsufficientPayoutBalanceError(0, required);
  }

  const [unsettled] = await tx
    .select({
      payin: sql<number>`coalesce(sum(${orders.settlement_amount}) filter (where ${orders.direction} = ${DIRECTION.PAYIN}), 0)`,
      payout: sql<number>`coalesce(sum(${orders.settlement_amount}) filter (where ${orders.direction} = ${DIRECTION.PAYOUT}), 0)`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.merchant_id, merchantId),
        eq(orders.currency, currency),
        eq(orders.pay_status, PAY_STATUS.PAID),
        eq(orders.settlement_status, SETTLEMENT_STATUS.PENDING),
        isNull(orders.deleted_at),
      ),
    );

  const available =
    wallet.balance + Number(unsettled?.payin ?? 0) - Number(unsettled?.payout ?? 0);
  if (available <= required) {
    throw new InsufficientPayoutBalanceError(available, required);
  }
}

/** 回调/退款/冲正后的商户通知：异步触发，失败由 notify-retry 命令兜底 */
function fireNotify(orderId: number): void {
  void notifyService
    .notify(orderId)
    .catch((err) => console.error("[notify] 触发失败", err));
}

/** 退款/冲正共用：校验来源状态 + 未结算，取反 settlement_amount */
async function negateSettlement(
  orderId: number,
  fromStatus: string,
  toStatus: string,
): Promise<Order> {
  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), isNull(orders.deleted_at)))
    .limit(1);
  if (!order) throw new OrderStateError(orderId, "订单不存在");
  if (order.pay_status !== fromStatus) {
    throw new OrderStateError(
      orderId,
      `当前状态 ${order.pay_status} 不允许流转到 ${toStatus}`,
    );
  }
  if (order.settlement_status !== SETTLEMENT_STATUS.PENDING) {
    throw new OrderStateError(orderId, "订单已结算，不能直接冲正/退款");
  }

  const [updated] = await db
    .update(orders)
    .set({
      pay_status: toStatus,
      settlement_amount: sql`-${orders.settlement_amount}`,
      settlement_status: SETTLEMENT_STATUS.PENDING,
      updated_at: new Date(),
    })
    .where(and(eq(orders.id, orderId), eq(orders.pay_status, fromStatus)))
    .returning();

  if (!updated) throw new OrderStateError(orderId, "状态已变化，请重试");
  fireNotify(updated.id);
  return updated;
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
