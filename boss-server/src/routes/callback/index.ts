import { env } from "#env";
import { callbackIp } from "#library/ip-allowlist";
import { IpNotAllowedError } from "#library/errors";
import { callbackAdapter } from "../../adapters/registry";
import { Hono } from "hono";
import { CallbackVerifyFailedError } from "../../modules/routing";
import { CallbackOrderNotFoundError, CallbackPayloadError, ordersService } from "../../modules/order";

const router = new Hono<{ Bindings: Pick<Bun.Server<unknown>, "requestIP"> }>();

/**
 * 上游网关回调：POST /api/callback
 * 验签由对应适配器的 parseCallback 完成（每家网关规则不同），
 * 状态更新在 ordersService.handleCallback 中按状态机 + 条件更新保证幂等。
 */
router.post("/callback/:adapter?", async (c) => {
  const adapter = callbackAdapter(c.req.param("adapter"));
  if (!adapter) return c.notFound();
  const ip = callbackIp(c.env?.requestIP?.(c.req.raw)?.address, c.req.raw.headers, env.CALLBACK_PROXY_IP);
  const raw = await c.req.text();
  const headers: Record<string, string> = {};
  c.req.raw.headers.forEach((value, key) => {
    headers[key] = value;
  });

  try {
    const { duplicate } = await ordersService.handleCallback(raw, headers, {
      url: c.req.url, adapter, ip,
    });
    const ack = adapter.callback.acknowledge(duplicate);
    return typeof ack === "string" ? c.text(ack) : c.json(ack);
  } catch (err) {
    if (err instanceof IpNotAllowedError) {
      return c.json({ code: err.code, message: err.message, data: null }, 403);
    }
    if (err instanceof CallbackVerifyFailedError) {
      return c.json({ code: 40001, message: "INVALID_SIGNATURE", data: null }, 400);
    }
    if (err instanceof CallbackPayloadError) {
      return c.json({ code: 40010, message: "PARAM_ERROR", data: null }, 400);
    }
    if (err instanceof CallbackOrderNotFoundError) {
      return c.json({ code: 40101, message: "ORDER_NOT_FOUND", data: null }, 404);
    }
    return c.json({ code: 50002, message: "CONFIRMATION_FAILED", data: null }, 502);
  }
});

export { router as gatewayOrdersRouter };
