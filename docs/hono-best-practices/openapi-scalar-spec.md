# OpenAPI + Zod + Scalar 集成

## 为什么重要

自动生成、始终准确的 API 文档可以消除文档与实现脱节这一经典问题。`hono-openapi` + `zod` + `@scalar/hono-api-reference` 这套组合让这一切变得顺滑 —— 只需定义一次的 schema，同时作为运行时校验与文档来源使用。

## 技术栈概览

| 包 | 作用 |
|---------|------|
| `hono-openapi` | `describeRoute()`、`resolver()`、`validator()`、`openAPIRouteHandler()` |
| `zod` + `zod-openapi` | Schema 校验 + OpenAPI 元数据扩展 |
| `@scalar/hono-api-reference` | 交互式 API 文档 UI |
| `stoker` | OpenAPI 辅助函数、HTTP 状态码、错误 schema |
| `openapi-merge` | 合并 Hono 与 Better Auth 的 OpenAPI 规范（spec） |

## 生成并对外提供 OpenAPI 规范

**在规范中定义 `securitySchemes`** —— 路由会引用 `security: [{ bearerAuth: [] }]`，但该安全方案（security scheme）必须在 `components` 中声明：

```typescript
// src/index.ts
import { openAPIRouteHandler } from "hono-openapi";
import { app } from "./app";

app.get("/openapi.json", openAPIRouteHandler(app, {
  documentation: {
    openapi: "3.0.0",
    info: { title: "SDN Joglo 05 API", version: "1.0.0" },
    tags: [
      { name: "News (Admin)", description: "Admin news management" },
      { name: "News (Public)", description: "Public news endpoints" },
      { name: "Achievements (Admin)", description: "Admin achievement management" },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description: "Better Auth bearer token",
        },
        apiKeyCookie: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
          description: "Session cookie from Better Auth",
        },
      },
    },
  },
  excludeMethods: ["OPTIONS", "HEAD"],
}));
```

## 用 OpenAPI 元数据丰富 Schema

`hono-openapi` 默认使用普通的 Zod schema —— `resolver()` 会自动将它们转换为 JSON Schema。但如果想要更丰富的规范（示例、描述、具名 `$ref` 组件），就需要给 schema 添加 OpenAPI 元数据。根据你使用的 Zod 版本，有两种方案。

### 方案一：`zod-openapi/extend`（适用于 Zod v3 和 v4）

`zod-openapi` 包为所有 Zod schema 添加了一个 `.openapi()` 方法。这正是 `@hono/zod-openapi` 内部使用的机制 —— `hono-openapi` 之所以支持它，是因为 `resolver()` 能够识别这些扩展后的 schema。

```typescript
// 在应用入口处导入一次（副作用导入）
import "zod-openapi/extend";
import { z } from "zod";

// 字段级元数据（描述、示例）
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).openapi({
    description: "Page number",
    example: 1,
  }),
  limit: z.coerce.number().int().min(1).max(100).default(20).openapi({
    description: "Items per page (max 100)",
    example: 10,
  }),
  search: z.string().optional().openapi({
    description: "Search by title",
    example: "olympiad",
  }),
});

// 具名组件注册 -> 生成 $ref: "#/components/schemas/Achievement"
export const achievementSchema = z.object({
  id: z.string().uuid().openapi({ example: "550e8400-e29b-41d4-a716-446655440000" }),
  title: z.string().openapi({ example: "Math Olympiad Winner" }),
  type: z.enum(ACHIEVEMENT_TYPES),
}).openapi("Achievement");
```

**`.openapi()` 支持的选项：**

```typescript
z.string().openapi({
  description: "Human-readable description",
  example: "example value",
  deprecated: true,
  default: "fallback",
  format: "email",           // OpenAPI 格式提示
  externalDocs: { url: "https://..." },
});

// 注册为具名组件（顶层 .openapi() 传入字符串）
z.object({ ... }).openapi("SchemaName");
```

### 方案二：`.meta()`（仅适用于 Zod v4）

Zod v4 内置了 `.meta()` 方法。它无需任何额外导入即可使用，但功能没有那么丰富 —— 它传递的是任意元数据，`resolver()` 只有在识别出相应字段时才会将其纳入。

```typescript
import { z } from "zod";

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1).meta({
    description: "Page number",
    example: 1,
  }),
  search: z.string().optional().meta({
    description: "Search by title",
    example: "olympiad",
  }),
});

// 通过 meta id 注册具名组件
export const achievementSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  type: z.enum(ACHIEVEMENT_TYPES),
}).meta({ id: "Achievement" }); // 生成 $ref: "#/components/schemas/Achievement"
```

### 该选哪个？

| | `zod-openapi/extend` | `.meta()` |
|---|---|---|
| **Zod 版本** | v3 和 v4 | 仅 v4 |
| **额外依赖** | 需要 `zod-openapi` 包 | Zod 内置 |
| **功能覆盖** | 完整的 OpenAPI 元数据（`deprecated`、`format`、`externalDocs` 等） | 基础（`description`、`example`、`id`） |
| **具名组件** | `.openapi("Name")` —— 显式、清晰 | `.meta({ id: "Name" })` —— 可用但不够直观 |
| **推荐** | 用于需要丰富规范的线上 API | 用于快速原型或极简元数据 |

对于线上项目，优先使用 `zod-openapi/extend` —— 它提供完整的 OpenAPI 元数据词汇表，同时保留基于中间件的路由模式，这使得 `hono-openapi` 比 `@hono/zod-openapi` 更简单。

### 不使用任何元数据

如果你不需要示例或描述，普通 Zod schema 完全够用。`resolver()` 会自动将它们转换为 JSON Schema —— 只是你的规范里不会有额外的元数据：

```typescript
// 这仍会生成合法的 OpenAPI 规范，只是没有示例/描述
const schema = z.object({ name: z.string(), age: z.number() });
// resolver(schema) -> { type: "object", properties: { name: { type: "string" }, ... } }
```

## Scalar API Reference UI

```typescript
// src/app.ts
api.get(
  "/docs",
  Scalar({
    pageTitle: "SDN Joglo 05 API Docs",
    theme: "kepler",
    sources: [
      { url: "/openapi.json", title: "API" },
      { url: "/api/auth/open-api/generate-schema", title: "Auth" },
    ],
  }),
);
```

**Scalar 配置选项：**
```typescript
Scalar({
  pageTitle: string,
  theme: "kepler" | "saturn" | "mars" | "default" | "alternate" | "moon",
  sources: Array<{ url: string; title: string }>,
  // 多个数据源可用于合并 Hono 与 Better Auth 的 schema
})
```

## 合并 Hono 与 Better Auth 的 OpenAPI 规范

```typescript
// src/library/openapi.ts
import { merge, isErrorResult } from "openapi-merge";

export async function mergeOpenAPISchemas({ honoSchema, authSchema, serverUrl }) {
  const mergeResult = merge([
    { oas: honoSchema },
    { oas: addPathPrefix(authSchema, "/api/auth") },
  ]);

  if (isErrorResult(mergeResult)) throw new Error(`Merge failed: ${mergeResult.message}`);

  return { ...mergeResult.output, servers: [{ url: serverUrl }] };
}

// 端点：/openapi-merged.json（生产环境会缓存）
app.get("/openapi-merged.json", async (c) => {
  const honoSpec = await (await app.request("/openapi.json")).json();
  const authSpec = await auth.api.generateOpenAPISchema();
  const merged = await mergeOpenAPISchemas({
    honoSchema: honoSpec,
    authSchema: authSpec,
    serverUrl: env.BETTER_AUTH_URL,
  });
  return c.json(merged);
});
```

## 参考

- https://github.com/rhinobase/hono-openapi
- https://github.com/scalar/scalar
- https://www.npmjs.com/package/openapi-merge
