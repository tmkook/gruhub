# Routes 层：hono-openapi + 校验

## 为什么重要

路由定义把 OpenAPI 文档、输入校验、认证和 handler 串联在一起。使用 `hono-openapi` 的
`describeRoute` + `validator`，意味着你的 API 文档始终与实际校验保持同步——不再有
过时的 Swagger 文件。

> **本项目约定**：`/api/payment/*` 的业务响应 HTTP 状态码恒为 **200**，错误通过 `body.code` 表达
> （见 `naming-conventions.md` 的「响应状态约定」）。下文示例中的 4xx/5xx 状态码适用于 SSR 页面与通用场景。

## 中间件链顺序

顺序很重要，因为每个中间件都依赖它之前的中间件：

```
describeRoute() -> requireAuth() -> requireRole() -> validator() -> handler
```

1. `describeRoute` —— 声明 OpenAPI 规范（对运行时没有影响）
2. `requireAuth` —— 校验 session，写入 `c.get("user")`
3. `requireRole` —— 检查 `user.role`（依赖 `requireAuth` 先执行）
4. `validator` —— 用 Zod schema 校验输入
5. `handler` —— 处理请求

## 错误写法

```typescript
// ❌ 缺少 OpenAPI，中间件顺序错误
router.get("/", requireAuth(), handlers.listHandler);
```

## 正确写法

```typescript
// src/modules/achievements/achievements.routes.ts
import { Hono } from "hono";
import { describeRoute, resolver, validator } from "hono-openapi";
import * as handlers from "./achievements.handlers";
import * as s from "./achievements.schema";
import { requireAuth, requireRole } from "../../middlewares/auth.middleware";
import { errorResponseSchema } from "#library/errors";
import * as HttpStatusCodes from "stoker/http-status-codes";

const router = new Hono();

router.get(
  "/",
  describeRoute({
    tags: ["Achievements (Admin)"],
    summary: "List achievements",
    operationId: "listAchievements",
    security: [{ bearerAuth: [] }],
    responses: {
      [HttpStatusCodes.OK]: {
        description: "Success",
        content: { "application/json": { schema: resolver(s.listResponseSchema) } },
      },
      [HttpStatusCodes.UNAUTHORIZED]: {
        description: "Unauthorized",
        content: { "application/json": { schema: resolver(errorResponseSchema) } },
      },
    },
  }),
  requireAuth(),
  requireRole("admin", "principal"),
  validator("query", s.listQuerySchema),
  handlers.listHandler,
);

router.post(
  "/",
  describeRoute({
    tags: ["Achievements (Admin)"],
    summary: "Create achievement",
    operationId: "createAchievement",
    security: [{ bearerAuth: [] }],
    responses: {
      [HttpStatusCodes.CREATED]: {
        description: "Created",
        content: { "application/json": { schema: resolver(s.detailResponseSchema) } },
      },
      [HttpStatusCodes.BAD_REQUEST]: {
        description: "Validation error",
        content: { "application/json": { schema: resolver(errorResponseSchema) } },
      },
      [HttpStatusCodes.UNPROCESSABLE_ENTITY]: {
        description: "Validation failed",
        content: { "application/json": { schema: resolver(errorResponseSchema) } },
      },
    },
  }),
  requireAuth(),
  requireRole("admin", "principal"),
  validator("json", s.insertSchema),
  handlers.createHandler,
);

export { router as achievementsRouter };
```

## 关键模式

1. **每个路由都要有 `describeRoute`**：记录 tags、summary、operationId、security、responses
2. **响应 schema 使用 `resolver()`**：把 Zod schema 转换成 OpenAPI JSON Schema
3. **输入使用 `validator()`**：用 Zod schema 校验 query、json、param 或 header
4. **使用具名状态码**：始终写 `HttpStatusCodes.OK`，不要写 `200`
5. **包含错误响应**：在 OpenAPI 规范中记录 400、401、403、404 响应
6. **导出时使用有语义的别名**：`export { router as achievementsRouter }`

## 参考

- https://github.com/rhinobase/hono-openapi
- https://github.com/w3cj/stoker
- https://hono.dev/docs/api/routing
