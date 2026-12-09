# Schema 层：drizzle-zod 派生

## 为什么重要

通过 `drizzle-zod` 从 Drizzle 表定义派生 Zod schema，可以确保 API 校验与数据库 schema
始终保持同步。手写一份镜像 DB 列的 Zod schema 会导致漂移——Drizzle 里改了列名，
Zod schema 不会报错，直到运行时才暴露。

## 错误写法

```typescript
// ❌ 手写 schema，重复了 DB 列定义
const insertSchema = z.object({
  title: z.string(),
  type: z.enum(["academic", "sports", "arts"]),
  isPublished: z.boolean(),
  createdAt: z.date(),  // ❌ z.date() 不会序列化成 ISO 字符串
});
```

**问题：**
- 列变更时 schema 会与 DB 定义漂移
- `z.date()` 产出 `Date` 对象而不是 ISO 字符串——破坏 JSON 序列化
- 枚举值被重复定义，而不是从唯一真相源派生

## 正确写法

### DB Schema（持久化）

```typescript
// src/database/schema/content-schema.ts
export const ACHIEVEMENT_TYPES = ["academic", "sports", "arts"] as const;

export const achievements = pgTable("achievements", {
  id: uuid("id").primaryKey().defaultRandom(),
  title: text("title").notNull(),
  type: text("type", { enum: ACHIEVEMENT_TYPES }).notNull(),
  isPublished: boolean("is_published").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
```

### Zod Schema（API 契约）

```typescript
// src/modules/achievements/achievements.schema.ts
import { createInsertSchema, createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import { achievements, ACHIEVEMENT_TYPES } from "#database/schema/content-schema";

// 时间戳必须始终用 z.iso.datetime() 覆盖
export const selectSchema = createSelectSchema(achievements, {
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

const baseInsertSchema = createInsertSchema(achievements, {
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).omit({ id: true, createdAt: true, updatedAt: true });

export const insertSchema = baseInsertSchema.extend({
  title: z.string().min(3).max(255),
  type: z.enum(ACHIEVEMENT_TYPES),
  studentIds: z.array(z.string().uuid()).optional(),
});

export const updateSchema = insertSchema.partial();
```

### Query、Param 与 Response Schema

```typescript
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  type: z.enum(ACHIEVEMENT_TYPES).optional(),
  search: z.string().optional(),
});

export const idParamSchema = z.object({ id: z.string().uuid("Invalid ID") });

export const detailResponseSchema = selectSchema.extend({
  images: z.array(imageSchema),
  students: z.array(studentSchema),
});

export const listResponseSchema = z.object({
  total: z.number(),
  page: z.number(),
  limit: z.number(),
  totalPages: z.number(),
  items: z.array(detailResponseSchema),
});
```

### 类型导出

```typescript
// 始终从 Zod 推导，绝不手写
export type InsertAchievement = z.infer<typeof insertSchema>;
export type ListQuery = z.infer<typeof listQuerySchema>;
```

## 关键规则

1. **派生，不要重复**：用 `drizzle-zod` 的 `createInsertSchema` / `createSelectSchema`
2. **覆盖时间戳**：始终用 `z.iso.datetime()`，绝不用 `z.date()`
3. **剔除服务端管理的字段**：`.omit({ id: true, createdAt: true, updatedAt: true })`
4. **按 API 需要扩展**：`.extend()` 添加 DB 中不存在的字段（例如 `studentIds`）
5. **类型从 Zod 推导**：`z.infer<typeof schema>`，绝不手写 interface

## 参考

- https://orm.drizzle.team/docs/zod
- https://zod.dev
