import { logger } from "#library/logger";
import type { ErrorHandler, NotFoundHandler } from "hono";
import { ZodError } from "zod";
import { AppError } from "#library/errors";

/**
 * 统一错误响应：HTTP 恒为 200，业务结果看 body.code。
 * 见 docs/hono-best-practices/naming-conventions.md「响应状态约定」。
 */
export const errorHandler: ErrorHandler = (err, c) => {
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

export const notFoundHandler: NotFoundHandler = (c) =>
  c.json({ code: 40101, message: "NOT_FOUND", data: null }, 404);
