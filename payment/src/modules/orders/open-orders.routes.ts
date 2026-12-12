import { sValidator } from "@hono/standard-validator";
import { Hono, type Handler } from "hono";
import type { Order } from "#database/schema";
import {
  GatewayUnavailableError,
  InsufficientBalanceError,
  OrderNotFoundError,
  ProductNotAvailableError,
} from "#library/errors";
import {
  signatureMiddleware,
  type AppIdentityContext,
} from "../../middlewares/signature.middleware";
import {
  NoRouteAvailableError,
  ProductNotAuthorizedError,
} from "../../services/routing.service";
import {
  orderQuerySchema,
  payinCreateSchema,
  payoutCreateSchema,
  type CreatePayinInput,
  type CreatePayoutInput,
  type OrderQuery,
} from "./orders.schema";
import {
  GatewayCallFailedError,
  InsufficientPayoutBalanceError,
  OrderDuplicateError,
  ordersService,
} from "./orders.service";

const openPayinHandler: Handler<
  AppIdentityContext,
  "/payin",
  { in: { json: CreatePayinInput }; out: { json: CreatePayinInput } }
> = async (c) => {
  const input = c.req.valid("json");
  const app = c.get("app");

  try {
    const order = await ordersService.createPayin(
      app.merchant_id,
      app.app_id,
      input,
    );
    return c.json({ code: 0, message: "ok", data: serializeOrder(order) });
  } catch (err) {
    return c.json(await mapCreateOrderError(err, app.merchant_id, input));
  }
};

const openPayoutHandler: Handler<
  AppIdentityContext,
  "/payout",
  { in: { json: CreatePayoutInput }; out: { json: CreatePayoutInput } }
> = async (c) => {
  const input = c.req.valid("json");
  const app = c.get("app");

  try {
    const order = await ordersService.createPayout(
      app.merchant_id,
      app.app_id,
      input,
    );
    return c.json({ code: 0, message: "ok", data: serializeOrder(order) });
  } catch (err) {
    return c.json(await mapCreateOrderError(err, app.merchant_id, input));
  }
};

/** 建单领域错误 → 业务响应；未知错误原样抛出交给全局 error handler */
async function mapCreateOrderError(
  err: unknown,
  merchantId: number,
  input: { merchant_no: string; product_code: string },
): Promise<{
  code: number;
  message: string;
  data: ReturnType<typeof serializeOrder> | null;
}> {
  if (err instanceof OrderDuplicateError) {
    const existing = await ordersService.getByMerchantNo(
      merchantId,
      input.merchant_no,
    );
    return {
      code: 40203,
      message: "DUPLICATE_ORDER",
      data: existing ? serializeOrder(existing) : null,
    };
  }

  if (err instanceof ProductNotAuthorizedError) {
    throw new ProductNotAvailableError({ product_code: input.product_code });
  }

  if (err instanceof NoRouteAvailableError) {
    throw new GatewayUnavailableError({ reason: "no_route" });
  }

  if (err instanceof GatewayCallFailedError) {
    throw new GatewayUnavailableError({ reason: "adapter_failed" });
  }

  if (err instanceof InsufficientPayoutBalanceError) {
    throw new InsufficientBalanceError({
      available: err.available,
      required: err.required,
    });
  }

  throw err;
}

/** 查单 */
const openQueryHandler: Handler<
  AppIdentityContext,
  "/order",
  { in: { query: OrderQuery }; out: { query: OrderQuery } }
> = async (c) => {
  const query = c.req.valid("query");
  const app = c.get("app");

  const order = await ordersService.findForMerchant(app.merchant_id, query);
  if (!order) throw new OrderNotFoundError();
  return c.json({ code: 0, message: "ok", data: serializeOrderDetail(order) });
};

/** 对外响应字段：snake_case，与商户对接文档一致 */
function serializeOrder(order: Order) {
  return {
    order_no: order.order_no,
    merchant_no: order.merchant_no,
    amount: order.amount,
    currency: order.currency,
    pay_status: order.pay_status,
    pay_url: order.pay_url,
    fee_amount: order.fee_amount,
    settlement_amount: order.settlement_amount,
    settlement_status: order.settlement_status,
    extra: order.extra,
    expires_at: order.expires_at,
    created_at: order.created_at,
  };
}

/** 查单/列表：建单字段 + 状态与时间明细 */
function serializeOrderDetail(order: Order) {
  return {
    ...serializeOrder(order),
    direction: order.direction,
    gateway_no: order.gateway_no,
    paid_at: order.paid_at,
    failed_at: order.failed_at,
    settlement_at: order.settlement_at,
  };
}

/** 参数校验失败：HTTP 200 + code 40010，details 带字段明细 */
function paramErrorBody(error: unknown) {
  return { code: 40010, message: "PARAM_ERROR", data: null, details: error };
}

const router = new Hono();

router.get(
  "/order",
  signatureMiddleware,
  sValidator("query", orderQuerySchema, (result, c) =>
    result.success ? undefined : c.json(paramErrorBody(result.error), 200),
  ),
  openQueryHandler,
);

router.post(
  "/payin",
  signatureMiddleware,
  sValidator("json", payinCreateSchema, (result, c) =>
    result.success ? undefined : c.json(paramErrorBody(result.error), 200),
  ),
  openPayinHandler,
);

router.post(
  "/payout",
  signatureMiddleware,
  sValidator("json", payoutCreateSchema, (result, c) =>
    result.success ? undefined : c.json(paramErrorBody(result.error), 200),
  ),
  openPayoutHandler,
);

export { router as openOrdersRouter };
