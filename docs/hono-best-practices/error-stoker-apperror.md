# 使用 Stoker 处理错误

## 为什么重要

一致的错误响应能让 API 对前端调用方保持可预测。Stoker 提供了基础能力（HTTP 状态码、`notFound`、`onError`），而自定义的 `AppError` 体系则在此基础上增加了结构化的错误响应体，包含 code、timestamp 和 requestId。

> **本项目约定**：`/api/payment/*` 的业务响应 HTTP 状态码恒为 **200**，错误原因通过 `body.code` 表达
> （见 `naming-conventions.md` 的「响应状态约定」）。下文出现的 4xx/5xx 状态码示例适用于 SSR 页面与通用场景。

## Stoker 概览

[Stoker](https://github.com/w3cj/stoker) 提供了一系列 Hono 工具：HTTP 状态码/状态短语、错误处理器中间件（middleware）、未找到处理器、OpenAPI 辅助函数，以及默认的校验钩子（validation hook）。

## HTTP 状态码（不要使用魔法数字）

```typescript
import * as HttpStatusCodes from "stoker/http-status-codes";
import * as HttpStatusPhrases from "stoker/http-status-phrases";

// ✅ 使用具名常量
return c.json(result, HttpStatusCodes.OK);           // 200
return c.json(result, HttpStatusCodes.CREATED);       // 201
return c.json(result, HttpStatusCodes.NOT_FOUND);     // 404

// ❌ 避免魔法数字
return c.json(result, 200);
```

## Stoker 中间件：notFound + onError

```typescript
// src/app.ts
import { Hono } from "hono";
import { cors } from "hono/cors";
import notFound from "stoker/middlewares/not-found";
import onError from "stoker/middlewares/on-error";

const app = new Hono();

app.use("*", cors({ /* ... */ }));
app.notFound(notFound);    // JSON 404：{ message: "Not Found - /path" }
app.onError(onError);      // JSON 500：{ message, stack? }（生产环境隐藏 stack）
```

**Stoker 的 `onError` 处理器：**
- 返回 `{ message: string, stack?: string }`
- 保留已存在的错误状态码（例如 400、401、403、404）
- 对未知错误回退为 500
- 当 `NODE_ENV=production` 时隐藏堆栈信息

**Stoker 的 `notFound` 处理器：**
- 返回 `{ message: "Not Found - /requested/path" }`，状态码为 404

## 自定义错误处理器（扩展 Stoker）

当你需要更丰富的错误响应（timestamp、requestId 等）时，可以扩展 Stoker 的模式：

```typescript
// src/middlewares/error-handler.middleware.ts
import type { ErrorHandler } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import * as HttpStatusCodes from "stoker/http-status-codes";
import { z } from "zod";
import { AppError, ValidationError, type ErrorResponse } from "#library/errors";

export const errorHandler: ErrorHandler = (err, c) => {
  const requestId = crypto.randomUUID();
  const timestamp = new Date().toISOString();
  const env = c.env?.NODE_ENV || process.env?.NODE_ENV;

  if (env === "development") {
    console.error("Error:", { requestId, message: err.message, stack: err.stack });
  }

  // 1. AppError（自定义体系）
  if (err instanceof AppError) {
    return c.json<ErrorResponse>({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details && { details: err.details }),
        timestamp,
        requestId,
      },
    }, err.statusCode as ContentfulStatusCode);
  }

  // 2. Zod 校验错误
  if (err instanceof z.ZodError) {
    const ve = ValidationError.fromZod(err);
    return c.json<ErrorResponse>({
      success: false,
      error: { code: ve.code, message: ve.message, details: ve.details, timestamp, requestId },
    }, HttpStatusCodes.BAD_REQUEST as ContentfulStatusCode);
  }

  // 3. 未知错误 -> 安全的 500
  return c.json<ErrorResponse>({
    success: false,
    error: {
      code: "INTERNAL_ERROR",
      message: "An unexpected error occurred",
      ...(env === "development" && { details: { originalError: err.message } }),
      timestamp,
      requestId,
    },
  }, HttpStatusCodes.INTERNAL_SERVER_ERROR as ContentfulStatusCode);
};
```

## AppError 体系

```typescript
// src/library/errors.ts
import * as HttpStatusCodes from "stoker/http-status-codes";

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = this.constructor.name;
  }
}

export class ValidationError extends AppError {
  constructor(message = "Invalid input", details?: Record<string, unknown>) {
    super(HttpStatusCodes.BAD_REQUEST, "VALIDATION_ERROR", message, details);
  }
  static fromZod(err: z.ZodError) {
    return new ValidationError("Validation failed", {
      issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
}

export class NotFoundError extends AppError {
  constructor(resource = "Resource") {
    super(HttpStatusCodes.NOT_FOUND, "NOT_FOUND", `${resource} not found`);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Authentication required") {
    super(HttpStatusCodes.UNAUTHORIZED, "UNAUTHORIZED", message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = "Permission denied") {
    super(HttpStatusCodes.FORBIDDEN, "FORBIDDEN", message);
  }
}

export class ConflictError extends AppError {
  constructor(message = "Resource conflict") {
    super(HttpStatusCodes.CONFLICT, "CONFLICT", message);
  }
}
```

## 共享错误响应 Schema（用于 OpenAPI）

```typescript
export const errorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    timestamp: z.string(),
    requestId: z.string().optional(),
  }),
});
```

## Stoker OpenAPI 辅助函数

```typescript
import { jsonContent, jsonContentRequired } from "stoker/openapi/helpers";
import { createMessageObjectSchema, IdUUIDParamsSchema } from "stoker/openapi/schemas";

// 响应定义的简写
const responses = {
  [HttpStatusCodes.OK]: jsonContent(detailResponseSchema, "Achievement detail"),
  [HttpStatusCodes.NOT_FOUND]: jsonContent(errorResponseSchema, "Not found"),
};

// 请求体的简写
const body = jsonContentRequired(insertSchema, "Achievement to create");

// 预定义的 UUID 参数 schema（省去手动定义 idParamSchema）
// IdUUIDParamsSchema = z.object({ id: z.string().uuid() })

// 标准消息响应
// createMessageObjectSchema("Deleted") -> z.object({ message: z.literal("Deleted") })
```

## 错误流转总结

```
Service 抛出领域错误
  -> Handler 捕获并映射为 AppError
    -> 全局 errorHandler 格式化 { success, error: { code, message, timestamp, requestId } }

Zod 校验失败
  -> hono-openapi validator 拒绝请求
    -> errorHandler 捕获 ZodError -> 返回 ValidationError 响应

路由未找到
  -> Stoker notFound -> { message: "Not Found - /path" }
```

## 参考

- https://github.com/w3cj/stoker
- https://hono.dev/docs/api/exception
