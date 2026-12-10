# 代码命名与接口契约规范

统一命名与契约约定，减少歧义、加快评审、让 IDE 补全可预测。本文覆盖：
TypeScript 命名规则、请求/响应 schema 形状、校验分层、Service 方法命名、错误体系、文件命名。

> 原则：**一致性优先于个人偏好**。同一种概念全项目只能有一种写法，即使另一写法更短或更"好看"。

---

## 一、速查表

| 对象 | 规则 | 示例 |
| --- | --- | --- |
| 类型 / 接口 | PascalCase，名词或名词短语 | `CreateOrderInput`、`WalletLedger` |
| 枚举类型 | PascalCase | `PayStatus`、`SettlementStatus` |
| 枚举键 / 值 | 键 UPPER_SNAKE；值 snake_case 小写 | `PAY_STATUS.PAID` → `"paid"` |
| 函数 / 变量 | camelCase，动词开头 | `createPayin`、`netAmount` |
| 常量 / 配置 | UPPER_SNAKE_CASE | `MAX_RETRY_COUNT`、`DEFAULT_BATCH_SIZE` |
| 私有成员 | `_camelCase` | `_findGateway()` |
| 文件名 | kebab-case | `orders.service.ts`、`base-adapter.ts` |
| Zod schema | camelCase + `Schema` 后缀 | `listQuerySchema`、`payinCreateSchema` |
| Service 方法 | 领域动词 + 名词 | `createPayin()`、`markPaid()` |
| 领域错误 | 名词 + `Error` 后缀 | `OrderNotFoundError` |
| Handler | 作用域 + 动词 + 资源 | `openPayinHandler`、`adminListHandler` |
| 数据库列 / Drizzle 属性 | snake_case（与接口 JSON 同名） | `merchant_no`、`settlement_amount` |

---

## 二、TypeScript 命名

### 类型与接口

```typescript
// ✅ PascalCase，名词或名词短语
interface GatewayAdapter { ... }
type SettlementResult = { ... };

// ✅ 入参类型：Input / Params 结尾，字段与 Zod 契约一致（snake_case）
type CreatePayinParams = {
  merchant_id: number;
  product_code: string;
  amount: number;
  currency: string;
};

// ✅ 更推荐：直接从 schema 推导，避免手写一份重复定义
type CreatePayinInput = z.infer<typeof payinCreateSchema>;

// ✅ 出参类型：Result / Response / Item 结尾
type PayinResult = {
  orderNo: string;
  payUrl: string;
};

// ❌ 避免模糊命名
interface Data { ... }           // 过于宽泛
type PayinInfo = { ... }         // "Info" 含义不清
type GetPayinOutput = { ... }    // "Get" 是动词，Output 冗余
```

### 枚举：用 `as const` 对象，不用 `enum`

```typescript
// ✅ 推荐：as const 对象（可遍历、可 tree-shake、与 DB 字符串值一致）
export const PAY_STATUS = {
  PENDING: "pending",
  PROCESSING: "processing",
  PAID: "paid",
  FAILED: "failed",
  RETURNED: "returned",
  REFUNDED: "refunded",
  REVERSED: "reversed",
  EXPIRED: "expired",
} as const;

export type PayStatus = typeof PAY_STATUS[keyof typeof PAY_STATUS];

// ✅ 使用：直接比较字符串，不要 .value
if (order.pay_status === PAY_STATUS.PAID) { ... }
```

> 不用 TS `enum`：它生成运行时代码，且与 Drizzle 的 `varchar` 列、Zod 的 `z.enum` 需要重复定义。

### 函数

```typescript
// ✅ 动词开头，用领域语言
const createPayin = async (params: CreatePayinParams) => { ... };
const matchRoute = (productCode: string) => { ... };
const settleMerchant = async (merchantId: number) => { ... };
const isTerminalStatus = (status: PayStatus) => { ... };

// ✅ 布尔函数以 is / has / can / should 开头
const canRetry = (order: Order) => { ... };
const hasEnoughBalance = (wallet: Wallet, amount: number) => { ... };

// ❌ 避免
const handleOrder = () => { ... }       // 太模糊
const processData = () => { ... }       // 语义不清
const doSettle = () => { ... }          // "do" 不是动词
```

### 变量与字段后缀（领域约定）

金额和费率的单位错误是支付系统最常见的事故来源，**用后缀固定单位**：

| 后缀 | 单位 / 类型 | 示例 |
| --- | --- | --- |
| `_amount` / `Amount` | **分**（整数） | `fee_amount`、`settlementAmount` |
| `_rate` / `Rate` | **bp**（1bp = 0.01%） | `fee_rate`、`costRate` |
| `_count` / `Count` | 次数 | `notify_count`、`successCount` |
| `_at` / `At` | `timestamptz` | `paid_at`、`createdAt` |
| `_no` / `No` | 业务单号字符串 | `order_no`、`merchant_no` |
| `_id` / `Id` | 主键 / 外键 | `merchant_id`、`gatewayId` |

```typescript
// ❌ 单位不明 —— 分？元？bp？
const fee = 100;
const rate = 0.01;

// ✅ 单位写进名字
const feeAmount = 100;      // 1.00 元
const feeRateBp = 100;      // 1%
```

---

## 三、请求 Schema 命名

每个接口都有对应的 Zod schema，按 **作用域 + 动词 + 形状** 命名：

```typescript
// Body schema
export const payinCreateSchema = z.object({ ... });
export const payoutCreateSchema = z.object({ ... });
export const callbackParseSchema = z.object({ ... });

// Query schema
export const listQuerySchema = z.object({ ... });        // 模块默认列表
export const merchantOrdersQuerySchema = z.object({ ... });

// Path param schema
export const idParamSchema = z.object({ id: z.string().uuid() });
export const orderNoParamSchema = z.object({ orderNo: z.string() });

// Response schema
export const detailResponseSchema = selectSchema.extend({ ... });
export const listResponseSchema = z.object({
  total: z.number(),
  page: z.number(),
  limit: z.number(),
  items: z.array(detailResponseSchema),
});
```

### 形状约定

```typescript
// ✅ 写入类：字段全部 snake_case，与接口契约一致
export const payinCreateSchema = z.object({
  merchant_no: z.string().max(64),
  product_code: z.string().max(64),
  amount: z.number().int().positive(),
  currency: z.string().length(3),
  notify_url: z.string().url().optional(),
});

// ✅ 查询类：分页字段固定为 page / limit
export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  pay_status: z.string().optional(),
  direction: z.string().optional(),
});

// ❌ 分页字段命名不一致
export const badQuerySchema = z.object({
  p: z.number(),          // 应为 page
  size: z.number(),       // 应为 limit
  status: z.string(),     // 应为 pay_status（与订单字段同名）
});
```

---

## 四、响应结构

所有 `/api/payment/*` 接口返回统一信封。

### 成功

```typescript
{
  code: 0,                    // 0 表示成功
  message: "ok",              // 成功时固定 "ok"
  data: T | null,             // 业务数据；无返回值时为 null
}
```

### 失败

```typescript
{
  code: 40201,                // 业务错误码（见下表）
  message: "PRODUCT_NOT_AVAILABLE",  // 机器可读的错误标识
  data: null,
  details?: { ... },          // 可选：字段级校验错误
}
```

### 响应状态约定：HTTP 恒为 200，业务结果看 `body.code`

所有 `/api/payment/*` 业务响应 **HTTP 状态码固定为 200**（反向代理 / 负载均衡自身故障产生的 502、504 不在此约定内）。
客户端**只依据 `body.code` 判断业务结果**，不要用 HTTP 状态码做分支。

| 场景 | HTTP | body.code |
| --- | --- | --- |
| 成功 | 200 | 0 |
| 签名错误 | 200 | 40001 |
| 时间戳超窗 | 200 | 40002 |
| 参数校验失败 | 200 | 40010 |
| 额度不足 | 200 | 40202 |
| 平台内部异常 | 200 | 50002 |

理由：

- 商户侧 HTTP 客户端与网关的重试策略通常基于 5xx，业务失败若返回 4xx/5xx 会引发无意义重试
- 需要把"平台已正确接收并处理了请求"和"业务被拒绝"分开表达
- 与国内主流支付网关（微信支付、支付宝、银联）的对接习惯一致

> 例外：**SSR 页面**（`/admin/*`、`/merchant/*`）仍按 HTTP 语义返回状态码（如 404 页面不存在），
> 这条约定只约束商户对接 API 的响应契约。

### 业务错误码区间

| 区间 | 类别 |
| --- | --- |
| 40001-40099 | 签名 / 认证 / 准入 |
| 40101-40199 | 资源不存在 / 状态不允许 |
| 40201-40299 | 业务规则拒绝（授权、额度、幂等） |
| 50001-50099 | 网关 / 平台异常（50001 网关不可用、50002 内部错误） |

> 完整清单见 [merchant-docking.md](../system-standard/merchant-docking.md) 的「错误码」章节，新增错误码必须同步更新该文档。

### 分页响应

```typescript
// ✅ 所有列表接口统一
{
  code: 0,
  message: "ok",
  data: {
    total: 1523,              // 匹配总数
    page: 1,                  // 当前页
    limit: 20,                // 每页条数
    totalPages: 77,           // ceil(total / limit)
    items: [ ... ],           // 明细数组
  }
}
```

### JSX SSR 响应

`/admin/*`、`/merchant/*` 使用 `c.render(JSX, meta)`，**不返回 JSON 信封**：

```typescript
// ✅ 管理端 / 商户端 handler：直接返回 HTML
export const adminListHandler = async (c: AuthContext) => {
  const query = c.req.valid("query");
  const { items, pagination } = await ordersService.list(query);
  return c.render(<OrdersList items={items} pagination={pagination} />, {
    title: "订单管理",           // meta 供 layout 使用
    activeMenu: "orders",
  });
};

// ❌ 不要把 HTML 塞进 JSON 信封
return c.json({ code: 0, data: html });
```

### 领域错误 → HTTP 响应映射

Service 抛领域错误，Handler 负责翻译。**映射表是唯一权威，禁止各处自由发挥**：

| 领域错误 | HTTP | body.code | body.message |
| --- | --- | --- | --- |
| `ValidationError`（Zod 校验失败） | 200 | 40010 | `PARAM_ERROR` |
| 时间戳超出 5 分钟窗口 | 200 | 40002 | `INVALID_TIMESTAMP` |
| `UnauthorizedError` / 应用不存在或禁用 | 200 | 40004 | `INVALID_APP` |
| `ForbiddenError`（IP 白名单） | 200 | 40005 | `IP_NOT_ALLOWED` |
| `ProductNotAuthorizedError` | 200 | 40201 | `PRODUCT_NOT_AVAILABLE` |
| `InsufficientBalanceError` | 200 | 40202 | `INSUFFICIENT_BALANCE` |
| `OrderNotFoundError` | 200 | 40101 | `ORDER_NOT_FOUND` |
| `OrderDuplicateError` | 200 | 40203 | `DUPLICATE_ORDER`（`data` 返回已有订单，商户按幂等成功处理） |
| `GatewayUnavailableError` | 200 | 50001 | `GATEWAY_UNAVAILABLE` |
| 未捕获异常 | 200 | 50002 | `INTERNAL_ERROR` |

> `body.code >= 50000` 表示平台或上游异常，监控与告警按此维度配置，而不是看 HTTP 状态码。
> Handler 里**不要**写 `return c.json({ code: 50002 }, 500)`——状态码恒为 200，由全局 error handler 统一兜底。

---

## 五、校验分层

校验按 **判断这条规则需要什么信息** 分三层。分错的后果是：Handler 塞满 `if`、Service 无法单测、接口文档与实现漂移。

| 层 | 校验内容 | 实现方式 | 失败表现 |
| --- | --- | --- | --- |
| **Routes** | 请求**形状**：必填、类型、长度、范围、枚举、URL 格式 | `validator("json" \| "query" \| "param" \| "form", schema)` | Zod 报错 → HTTP 200 + `code=40010`，handler 不执行 |
| **Middlewares** | 仅 HTTP 场景的**准入**：session、角色、签名、时间戳窗口、IP 白名单 | `requireAuth()` / `signatureMiddleware` | 抛 `UnauthorizedError` / `ForbiddenError` → 统一映射为 200 + 业务码 |
| **Service** | **业务规则**：授权、额度、状态机、网关限额、幂等 | 普通 `if` + 抛领域错误 | 领域错误 → Handler 映射为 HTTP 响应 |

**Handler 不做任何校验。** 它只做三件事：`c.req.valid(...)` 取值、调 service、映射错误。
Handler 里除错误映射之外的任何 `if`，都是校验放错了层。

### 判定表：这条规则该放哪层？

| 判断问题 | 是 → 放这层 |
| --- | --- |
| 只看请求本身就能判断吗？（非空、整数、最大长度、枚举） | **Routes（Zod）** |
| 需要查库或调外部服务吗？（授权、余额、订单状态） | **Service** |
| 只在 HTTP 上下文成立吗？（session、签名、IP 白名单） | **Middleware** |

本项目的具体归属：

| 规则 | 层 | 原因 |
| --- | --- | --- |
| `amount` 为正整数 | Routes | 纯形状 |
| `currency` 长度 3 | Routes | 纯形状 |
| `merchant_no` ≤ 64 字符 | Routes | 纯形状 |
| `notify_url` 是合法 URL | Routes | 纯形状 |
| 签名与 `app_key` 匹配 | Middleware | 仅 HTTP 场景 |
| 时间戳在 5 分钟窗口内 | Middleware | 仅 HTTP 场景 |
| 请求 IP 在 `allowed_ips` 内 | Middleware | 仅 HTTP 场景 |
| 商户已授权该 `product_code` | Service | 需查 `merchant_products` |
| 代付可用额度充足 | Service | 需聚合 orders + wallet |
| 请求方向与产品配置一致 | Service | 需查配置 |
| 订单当前状态允许冲正 / 退款 | Service | 状态机规则，commands 也要复用 |
| 金额落在网关 `min_amount` / `max_amount` 区间 | Service（`routing.service`） | 与具体网关绑定 |
| `merchant_no + merchant_id` 未重复 | Service | 由 DB 唯一约束兜底，重复插入映射为 `OrderDuplicateError`；同时保护 commands / 内部调用 |

### Routes 层：格式校验的唯一入口

```typescript
// src/modules/orders/open-orders.routes.ts
openOrdersRouter.post(
  "/orders",
  describeRoute({ operationId: "open.orders.createPayin", /* ... */ }),
  signatureMiddleware,                     // 仅 HTTP 场景的准入
  validator("json", s.payinCreateSchema),  // ← 形状校验的唯一入口
  openPayinHandler,
);
```

```typescript
// src/modules/orders/orders.schema.ts
export const payinCreateSchema = z.object({
  merchant_no: z.string().min(1).max(64),
  product_code: z.string().min(1).max(64),
  amount: z.number().int().positive(),      // 只管类型和正负，不管网关限额
  currency: z.string().length(3),
  notify_url: z.string().url().optional(),
});
```

### Handler 层：取值 → 委派 → 映射

```typescript
export const openPayinHandler = async (c: AuthContext) => {
  const input = c.req.valid("json");        // 已校验，类型完整
  try {
    const order = await ordersService.createPayin(input);
    return c.json({ code: 0, message: "ok", data: order });
  } catch (err) {
    if (err instanceof ProductNotAuthorizedError) throw new ForbiddenError(err.message);
    if (err instanceof InsufficientBalanceError) throw new ValidationError(err.message);
    throw err;                              // 未知错误交给全局 error handler
  }
};
```

### Service 层：业务规则，commands 可复用

```typescript
// src/modules/orders/orders.service.ts
createPayout: async (input: CreatePayoutInput) => {
  const auth = await merchantService.getProductAuth(input.merchant_id, input.product_code);
  if (!auth) throw new ProductNotAuthorizedError(input.product_code, input.merchant_id);

  const required = input.amount + calcFee(input.amount, auth);
  const available = await merchantService.checkAvailableBalance(input.merchant_id, input.currency);
  if (available < required) throw new InsufficientBalanceError(available, required);

  const [match] = await routingService.matchRoutes({ ... });   // 网关金额/币种规则在这一层
  ...
}
```

规则放在 service，`commands/settlement` 和后台手动重跑才能复用同一套判断，不会出现两份实现。

### SSR 表单也走 `validator`

JSX SSR 不返回 JSON 信封，但校验仍在 routes 层：

```typescript
adminMerchantsRouter.post(
  "/merchants",
  requireAuth(),
  requireRole("admin"),
  validator("form", s.merchantCreateSchema),
  handlers.adminCreateMerchantHandler,
);

export const adminCreateMerchantHandler = async (c: AuthContext) => {
  const input = c.req.valid("form");
  try {
    await merchantsService.create(input);
    return c.redirect("/admin/merchants");
  } catch (err) {
    if (err instanceof ValidationError) {
      // 回填表单 + 展示字段错误，HTTP 400
      return c.render(<MerchantForm values={input} errors={err.details} />, { title: "新增商户" }, 400);
    }
    throw err;
  }
};
```

### 数据库约束是最后一道防线，不是校验层

`NOT NULL`、`UNIQUE`、`CHECK` 用于保护数据完整性，不用于表达业务规则。
非法输入应已在 Zod 或 service 层被拒绝；一旦触发数据库约束错误，说明上层漏了校验。

### 校验反模式

| 反模式 | 问题 |
| --- | --- |
| Handler 里 `await c.req.json()` + 手写 `if` | 绕过 OpenAPI 同步，丢失已校验类型 |
| Service 里做形状校验（`if (!input.amount)`） | service 由 commands 调用时不存在畸形入参，真正的请求应在更早失败 |
| schema 里写 `z.string().refine(async v => db.exists(...))` | schema 变成带副作用的黑盒，OpenAPI 无法表达查库失败 |
| Handler 和 Service 各写一遍额度/授权校验 | 两份真相，commands 绕过 handler 那份 |
| 信任客户端传的 `fee_amount` / `settlement_amount` | 金额一律由服务端按费率快照重算 |

---

## 六、Service 方法命名

Service 方法对应业务动作，不是 CRUD。用**领域动词**：

| 动作 | 方法名 | 示例签名 |
| --- | --- | --- |
| 订单终态触发结算 | `triggerSettlement` | `triggerSettlement(orderId: number)` |
| 批量结算（定时任务调） | `executeBatchSettlement` | `executeBatchSettlement(batchSize: number)` |
| 条件更新抢占订单 | `claimPendingOrders` | `claimPendingOrders(batchSize: number): Promise<Order[]>` |
| 路由匹配 | `matchRoute` | `matchRoute(params: MatchParams): Promise<RouteMatch>` |
| 发起代收 | `createPayin` | `createPayin(input: CreatePayinInput): Promise<Order>` |
| 发起代付 | `createPayout` | `createPayout(input: CreatePayoutInput): Promise<Order>` |
| 标记处理中 | `markProcessing` | `markProcessing(orderNo: string, gatewayNo: string)` |
| 标记已支付 | `markPaid` | `markPaid(orderNo: string, paidAt: Date)` |
| 冲正 | `reverse` | `reverse(orderId: number, reason: string)` |
| 退款 | `refund` | `refund(orderId: number, amount?: number)` |
| 校验可用额度 | `checkAvailableBalance` | `checkAvailableBalance(merchantId, currency, amount)` |

### 命名规则

| 规则 | 理由 |
| --- | --- |
| **领域动词开头**（`create` / `match` / `settle` / `mark` / `reverse`） | 一眼看出业务意图 |
| **避免通用 CRUD**（`getById` / `update` / `delete`） | service 在 CRUD 之上做编排，不是表的薄封装 |
| **批量方法用 `executeXxxBatch` 或 `batchXxx`** | 明确是重操作，调用方会权衡 |
| **有副作用的方法以动作结尾**（`markPaid` / `triggerSettlement`） | 提示它会改变状态，不只是查询 |

### Service 放在哪

项目里有两类 service，命名相同但职责不同：

| 位置 | 职责 | 示例 | 调用方 |
| --- | --- | --- | --- |
| `src/services/*.service.ts` | **跨模块编排**：被多个 module 和 commands 共用 | `settlement.service.ts`、`routing.service.ts` | modules、commands |
| `src/modules/[module]/[module].service.ts` | **模块内部业务逻辑**：只服务本模块的路由 | `modules/orders/orders.service.ts` | 本模块 handlers |

判断标准：**如果 commands 或第二个模块也要调用，就放到 `src/services/`**；否则留在模块内。

---

## 七、Handler 命名

按 **作用域 + 动词 + 资源** 命名：

```typescript
// open-orders.routes.ts —— 商户对接 API
export const openPayinHandler = async (c: AuthContext) => { ... };
export const openPayoutHandler = async (c: AuthContext) => { ... };
export const openQueryHandler = async (c: AuthContext) => { ... };

// gateway-orders.routes.ts —— 上游回调
export const gatewayCallbackHandler = async (c: AuthContext) => { ... };

// orders.routes.ts —— 管理后台
export const adminListHandler = async (c: AuthContext) => { ... };
export const adminDetailHandler = async (c: AuthContext) => { ... };
export const adminReverseHandler = async (c: AuthContext) => { ... };

// merchant-orders.routes.ts —— 商户后台
export const merchantListHandler = async (c: AuthContext) => { ... };
export const merchantDetailHandler = async (c: AuthContext) => { ... };
```

| 作用域 | 含义 |
| --- | --- |
| `open` | 商户对接 API（`/api/payment/*`） |
| `gateway` | 上游网关回调（`/api/gateway/*`） |
| `admin` | 管理后台（`/admin/*`） |
| `merchant` | 商户后台（`/merchant/*`） |

---

## 八、领域错误命名

严格分层：领域错误是纯值对象，定义在 service 文件里，不感知 HTTP。

```typescript
// ✅ 领域错误 —— 继承 Error，只承载业务含义
export class OrderNotFoundError extends Error {
  constructor(orderNo: string) {
    super(`Order ${orderNo} not found`);
    this.name = "OrderNotFoundError";
  }
}

export class InsufficientBalanceError extends Error {
  constructor(available: number, required: number) {
    super(`Balance ${available} < required ${required}`);
    this.name = "InsufficientBalanceError";
  }
}

export class ProductNotAuthorizedError extends Error {
  constructor(productCode: string, merchantId: number) {
    super(`Product ${productCode} not authorized for merchant ${merchantId}`);
    this.name = "ProductNotAuthorizedError";
  }
}

// ✅ HTTP 错误 —— 定义在 #library/errors.ts，携带语义状态码（供 SSR 页面与日志使用）
// 商户 API 出口按约定统一返回 200，具体原因放 body.code
export class ValidationError extends AppError { ... }      // 语义 400
export class UnauthorizedError extends AppError { ... }    // 语义 401
export class ForbiddenError extends AppError { ... }       // 语义 403
export class NotFoundError extends AppError { ... }        // 语义 404

// ❌ 不要混层
export class OrderNotFoundHttpError extends NotFoundError { ... }  // 领域与 HTTP 混在一起
export class OrderExistsException extends Error { ... }            // 不用 Exception 后缀
```

### Handler 中的错误映射

Handler 只负责把领域错误翻译成 `body.code`，常规写法见第五节。唯一的特例是幂等重复，需要把已有订单作为数据返回：

```typescript
if (err instanceof OrderDuplicateError) {
  const existing = await ordersService.getByMerchantNo(input.merchant_no);
  return c.json({ code: 40203, message: "DUPLICATE_ORDER", data: existing });
}
```

完整映射见第四节「领域错误 → HTTP 响应映射」。

---

## 九、数据库列命名

列名统一 **snake_case**（PostgreSQL 习惯）。为了让「DB 列 → Drizzle → drizzle-zod → 接口 JSON」全链路同名，
**Drizzle 的属性名也使用 snake_case**：

```typescript
// drizzle schema —— 属性名与列名保持一致
export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  merchant_id: integer("merchant_id").notNull(),
  merchant_no: varchar("merchant_no", { length: 64 }).notNull(),
  amount: integer("amount").notNull(),
  pay_status: varchar("pay_status", { length: 24 }).notNull().default("pending"),
  settlement_status: varchar("settlement_status", { length: 24 }).notNull().default("pending"),
  settlement_amount: integer("settlement_amount").notNull().default(0),
  created_at: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  paid_at: timestamp("paid_at", { withTimezone: true }),
});

// Zod select schema —— 时间字段统一覆盖为 z.iso.datetime()
export const selectSchema = createSelectSchema(orders, {
  created_at: z.iso.datetime(),
  paid_at: z.iso.datetime().nullable(),
});
```

这样 `db.select().from(orders)` 返回的 key 就是 `merchant_no`，`createSelectSchema` 产出的 Zod key 也是 `merchant_no`，
直接 `c.json(order)` 即符合接口契约，**不需要任何驼峰/下划线转换层**。

```typescript
// ❌ 不要这样：属性名用 camelCase
merchantNo: varchar("merchant_no", { length: 64 }).notNull(),
```

`drizzle-zod` 的 `createSelectSchema` 取的是 **Drizzle 属性名**而不是 SQL 列名。属性一旦写成 camelCase，
Zod 输出就是 `merchantNo`，与商户对接文档承诺的 `merchant_no` 冲突，每个响应都得额外做一次映射。

> **如果团队坚持 TS 属性用 camelCase**：必须为每个接口显式定义 snake_case 的响应 schema（或统一加 `mapCase()` 转换），
> 并保证所有出口都经过这层。成本明显高于全链路使用 snake_case，因此本项目统一采用 **数据字段 snake_case**。
>
> 仍然使用 camelCase 的只有：**类型名、函数名、方法参数与局部变量**（如 `orderId`、`netAmount`），它们不进入 JSON。

---

## 十、文件命名

| 目录 | 规则 | 示例 |
| --- | --- | --- |
| `src/database/schema/` | kebab-case + `-schema.ts` | `core-schema.ts`、`routing-schema.ts` |
| `src/library/` | kebab-case | `precision.ts`、`signature.ts`、`pagination.ts` |
| `src/services/` | kebab-case + `.service.ts` | `settlement.service.ts`、`routing.service.ts` |
| `src/middlewares/` | kebab-case + `.middleware.ts` | `auth.middleware.ts`、`error-handler.middleware.ts` |
| `src/gateways/` | kebab-case | `base-adapter.ts`、`factory.ts` |
| `src/gateways/[uri]/` | kebab-case | `index.ts`、`request.ts`、`parser.ts` |
| `src/commands/` | kebab-case | `settlement.ts`、`notify-retry.ts` |
| `src/modules/[module]/` | kebab-case + 类型后缀 | `orders.service.ts`、`orders.index.ts` |
| `src/views/` | kebab-case + `.tsx` | `orders/list.tsx`、`admin/layout.tsx` |

---

## 十一、OpenAPI 命名

`describeRoute` 中每个路由使用统一标识：

```typescript
// ✅ operationId：作用域.资源.动作（全小写，点分隔）
// tags：kebab-case 分组名

router.post("/orders", describeRoute({
  operationId: "open.orders.createPayin",
  tags: ["open-orders"],
  summary: "创建代收订单",
  responses: { "200": { ... } },
}), ...);

router.get("/orders", describeRoute({
  operationId: "open.orders.list",
  tags: ["open-orders"],
  summary: "查询商户订单列表",
}), ...);
```

| 作用域 | operationId 前缀 |
| --- | --- |
| open（`/api/payment/*`） | `open.orders.*` |
| gateway（`/api/gateway/*`） | `gateway.orders.*` |
| admin（`/admin/*`） | `admin.orders.*` |
| merchant（`/merchant/*`） | `merchant.orders.*` |

---

## 十二、反模式

| 反模式 | 问题 | 正确做法 |
| --- | --- | --- |
| 响应里写 `data: any` | 丢失类型安全，接口契约不可见 | `data: DetailResponse` 或 `data: ListResponse<Item>` |
| `handleSomething` | 模糊，"handle" 什么？ | `createPayin`、`matchRoute`、`settleMerchant` |
| `xxxTemp`、`xxxNew` | 临时命名会永久留存 | 起正式名字或直接删掉 |
| 用 `result` / `data` 当变量名 | 与各处冲突，无业务含义 | `netAmount`、`settlementResult`、`matchedGateway` |
| 同一 schema 混用 camelCase 和 snake_case | 消费方无法判断 | 对外 JSON 一律 snake_case；TS 内部变量一律 camelCase |
| `throw new Error("something wrong")` | 无状态码、无业务码 | 抛 `AppError` 子类或领域错误 |
| Service 返回 HTTP 响应 | Service 不该知道 HTTP | 返回领域结果，由 Handler 转 `c.json()` |
| Zod schema 写在 handler 文件里 | schema 是接口契约 | 放在 `[module].schema.ts`，handler 引用 |
| 用 HTTP 状态码表达业务失败（`c.json({...}, 402)`） | 商户网关会把 4xx/5xx 当传输失败并重试 | 恒返回 200，业务结果放 `body.code` |
| 金额变量不带单位后缀 | 分/元/bp 混淆，是支付系统高发事故 | `feeAmount`（分）、`feeRateBp`（bp） |

> 新增 module 时的完整文件骨架见 `architecture-modular-monolith.md` 与 `schema-drizzle-zod.md`，本文不重复示例。
