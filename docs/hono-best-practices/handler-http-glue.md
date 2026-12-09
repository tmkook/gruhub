# Handler 层：薄 HTTP 胶水

## 为什么重要

Handler 是 HTTP 与业务逻辑之间的桥梁。它应当保持精简 —— 取出已校验的输入、调用 service、
把领域错误映射为 HTTP 错误、返回响应。只要 handler 里出现业务逻辑，就说明它该挪到 service 层。

## 错误写法

```typescript
// ❌ 在 handler 里写业务逻辑
export const createHandler = async (c: Context) => {
  const body = await c.req.json();
  // ❌ 校验逻辑应放在 schema/validator 中
  if (!body.title || body.title.length < 3) {
    return c.json({ error: "Title too short" }, 400);
  }
  // ❌ DB 查询应放在 service 中
  const [created] = await db.insert(achievements).values(body).returning();
  return c.json(created, 201);
};
```

## 正确写法

```typescript
// src/modules/achievements/achievements.handlers.ts
import type { Context } from "hono";
import type { AuthContext } from "../../middlewares/auth.middleware"; // 上下文契约由认证中间件（defineMiddleware）声明
import { achievementsService, AchievementNotFoundError } from "./achievements.service";
import { NotFoundError, ValidationError } from "#library/errors";

export const listHandler = async (
  c: Context<AuthContext, string, { in: { query: ListQuery }; out: { query: ListQuery } }>,
) => {
  const query = c.req.valid("query");
  return c.json(await achievementsService.listAll(query), 200);
};

export const createHandler = async (
  c: Context<AuthContext, string, { in: { json: InsertAchievement }; out: { json: InsertAchievement } }>,
) => {
  const body = c.req.valid("json");
  try {
    const id = await achievementsService.create(body);
    return c.json(await achievementsService.getById(id), 201);
  } catch (e: unknown) {
    if (e instanceof AcademicYearNotFoundError) throw new ValidationError("Invalid academic year");
    throw e;
  }
};
```

## 关键模式

1. **使用 `c.req.valid()`**：始终从已校验的输入取值，绝不直接用 `c.req.json()`
2. **为 context 标注类型**：带上 `{ in: { ... }; out: { ... } }` 泛型来表达校验后的类型
3. **捕获领域错误**：把 service 层错误映射为 `AppError` 子类
4. **未知错误原样抛出**：让全局错误处理器处理意外异常
5. **保持精简**：如果 handler 超过约 15 行，逻辑多半该放进 service

## 参考

- https://hono.dev/docs/api/context
- https://hono.dev/docs/api/request
