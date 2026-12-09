# 分页

## 为什么重要

所有列表端点采用一致的分页方式，能让 API 对前端调用方可预期。
可复用的 schema 和 helper 可避免每个模块各自造一套分页、字段名略有差异或出现差一错误（off-by-one）。

## 分页 Schema

```typescript
// src/library/pagination.ts
import { z } from "zod";

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  sortBy: z.string().optional(),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export const paginationMetaSchema = z.object({
  page: z.number(),
  limit: z.number(),
  total: z.number(),
  totalPages: z.number(),
  hasNext: z.boolean(),
  hasPrev: z.boolean(),
});
```

## 通用分页响应

```typescript
export function createPaginatedResponseSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    data: z.array(itemSchema),
    pagination: paginationMetaSchema,
  });
}
```

## Helper

```typescript
export function getOffset(page: number, limit: number) {
  return (page - 1) * limit;
}

export function calculatePaginationMeta(
  total: number,
  { page, limit }: { page: number; limit: number },
) {
  const totalPages = Math.ceil(total / limit);
  return {
    page,
    limit,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}
```

## 在 Service 中使用

```typescript
const offset = getOffset(query.page, query.limit);
const [totalResult, items] = await Promise.all([
  db.select({ count: sql<number>`count(*)` }).from(table).where(where),
  db.query.table.findMany({ where, limit: query.limit, offset }),
]);
const meta = calculatePaginationMeta(Number(totalResult[0]?.count ?? 0), query);
return { ...meta, items };
```

## 参考

- https://hono.dev/docs/api/request#valid
