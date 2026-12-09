# 项目架构与目录分层

本文档定义系统的实施架构、目录结构、模块职责和数据流向。
业务流程、表结构定义和业务规则见 `system-overview.md`；编码规范见 `hono-best-practices/`。

---

## 一、进程模型

只有一个常驻进程（HTTP Server），批量/定时任务由外部调度器拉起**短生命周期**的命令进程，二者共享同一个 PostgreSQL：

```
           ┌──────────────────────────────────────────┐
           │           PostgreSQL (单库)              │
           └──────────────────▲───────────────────────┘
                              │
        ┌─────────────────────┴──────────────────────┐
        │                                            │
 HTTP Server 进程                     外部调度（crontab / CronJob）
 (Bun.serve, :3000)                    bun src/commands/<name>.ts
        │                                            │
 处理所有请求：                              跑完即退，无常驻调度进程：
 ├─ 管理后台 JSX SSR                          ├─ settlement 批量结算
 ├─ 商户后台 JSX SSR                          ├─ notify-retry 通知重试
 ├─ 商户对接 API                              ├─ stats-daily 日终统计
 ├─ 上游网关回调                              └─ cleanup 数据归档
 └─ Better Auth
```

调度声明（cron 表达式）不在代码中，由运维在系统 crontab / K8s CronJob 中声明。

### 为什么不用常驻调度进程

| 考量 | 说明 |
| --- | --- |
| 故障隔离 | 批量任务崩溃不影响 HTTP 服务，反之亦然 |
| 内存 | 批量结算加载大量数据，不挤占请求处理内存 |
| 自愈 | 服务重启不影响调度，cron 到点继续触发 |
| 可观测 | 每次执行是独立进程，日志与退出码可直接采集 |
| 并发 | 多机重复触发由命令内的 advisory lock + 条件更新保证幂等 |

---

## 二、入口面与路由前缀

HTTP Server 暴露六类入口：

| 前缀 | 认证方式 | 消费者 |
| --- | --- | --- |
| `/admin/*` | Better Auth session | 运营人员（浏览器） |
| `/merchant/*` | Better Auth session | 商户人员（浏览器） |
| `/api/payment/*` | app_key + HMAC-SHA256 | 商户系统（服务端） |
| `/api/gateway/*` | 上游网关签名 | 上游支付渠道 |
| `/api/auth/*` | Better Auth 内置 | 登录/注册/OAuth |
| `/healthz` | 无 | 健康检查 |

### 管理端 vs 对接端

| | 管理/商户后台 | 商户对接 API |
| --- | --- | --- |
| 消费者 | 运营人员 / 商户人员（浏览器） | 商户系统（服务端） |
| 认证方式 | Better Auth session cookie | app_key + HMAC 签名 |
| 技术形态 | JSX SSR 直连 DB，返回 HTML | JSON API，返回 application/json |
| 走 OpenAPI | 否（无开放文档） | 是（完整 OpenAPI spec） |
| 防重放 | session 级防重复提交 | timestamp 5 分钟窗口 + 商户幂等键 merchant_no |

---

## 三、目录结构

```
src/
├── index.ts                     # Web 入口：Bun.serve(app.fetch)
├── app.ts                       # 纯 Hono 组装：路由、错误处理、健康检查
├── auth.ts                      # Better Auth 配置（email+password、角色、merchant 绑定）
├── env.ts                       # 环境变量读取
├── styles/
│   ├── overrides.css            # 项目级样式（所有主题风格共用）
│   └── themes/*.css             # Basecoat style pack 入口（vega/nova/... → public/static/themes/*.css）
├── database/
│   ├── index.ts                 # Drizzle client (pg pool)
│   └── schema/                  # 领域拆分的表定义
│       ├── auth-schema.ts       # Better Auth：user, session, account, verification
│       ├── core-schema.ts       # settings, merchants, merchant_apps, merchant_wallets
│       ├── routing-schema.ts    # products, channels, gateways + 三个关联表
│       ├── orders-schema.ts     # orders, order_request_logs
│       ├── stats-schema.ts      # merchant_daily_stats, gateway_daily_stats
│       └── shared-enums.ts      # 所有枚举常量 + 派生类型
├── library/                     # 跨领域共享工具（纯函数，不依赖业务 module）
│   ├── errors.ts                # AppError 体系 + Stoker 兼容
│   ├── pagination.ts            # 分页 schema + helper
│   ├── openapi.ts               # OpenAPI spec 合并（Hono + Better Auth）
│   ├── precision.ts             # 金额精度工具（整数运算，bp 换算）
│   ├── random-ids.ts            # 订单号生成（时间戳 + 随机）
│   ├── ip-allowlist.ts          # IP 白名单校验（单 IP / CIDR）
│   └── signature.ts             # HMAC-SHA256 签名/验签（商户对接 + 回调）
├── middlewares/
│   ├── auth.middleware.ts       # requireAuth() + requireRole()（用于管理/商户后台）
│   ├── signature.middleware.ts  # 签名验证（用于商户对接 API）
│   └── error-handler.middleware.ts
├── gateways/                    # 🔑 网关适配器层（内部，不暴露路由）
│   ├── base-adapter.ts          # 统一接口定义
│   ├── factory.ts               # 根据 gateways.adapter_uri 加载实现
│   ├── types.ts                 # AdapterConfig / OrderResult 等类型
│   ├── signatures.ts            # 上游签名生成/验证（每家不同）
│   ├── [uri-code]/              # 按 adapter_uri 分目录
│   │   ├── index.ts             # 实现 base-adapter 接口
│   │   ├── request.ts           # HTTP 调用封装
│   │   └── parser.ts            # 响应解析
│   └── ...                      # 持续新增：stripe, alipay, paypal, ...
├── commands/                    # 可执行外壳（crontab 直接调用）
│   ├── settlement.ts            # 批量结算：导入 service → 调用 → 设置退出码
│   ├── notify-retry.ts          # 通知重试：未成功的商户通知按间隔重发
│   ├── expire-orders.ts         # 订单过期：超时未终态订单置 expired 并通知
│   ├── stats-daily.ts           # 日终统计：订单归集 → 商户/网关日统计
│   └── cleanup.ts               # 数据归档：超保留期数据硬删除
├── services/                    # 跨 module 编排层（纯逻辑，可被 commands 和 modules 共同调用）
│   ├── settlement.service.ts    # 结算聚合 + 钱包入账
│   ├── routing.service.ts       # 三级路由匹配 + 适配器调用（被 modules/orders 调用）
│   ├── notify.service.ts        # 商户通知：签名、发送、日志、重试
│   ├── expiry.service.ts        # 订单过期：超时未终态订单归档
│   ├── stats.service.ts         # 日终统计：多级汇总 + 网关汇总
│   ├── cleanup.service.ts       # 数据归档：按保留期分批删除
│   ├── portal.service.ts        # 管理/商户后台只读查询
│   └── merchant.service.ts      # 额度校验 + 费率计算
├── modules/                     # 业务垂直模块（HTTP 面向层）
│   ├── admin/                   # 管理后台入口（/admin）：订单/商户/网关/统计，写操作仅 admin
│   ├── merchant/                # 商户后台入口（/merchant）：概览/订单/钱包，按 merchant_id 隔离
│   ├── orders/                  # 订单 CRUD + 状态管理
│   ├── merchants/               # 商户信息 + 应用管理
│   ├── routing-config/          # 产品/通道/网关/关联表的配置管理
│   ├── wallets/                 # 钱包余额查看 + 流水查询
│   └── stats/                   # 统计报表查询
└── views/                       # 🔑 JSX 组件（管理/商户后台专用，不走 OpenAPI）
    ├── layouts/                 # 布局骨架（sidebar, header）
    ├── admin/                   # /admin 路由下的管理后台页面
    │   ├── merchants/
    │   ├── orders/
    │   ├── routing/
    │   ├── gateways/
    │   └── stats/
    └── merchant/                # /merchant 路由下的商户管理页面
        ├── overview/
        ├── orders/
        └── wallet/
```

---

## 四、模块内部约定

### modules/ 业务模块（暴露路由）

每个 module 遵循 hono-best-practices 的文件约定：

```
modules/orders/
├── orders.schema.ts               # Zod 契约（请求/响应）
├── orders.service.ts             # 纯业务逻辑（不依赖 HTTP Context）
├── orders.index.ts               # 路由 + handler（薄 HTTP 胶水），模块对外入口
└── __tests__/
```

当模块有多个入口面（商户对接 open / 上游回调 gateway / 管理后台 admin / 商户后台 merchant）时，
再把路由按面拆成 `[face]-[name].routes.ts`，`index.ts` 仅作为 barrel 重导出：

```
modules/orders/
├── orders.schema.ts
├── orders.service.ts
├── open-orders.routes.ts          # 商户对接 API（/api/payment/orders）
├── gateway-orders.routes.ts       # 上游网关回调（/api/gateway/orders）
├── orders.routes.ts               # 管理后台路由（返回 JSX 或 JSON）
├── merchant-orders.routes.ts      # 商户管理路由
├── orders.index.ts                # 重导出各 router
└── __tests__/
```

### views/ JSX 组件（管理/商户后台）

```
views/admin/orders/list.tsx        # 订单列表页（SSR）
views/admin/orders/detail.tsx      # 订单详情页
views/admin/orders/row.tsx         # 列表中单行（可局部更新 htmx）
views/admin/layout.tsx             # 整体骨架
```

handler 直接返回 JSX：

```typescript
// modules/orders/orders.routes.ts
import { html } from "hono/html";
import { OrdersList } from "../../views/admin/orders/list";

export const adminListHandler = async (c: AuthContext) => {
  const query = c.req.valid("query");
  const { items, pagination } = await ordersService.list(query);
  return c.render(<OrdersList items={items} pagination={pagination} />, {
    title: "订单管理",
  });
};
```

### gateways/ 适配器（内部，不暴露路由）

```typescript
// gateways/base-adapter.ts — 统一接口
export interface GatewayAdapter {
  /** 适配器 URI，如 "stripe-v3" */
  readonly uri: string;

  /** 初始化时调用，传入 gateway 的 adapter_config */
  init(config: AdapterConfig): Promise<void>;

  /** 代收下单：返回支付链接 */
  createPayin(params: PayinParams): Promise<PayinResult>;

  /** 代付下单：返回网关订单号 */
  createPayout(params: PayoutParams): Promise<PayoutResult>;

  /** 主动查单 */
  query(params: QueryParams): Promise<QueryResult>;

  /** 退款（部分网关不支持） */
  refund(params: RefundParams): Promise<RefundResult>;

  /** 解析上游回调报文 */
  parseCallback(raw: string, headers: Record<string, string>): CallbackEvent;
}

// gateways/factory.ts — 动态加载
const adapters = new Map<string, () => GatewayAdapter>();

adapters.set("stripe-v3", () => new StripeAdapter());
adapters.set("alipay", () => new AlipayAdapter());

export function loadAdapter(uri: string): GatewayAdapter {
  const factory = adapters.get(uri);
  if (!factory) throw new UnsupportedAdapterError(uri);
  return factory();
}
```

### commands/ 命令

```
commands/[name].ts        # 极薄的可执行外壳
├── 导入对应 Service
├── 调用一个方法
└── 按结果设置 process.exit 状态码
```

- **不包含** cron 表达式、不启动服务器、不做业务判断
- 应用配置统一走 `src/env.ts`；命令专属参数（如 `SETTLEMENT_BATCH_SIZE`）可由命令自行读取
- 业务逻辑一律留在 `*.service.ts`，与 Handler 的「HTTP 外壳」对称
- 调度：cron 表达式不进代码，由运维在系统 crontab / K8s CronJob 中声明
- 并发：命令调用的 service 内部用 `pg_advisory_lock`，重复触发安全

```bash
# 系统 crontab 示例
0 * * * * cd /app && bun src/commands/settlement.ts >> /var/log/gateway/settlement.log 2>&1
* * * * * cd /app && bun src/commands/expire-orders.ts >> /var/log/gateway/expire.log 2>&1
```

---

## 五、数据流向

### 代收请求

```
商户系统（外部）
  │ POST /api/payment/orders
  │ Headers: X-App-Id, X-Timestamp, X-Signature
  │ Body: { product_code, amount, currency, ... }
  ▼
signature.middleware                 ← 验签 + 时间戳窗口校验
  │
  ▼
modules/orders/open-orders.routes.ts
  │ validator("json", payinCreateSchema)
  │ handler: openPayinHandler
  ▼
orders.service.createPayin()         ← 计算费率 + 写 orders (status=pending)
  │                                   merchant_no 唯一约束判重，重复抛 OrderDuplicateError
  │
  ▼
routing.service.match()              ← 产品→通道→网关 三级匹配
  │
  ▼
gateways/factory.load(adapter_uri)   ← 动态加载适配器
  │
  ▼
gateways/[uri].createPayin()         ← HTTP 调用上游
  │
  ▼
orders.service.markProcessing()      ← orders.pay_status → processing
  │
  ▼
返回商户 { order_no, pay_url }
```

### 上游回调

```
上游网关
  │ POST /api/gateway/orders
  │ Body: { order_no, status, amount, ... }
  │ Header: X-Gateway-Signature（签名规则由各适配器自定义）
  ▼
modules/orders/gateway-orders.routes.ts
  │ handler: 读取原始报文 → ordersService.handleCallback()
  ▼
orders.service.handleCallback()      ← 按 order_no 定位订单与网关
  │
  ▼
routing.service.parseCallback()
  │
  ▼
gateways/[uri].parseCallback()       ← 验签 + 解析成统一的 CallbackEvent
  │
  ▼
orders.service.handleCallback()      ← 状态机校验 + 条件更新（重复回调幂等）
  │   终态 → settlement_status=pending
  │   每次回调 → order_request_logs（log_type=callback）
  ▼
notify.service.notify()              ← 异步通知商户（HMAC 签名）
  │   失败 → commands/notify-retry.ts 按间隔重试
```

> mock 适配器验签规则：`X-Gateway-Signature = HMAC-SHA256(rawBody, "mock-callback-secret")`，
> 可通过网关 `adapter_config.callbackSecret` 覆盖，便于本地联调。

### 定时批量结算

```
crontab / CronJob
  │ bun src/commands/settlement.ts
  ▼
commands/settlement.ts               ← 极薄外壳：调 service + 退出码
  │
  ▼
settlement.service.execute()         ← services/settlement.service.ts
  │   SELECT ... FOR UPDATE SKIP LOCKED WHERE settlement_status='pending'
  │   UPDATE orders SET settlement_status='success' WHERE ... AND status='pending'
  │   GROUP BY merchant_id, currency
  │
  ▼
settlement.service.applyWallets()     ← 按 merchant+currency 聚合入账
  │   UPDATE wallets SET balance += net, version = version + 1
  │   INSERT ledgers
  │
  ▼
更新 orders.settlement_at
```

---

## 六、导入方向规则

| 源层 | 可依赖 | 禁止依赖 |
| --- | --- | --- |
| `library/*` | （无依赖，纯函数） | 所有业务层 |
| `database/*` | （Drizzle client） | 所有业务层 |
| `env`（`#env`） | （纯配置读取，无依赖） | 所有业务层 |
| `middlewares/*` | `library/*` | modules, services, commands, gateways |
| `services/*` | library, database, gateways | modules, commands, middlewares |
| `gateways/*` | library, database | modules, services, commands, middlewares |
| `commands/*` | library, database, services | modules, middlewares, gateways |
| `modules/*` | library, database, services | commands, gateways |

**核心原则**：`library/`、`database/`、`env` 是公共层，不能依赖任何业务代码；`modules/` 是顶层，只消费 services；`commands/` 与 `gateways/` 同层、互不感知；modules **不得直接 import gateways**，适配器调用统一经 `services` 转发；跨 module 调用由调用方开事务。

---

## 七、Role 与权限体系

| Role | 认证方式 | 可访问路径 |
| --- | --- | --- |
| admin | Better Auth session | `/admin/*` 全部管理功能（内置超级角色，始终拥有全部权限） |
| operator | Better Auth session | `/admin/*` 按 `role_permissions` 授予的权限访问 |
| finance | Better Auth session | `/admin/*` 按 `role_permissions` 授予的权限访问 |
| 自定义角色 | Better Auth session | 后台创建的非 merchant 角色，按 `role_permissions` 授权 |
| merchant | Better Auth session | `/merchant/*` 仅自己商户的数据 |
| merchant-app | app_key + HMAC | `/api/payment/*` 商户对接 API |
| gateway | 上游签名 | `/api/gateway/*` 回调 |

admin/operator/finance/自定义角色/merchant 共享 Better Auth session：

- 管理端路由使用 `requirePermission(code)` 校验权限点，权限来自 `role_permissions`；
- 内置 `admin` 角色绕过权限矩阵，避免误配置导致后台锁死；
- 角色、权限点与授权关系分别存于 `roles`、`permissions`、`role_permissions`；
- merchant-app 与 gateway 走独立认证中间件。

---

## 八、各模块职责映射

| system-overview.md 实体 | 目录归属 | 说明 |
| --- | --- | --- |
| merchants + merchant_apps | `modules/merchants/` + `database/core-schema.ts` | |
| merchant_wallets + ledgers | `modules/wallets/` + `services/settlement.service.ts` | 入账逻辑在 service，查询在 module |
| products / channels / gateways + 关联 | `modules/routing-config/` + `services/routing.service.ts` | 配置 CRUD 和路由匹配分离 |
| orders | `modules/orders/` | 包含建单（open）、回调（gateway）、管理/商户查看 |
| order_request_logs | `modules/orders/` | 回调/通知日志随订单模块管理 |
| settings | `services/merchant.service.ts` 读取 | 简单配置，不需要独立 module |
| merchant_daily_stats + gateway_daily_stats | `modules/stats/` + `commands/stats-daily.ts` | 写入在 command，查询在 module |
| gateways 适配器 | `gateways/` | 动态加载，被 routing.service 调用 |
| 签名工具 | `library/signature.ts` + `middlewares/signature.middleware.ts` | 通用，对接和回调都用 |
| 结算 | `commands/settlement.ts` + `services/settlement.service.ts` | 核心逻辑在 service，command 只是封装，cron 触发 |

---

## 九、技术栈

版本基线为 **2026-12 最新稳定版**，实际以 `package.json` 锁定为准；升级大版本前先读官方迁移指南。

| 层 | 技术 | 版本 |
| --- | --- | --- |
| Runtime | Bun | 1.4 |
| Language | TypeScript | 7.0 |
| Framework | Hono | 5.0（ESM only） |
| DB | PostgreSQL | 19 |
| ORM | Drizzle ORM + drizzle-zod | 0.45（1.0 仍为 RC） |
| Validation | Zod | 4.6 |
| Auth | Better Auth | 1.7（1.8 仍为 beta） |
| Tests | Bun test runner | — |

运维组件：日志用 pino，指标用 Prometheus / OpenTelemetry（监控 command 运行、网关成功率与延迟）。

---

## 十、数据库迁移约定（上线前）

上线前表结构仍在快速调整，**只维护一个迁移文件**：

- 唯一文件：`drizzle/0000_init.sql`，由 `bunx drizzle-kit generate --name init` 生成
- 修改 schema 后：删除 `drizzle/` 下的 SQL 与 `meta/`，重新生成单文件，并重建开发库后再 `migrate`
- **禁止新增** `0001_xxx.sql` 之类的追加迁移
- 上线后切换为增量迁移：每次变更生成新的 `NNNN_xxx.sql`，不再合并

原因：单文件便于 review 与从零重建；上线后需要可追溯的增量变更记录。
