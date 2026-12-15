import { logger } from "#library/logger";
import type { ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { AppError } from "#library/errors";

/**
 * 统一错误响应：HTTP 恒为 200，业务结果看 body.code。
 * 见 MERCHANT_API.md「通用约定」。
 */
export const errorHandler: ErrorHandler = (err, c) => {
  if (err instanceof HTTPException) {
    const response = err.getResponse();
    if (!response.headers.has("Content-Type")) response.headers.set("Content-Type", "text/plain; charset=utf-8");
    return response;
  }

  if (err instanceof AppError) {
    return c.json(
      {
        code: err.code,
        message: err.message,
        data: null,
        ...(err.detail === undefined ? {} : { details: err.detail }),
      },
      200,
    );
  }

  if (err instanceof ZodError) {
    return c.json(
      {
        code: 40010,
        message: "PARAM_ERROR",
        data: null,
        details: err.issues,
      },
      200,
    );
  }

  logger.error({error:err instanceof Error?err.name:"unknown"},"[unhandled-error]");
  return c.json({ code: 50002, message: "INTERNAL_ERROR", data: null }, 200);
};

export const notFoundHandler: NotFoundHandler = (c) => {
  if (c.req.path === "/api" || c.req.path.startsWith("/api/")) {
    return c.json({ code: 40101, message: "NOT_FOUND", data: null }, 404);
  }
  throw new HTTPException(404, { message: "Not Found" });
};
