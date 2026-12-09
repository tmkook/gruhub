import { Hono } from "hono";
import { CallbackVerifyFailedError } from "../../services/routing.service";
import {
  CallbackOrderNotFoundError,
  CallbackPayloadError,
  ordersService,
} from "./orders.service";

const router = new Hono();

/**
 * 上游网关回调：POST /api/gateway/orders
 * 验签由对应适配器的 parseCallback 完成（每家网关规则不同），
 * 状态更新在 ordersService.handleCallback 中按状态机 + 条件更新保证幂等。
 */
router.post("/orders", async (c) => {
  const raw = await c.req.text();
  const headers: Record<string, string> = {};
  c.req.raw.headers.forEach((value, key) => {
    headers[key] = value;
  });

  try {
    const { duplicate } = await ordersService.handleCallback(raw, headers, {
      url: c.req.url,
    });
    return c.json({ code: 0, message: "ok", data: { duplicate } });
  } catch (err) {
    if (err instanceof CallbackVerifyFailedError) {
      return c.json(
        { code: 40001, message: "INVALID_SIGNATURE", data: null },
        400,
      );
    }
    if (err instanceof CallbackPayloadError) {
      return c.json(
        { code: 40010, message: "PARAM_ERROR", data: null },
        400,
      );
    }
    if (err instanceof CallbackOrderNotFoundError) {
      return c.json(
        { code: 40101, message: "ORDER_NOT_FOUND", data: null },
        404,
      );
    }
    throw err;
  }
});

export { router as gatewayOrdersRouter };
