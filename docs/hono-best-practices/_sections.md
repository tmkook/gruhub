# 参考文档分组（Sections）

本文件按分类与优先级列出所有参考文档。

## 1. 架构与模块（CRITICAL）

项目结构、模块组织与导入规则 —— 让代码库保持可维护。

| 文件 | 主题 |
|------|-------|
| `architecture-modular-monolith.md` | 模块化单体结构、模块模式、Admin/Public 分离、子模块、跨模块通信 |
| `naming-conventions.md` | TypeScript 命名（类型/枚举/函数）、请求/响应 schema 命名、**校验分层（格式 → routes，准入 → 中间件，业务规则 → service）**、service 领域动词、handler scope 前缀、领域错误分类体系、文件命名、反模式 |

## 2. Schema 层（CRITICAL）

通过 `drizzle-zod` 从 Drizzle 表定义派生 Zod API schema。

| 文件 | 主题 |
|------|-------|
| `schema-drizzle-zod.md` | `createInsertSchema`/`createSelectSchema`、`.omit()`、`.extend()`、query/param/response schema、类型推导 |

## 3. Service 层（HIGH）

不接触任何 HTTP 概念的纯业务逻辑。

| 文件 | 主题 |
|------|-------|
| `service-pure-logic.md` | Service 模式、领域错误、事务处理、用 `Promise.all` 并行查询 |

## 4. Handler 层（HIGH）

Routes 与 services 之间的薄 HTTP 胶水层。

| 文件 | 主题 |
|------|-------|
| `handler-http-glue.md` | Handler 类型化、`c.req.valid()`、领域错误到 HTTP 错误的映射 |

## 5. Routes 与 OpenAPI（HIGH）

使用 hono-openapi 做校验与文档生成的路由定义。

| 文件 | 主题 |
|------|-------|
| `routes-hono-openapi.md` | `describeRoute`、`resolver`、`validator`、中间件链顺序、路由定义模式 |

## 6. 错误处理（HIGH）

Stoker 集成与自定义错误分层。

| 文件 | 主题 |
|------|-------|
| `error-stoker-apperror.md` | Stoker `notFound`/`onError`、`AppError` 分层、`ValidationError.fromZod()`、错误流转、`errorResponseSchema` |

## 7. OpenAPI 与 Scalar（MEDIUM）

OpenAPI spec 生成、schema 元数据、可交互 API 文档。

| 文件 | 主题 |
|------|-------|
| `openapi-scalar-spec.md` | `openAPIRouteHandler`、`securitySchemes`、`.meta()`（Zod v4）、Scalar UI、与 Better Auth 的 spec 合并 |

## 8. Better Auth（MEDIUM）

认证、授权、第三方登录、RBAC、钩子与中间件。

| 文件 | 主题 |
|------|-------|
| `auth-better-auth.md` | 核心配置、Google OAuth、自定义字段、admin 插件、基于 `createAccessControl` 的 RBAC、session 管理、数据库钩子、认证中间件、应用挂载 |

## 9. 分页（MEDIUM）

可复用的分页 schema 与 helper。

| 文件 | 主题 |
|------|-------|
| `pagination-helpers.md` | `paginationQuerySchema`、`paginationMetaSchema`、`createPaginatedResponseSchema`、offset/meta helper |

## 10. 测试（MEDIUM）

基于 Bun test runner 的 TDD、mock 模式与集成测试。

| 文件 | 主题 |
|------|-------|
| `testing-bun-tdd.md` | 红-绿-重构、`app.request()` 路由测试、`mock.module()`、service 测试、schema 测试、带事务回滚的集成测试、共享 helper |

## 11. 任务与调度（HIGH）

后台任务模式。任务运行在 Hono 请求生命周期之外 —— 批处理、重试、清理、定时作业。

| 文件 | 主题 |
|------|-------|
| `commands-scheduling.md` | commands + crontab：命令外壳约定、调度声明、咨询锁、抢占与批处理、检查点、超时、退出码、可观测性、反模式 |
