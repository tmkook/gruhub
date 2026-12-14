import { routePath } from "hono/route";
import { defineMiddleware } from "hono/handler";
import type { RequestIdVariables } from "hono/request-id";
import { logger } from "#library/logger";

export const accessLog = defineMiddleware<{ Variables: RequestIdVariables }>(async (c, next) => {
  const start = performance.now();
  await next();
  logger.info(
    {
      request_id: c.get("requestId"),
      method: c.req.method,
      route: routePath(c, -1),
      status: c.res.status,
      duration_ms: Math.round(performance.now() - start),
    },
    "http",
  );
});
