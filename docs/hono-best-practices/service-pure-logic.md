# Service 层：纯业务逻辑

## 为什么重要

Service 承载核心业务逻辑。让它们不掺杂 HTTP 概念（`Context`、状态码、headers），
才能被独立测试，也才能被 commands、CLI 脚本或其他 service 复用。

## 错误写法

```typescript
// ❌ 依赖 Hono Context 的 Service
import type { Context } from "hono";

export const achievementsService = {
  delete: async (c: Context) => {
    const id = c.req.param("id");  // ❌ 在 service 里做 HTTP 提取
    const existing = await db.query.achievements.findFirst({ where: eq(achievements.id, id) });
    if (!existing) {
      return c.json({ error: "Not found" }, 404);  // ❌ 在 service 里构造 HTTP 响应
    }
    await db.delete(achievements).where(eq(achievements.id, id));
    return c.json({ success: true }, 200);
  },
};
```

**问题：**
- 无法从 CLI 脚本或 commands 调用这个 service
- 不做整个 Hono Context 的 mock 就无法做单元测试
- 业务逻辑和 HTTP 响应格式化混在一起

## 正确写法

```typescript
// src/modules/achievements/achievements.service.ts
import { db } from "#database";
import { achievements } from "#database/schema/content-schema";
import { eq, and, ilike, desc, sql } from "drizzle-orm";

// 领域错误（不是 HTTP 错误）
export class AchievementNotFoundError extends Error {
  constructor() { super("Achievement not found"); this.name = "AchievementNotFoundError"; }
}

export const achievementsService = {
  listAll: async (query: ListQuery) => {
    const { page, limit, type, search } = query;
    const offset = (page - 1) * limit;
    const conditions = [];
    if (type) conditions.push(eq(achievements.type, type));
    if (search) conditions.push(ilike(achievements.title, `%${search}%`));
    const where = conditions.length > 0 ? and(...conditions) : undefined;

    const [totalResult, results] = await Promise.all([
      db.select({ count: sql<number>`count(*)` }).from(achievements).where(where),
      db.query.achievements.findMany({
        where,
        with: { images: true },
        limit,
        offset,
        orderBy: [desc(achievements.createdAt)],
      }),
    ]);

    return {
      total: Number(totalResult[0]?.count ?? 0),
      page,
      limit,
      totalPages: Math.ceil(Number(totalResult[0]?.count ?? 0) / limit),
      items: results,
    };
  },

  getById: async (id: string) => {
    const result = await db.query.achievements.findFirst({
      where: eq(achievements.id, id),
      with: { images: true },
    });
    return result ?? null;
  },

  create: async (data: InsertAchievement) => {
    const { studentIds, ...achievementData } = data;
    return await db.transaction(async (tx) => {
      const [created] = await tx.insert(achievements).values(achievementData).returning();
      return created.id;
    });
  },

  delete: async (id: string) => {
    const existing = await db.query.achievements.findFirst({
      where: eq(achievements.id, id),
    });
    if (!existing) throw new AchievementNotFoundError();
    await db.delete(achievements).where(eq(achievements.id, id));
    return { success: true, message: "Deleted" };
  },
};
```

## 关键模式

1. **只接收基础类型**：Service 接收 `string`、`number`、有类型的 DTO —— 绝不接收 `Context`
2. **领域错误**：抛出有名字的错误类（`AchievementNotFoundError`），而不是 HTTP 错误
3. **并行查询**：相互独立的查询（计数 + 数据）用 `Promise.all` 并行执行
4. **事务**：多次写入必须原子完成时使用 `db.transaction()`
5. **返回数据**：只返回结果，由 handler 决定 HTTP 响应的形态

## 参考

- https://orm.drizzle.team/docs/rqb
- https://orm.drizzle.team/docs/transactions
