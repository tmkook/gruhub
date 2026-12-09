# 架构：模块化单体

## 为什么重要

组织良好的模块化单体能让功能代码自包含、强制清晰的依赖方向，并且让新增模块无需触碰既有模块。
模块结构直接决定了代码库随规模增长时的可维护性。

## 项目结构

```
src/
├── index.ts                # Bun.serve 入口 + OpenAPI spec 端点
├── app.ts                  # CORS、错误处理、路由挂载
├── env.ts                  # t3-env 校验
├── auth.ts                 # Better Auth 配置（社交登录、钩子、RBAC）
├── database/
│   ├── index.ts            # Drizzle client（pg 连接池）
│   └── schema/             # 按领域拆分的表
│       ├── auth-schema.ts
│       ├── content-schema.ts
│       ├── shared-enums.ts
│       └── index.ts        # 统一重新导出
├── library/                # 共享内核
│   ├── errors.ts           # 兼容 Stoker 的错误 helper
│   ├── pagination.ts       # 分页 schema + helper
│   ├── openapi.ts          # schema 合并（Hono + Better Auth）
│   └── upload.ts           # 文件上传
├── middlewares/
│   ├── auth.middleware.ts   # requireAuth()、requireRole()
│   └── error-handler.middleware.ts
├── services/               # 跨模块编排
└── modules/                # 功能垂直切分
    └── [module]/
        ├── [name].schema.ts
        ├── [name].service.ts
        ├── [name].index.ts
        └── __tests__/
```

## 模块文件约定

每个模块都以模块名作为前缀，遵循一致的命名模式：

| 文件 | 用途 |
|------|---------|
| `[name].schema.ts` | Zod schema（API 契约） |
| `[name].service.ts` | 纯业务逻辑、领域错误 |
| `[name].index.ts` | 路由 + handler（薄 HTTP 胶水），模块对外入口 |
| `__tests__/` | 与模块同目录的测试目录 |

模块只有单一入口面时，routes 与 handler 合并在 `[name].index.ts`；当出现多个入口面
（admin / merchant / gateway / open）时，再拆分为 `[face]-[name].routes.ts`，`index.ts` 作为 barrel 重导出。

## Admin/Public 路由分离

当一个模块同时需要带认证的 admin 路由和无需认证的 public 路由时，
把它们拆到不同文件：

```
modules/achievements/
├── achievements.routes.ts            # Admin（requireAuth + requireRole）
├── public-achievements.routes.ts     # Public（无认证）
├── achievements.handlers.ts
├── public-achievements.handlers.ts
└── achievements.index.ts             # 同时导出两个 router
```

```typescript
// 在 app.ts 中挂载
api.route("/admin/achievements", achievementsRouter);
api.route("/achievements", publicAchievementsRouter);
```

## 子模块（复杂领域）

对于包含多个相关资源的领域，嵌套子模块：

```
modules/environmental/
├── oil-collections.{schema,service,handlers,routes,index}.ts
├── waste-collections/
│   └── waste-collections.{schema,service,...}.ts
└── compost-activities/
    └── compost-activities.{schema,service,...}.ts
```

## 导入方向规则

导入依赖图严格单向：

```
Module A  ──NEVER──►  Module B internals
Module A  ──OK─────►  Module B .index.ts (re-exports)
Module A  ──OK─────►  library/*, database/*, middlewares/*, services/*
```

**原因：** 跨模块导入会产生隐藏耦合。当模块 A 直接导入模块 B 的
service 时，B 内部的变化可能破坏 A。`.index.ts` 这一边界强制
每个模块显式声明自己的公开 API。

## 参考

- https://hono.dev/docs/getting-started/basic
- https://hono.dev/docs/api/routing
