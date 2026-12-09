# 商户对接文档

本文档说明商户如何接入聚合支付平台的 API。对接分两步：
**注册应用获取密钥** → **按签名规范调用接口**。

---

## 一、接入前准备

### 1.1 注册商户

联系平台运营创建商户账号，获得用户名和密码，登录商户后台（`/merchant/`）。

### 1.2 创建应用

在商户后台 → 「应用管理」创建一个对接应用，平台会返回：

| 字段 | 说明 |
| --- | --- |
| `app_id` | 应用 ID（32 位字符串，非机密） |
| `app_key` | 应用密钥（**机密，仅创建时显示一次，忘记只能重置**） |
| `notify_url` | 回调通知地址（可修改） |
| `allowed_ips` | 允许的请求来源 IP（CIDR 格式，为空不限制） |

⚠️ **app_key 泄露风险极高**：建议存储在服务端环境变量，不要硬编码、不要提交到 Git、不要放在客户端。

---

## 二、请求签名规范

### 2.1 签名算法

| 项 | 值 |
| --- | --- |
| 算法 | **HMAC-SHA256**（对称加密，无需额外证书） |
| 编码 | **hex 小写**（32 字符） |
| 位置 | HTTP Header `X-Signature` |
| 密钥 | `app_key`（32 字节字符串，直接使用，不 Base64 解码） |

### 2.2 请求头

| Header | 说明 | 必传 |
| --- | --- | --- |
| `X-App-Id` | 应用 ID | ✅ |
| `X-Timestamp` | Unix 毫秒时间戳 | ✅ |
| `X-Nonce` | 随机字符串（建议 UUID 或 32 位随机 hex） | ❌ |
| `X-Signature` | 签名结果 | ✅ |
| `Content-Type` | `application/json` | ✅（POST） |

### 2.3 待签名字符串构造（五步法）

```
POST /api/payment/orders

请求 Body:
{
  "merchant_no": "ORDER20261208001",
  "product_code": "888",
  "amount": 10000,
  "currency": "USD",
  "notify_url": "https://merchant.com/callback"
}

请求 Header:
X-App-Id: your-app-id
X-Timestamp: 1733625600000     ← 签名时需要把 timestamp 加进待签参数
X-Signature: ...               ← 待签名串计算后填入
```

#### Step 1：筛选参与签名的参数

**参与签名的参数 = Body 字段 + Header 里的 timestamp**

**排除以下字段**：
- `sign` / `signature` / `X-Signature`（签名本身）
- `app_key` / `app_id` / `X-App-Id`（密钥和 ID 不签名）
- `nonce`（不再使用）
- 值为空字符串 `""` 的字段
- 值为 `null` / `undefined` 的字段

#### Step 2：参数名按 ASCII 升序排列

```
amount        = 10000
currency      = USD
merchant_no   = ORDER20261208001
notify_url    = https://merchant.com/callback
product_code  = 888
timestamp     = 1733625600000     ← 来自 Header X-Timestamp
```

#### Step 3：拼接成 key=value 形式，用 `&` 连接

**值需要做 URL encode**（RFC 3986，保留字符只编码 `! * ' ( ) ; : @ & = + $ , / ? # [ ]`，空格编码为 `%20`）。

```
amount=10000&currency=USD&merchant_no=ORDER20261208001&notify_url=https%3A%2F%2Fmerchant.com%2Fcallback&product_code=888&timestamp=1733625600000
```

#### Step 4：末尾拼接请求方法 + 请求路径

```
待签名串 = METHOD + "\n" + PATH + "\n" + Step3 结果
```

```
POST
/api/payment/orders
amount=10000&currency=USD&merchant_no=ORDER20261208001&notify_url=https%3A%2F%2Fmerchant.com%2Fcallback&product_code=888&timestamp=1733625600000
```

**PATH 规则**：完整路径，包括查询参数（如有），不含域名，如 `/api/payment/orders` 或 `/api/payment/orders?status=paid`。

#### Step 5：用 HMAC-SHA256 签名，密钥为 app_key

```
signature = HMAC-SHA256(app_key, 待签名串).toHexLower()
```

### 2.4 防重放机制

| 机制 | 说明 |
| --- | --- |
| `X-Timestamp` | 服务端校验与当前时间差 ≤ **5 分钟**，超时拒绝 |
| 商户幂等 | 建单接口以 `merchant_no + merchant_id` 为唯一键，重复提交返回同一笔订单 |

> nonce 不作为防重放校验，每次请求可以不带。timestamp 窗口 + 商户幂等键足以覆盖重放防护。

### 2.5 完整 Node.js 示例

```typescript
import crypto from "crypto";
import { createHash, createHmac } from "crypto";

const APP_ID = "your-app-id";
const APP_KEY = "your-app-key";

interface SignParams {
  method: "GET" | "POST";
  path: string;          // e.g. "/api/payment/orders"
  params: Record<string, any>;  // query params (GET) or body (POST)
  appKey: string;
}

function buildSignString({ method, path, params }: Omit<SignParams, "appKey">): string {
  // Step 1 + 2: filter + sort
  const entries = Object.entries(params)
    .filter(([k, v]) => {
      if (k === "sign" || k === "signature" || k === "app_key") return false;
      if (k === "X-App-Id" || k === "X-Timestamp" || k === "X-Nonce") return false;
      if (v === null || v === undefined || v === "") return false;
      return true;
    })
    .sort(([a], [b]) => a.localeCompare(b));

  // Step 3: key=value&key=value
  const qs = entries
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`)
    .join("&");

  // Step 4: METHOD\nPATH\nQS
  return `${method}\n${path}\n${qs}`;
}

function sign(params: Omit<SignParams, "appKey">): string {
  const stringToSign = buildSignString(params);
  return crypto.createHmac("sha256", APP_KEY)
    .update(stringToSign, "utf8")
    .digest("hex");
}

// 使用示例：POST /api/payment/orders
const body = {
  merchant_no: "ORDER20261208001",
  product_code: "888",
  amount: 10000,
  currency: "USD",
  notify_url: "https://merchant.com/callback",
};

const timestamp = Date.now().toString();
const signature = sign({
  method: "POST",
  path: "/api/payment/orders",
  params: { ...body, timestamp },
});

const response = await fetch("https://api.platform.com/api/payment/orders", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "X-App-Id": APP_ID,
    "X-Timestamp": timestamp,
    "X-Signature": signature,
  },
  body: JSON.stringify(body),
});
```

### 2.6 签名验证清单（调试用）

如果服务端返回签名错误，按以下顺序排查：

- [ ] `X-Timestamp` 是毫秒还是秒？平台要求**毫秒**
- [ ] 参与签名的参数值和 HTTP Body / Query String 是否**完全一致**（包括空格、大小写）
- [ ] 空值（`""`、`null`、`undefined`）是否已排除
- [ ] 参数是否按 **ASCII 升序**（不是字典序，区别在大写字母排在小写字母前）
- [ ] URL encode 是否正确（特别注意 `! * ' ( ) ; : @ & = + $ , / ? # [ ]` 这些保留字符）
- [ ] 拼接顺序是否是 `METHOD\nPATH\nqueryString`（三个部分，两个换行）
- [ ] `app_key` 是否正确（区分大小写，确认没有复制空格）
- [ ] HMAC 输出编码是否是 **hex 小写**（不是 Base64，不是大写）

---

## 三、接口规范

### 3.1 基础路径

```
https://api.platform.com/api/payment
```

所有接口返回 `application/json`。

**HTTP 状态码恒为 200**，业务结果一律以 `body.code` 判断（`code === 0` 为成功）。
仅当反向代理 / 负载均衡层故障时才会出现非 200（502、504），此时应视为**传输失败**并重试。

成功响应：

```json
{
  "code": 0,
  "message": "ok",
  "data": { ... }
}
```

失败响应：

```json
{
  "code": 40001,
  "message": "INVALID_SIGNATURE",
  "data": null
}
```

> 上例的 HTTP 状态码同样是 **200**。请勿用 HTTP 状态码判断业务成败（微信、支付宝、银联等网关的对接习惯一致）。

### 3.2 错误码

| code | message | 说明 |
| --- | --- | --- |
| 0 | ok | 成功 |
| 40001 | INVALID_SIGNATURE | 签名错误，检查签名规范 |
| 40002 | INVALID_TIMESTAMP | 时间戳超出 5 分钟窗口 |
| 40004 | INVALID_APP | app_id 不存在或已禁用 |
| 40005 | IP_NOT_ALLOWED | 请求 IP 不在白名单 |
| 40010 | PARAM_ERROR | 参数校验失败（details 字段见具体字段） |
| 40101 | ORDER_NOT_FOUND | 订单不存在 |
| 40201 | PRODUCT_NOT_AVAILABLE | 产品未授权或已禁用 |
| 40202 | INSUFFICIENT_BALANCE | 代付可用额度不足 |
| 40203 | DUPLICATE_ORDER | 同一 merchant_no 已建单（返回已有订单） |
| 50001 | GATEWAY_UNAVAILABLE | 上游网关暂时不可用，请稍后重试 |
| 50002 | INTERNAL_ERROR | 平台内部错误 |

### 3.3 代收建单

**请求**

```
POST /api/payment/orders
```

| 参数 | 类型 | 必传 | 说明 |
| --- | --- | --- | --- |
| `merchant_no` | string(64) | ✅ | 商户侧唯一订单号（同一商户下唯一） |
| `product_code` | string(64) | ✅ | 产品编码 |
| `amount` | integer | ✅ | 金额（**分**） |
| `currency` | string(3) | ✅ | 币种代码（ISO 4217） |
| `pay_type` | string(32) | ❌ | 指定支付方式；不传则由路由匹配 |
| `notify_url` | string | ❌ | 回调地址（覆盖 app 级配置） |
| `description` | string(128) | ❌ | 订单描述 |
| `payload` | object | ❌ | 结构不限，原样透传给上游网关 |

**响应**

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "order_no": "ORD20261208123456789012",
    "merchant_no": "ORDER20261208001",
    "amount": 10000,
    "currency": "USD",
    "pay_status": "pending",
    "pay_url": "https://...",
    "expires_at": "2026-12-08T13:30:00Z",
    "created_at": "2026-12-08T12:30:00Z"
  }
}
```

### 3.4 代付建单

**请求**

```
POST /api/payment/payouts
```

| 参数 | 类型 | 必传 | 说明 |
| --- | --- | --- | --- |
| `merchant_no` | string(64) | ✅ | 商户侧唯一订单号（同一商户下唯一） |
| `product_code` | string(64) | ✅ | 代付产品编码 |
| `amount` | integer | ✅ | 金额（**分**） |
| `currency` | string(3) | ✅ | 币种代码（ISO 4217） |
| `pay_type` | string(32) | ❌ | 指定支付方式；不传则由路由匹配 |
| `notify_url` | string | ❌ | 回调地址（覆盖 app 级配置） |
| `description` | string(128) | ❌ | 订单描述 |
| `payload` | object | ✅ | 收款方信息，当前为银行转账 |
| `payload.bank_code` | string(32) | ✅ | 银行编码 |
| `payload.bank_account` | string(64) | ✅ | 收款账号 |
| `payload.account_name` | string(128) | ✅ | 收款人姓名 |

**响应**

```json
{
  "code": 0,
  "message": "ok",
  "data": {
    "order_no": "ORD20261208123456789012",
    "merchant_no": "PO20261208001",
    "amount": 5000,
    "currency": "USD",
    "pay_status": "processing",
    "pay_url": null,
    "expires_at": null,
    "created_at": "2026-12-08T12:30:00Z"
  }
}
```

代付由网关异步受理，`pay_url` 为空，最终状态通过回调通知。

### 3.5 查单

**请求**

```
GET /api/payment/orders?merchant_no=ORDER20261208001
```

或

```
GET /api/payment/orders?order_no=ORD20261208123456789012
```

二选一。响应字段同建单，补充以下字段：

| 字段 | 说明 |
| --- | --- |
| `gateway_no` | 上游网关订单号 |
| `fee_amount` | 商户手续费（分） |
| `settlement_amount` | 结算金额（分） |
| `settlement_status` | `pending` / `success` / `failed` |
| `paid_at` | 支付完成时间（终态时返回） |
| `failed_at` | 失败/退回/冲正时间 |
| `settlement_at` | 结算入账时间 |

### 3.6 订单列表

**请求**

```
GET /api/payment/orders?page=1&limit=20&pay_status=paid&product_code=888
```

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `page` | integer | 页码，从 1 开始 |
| `limit` | integer | 每页条数，最大 100 |
| `pay_status` | string | 状态筛选：pending / processing / paid / failed / returned / refunded / reversed / expired |
| `product_code` | string | 产品编码筛选 |
| `direction` | string | payin / payout |
| `created_from` | ISO datetime | 创建时间起始（含） |
| `created_to` | ISO datetime | 创建时间截止（含） |

---

## 四、回调通知

### 4.1 回调触发时机

订单进入**终态**时平台会通知：`paid`、`failed`、`refunded`、`reversed`、`expired`。

### 4.2 回调请求

平台向 `notify_url` 发送 POST 请求，Body JSON：

```json
{
  "event": "order.paid",
  "order_no": "ORD20261208123456789012",
  "merchant_no": "ORDER20261208001",
  "pay_status": "paid",
  "amount": 10000,
  "fee_amount": 100,
  "settlement_amount": 9900,
  "settlement_status": "pending",
  "currency": "USD",
  "paid_at": "2026-12-08T12:35:00Z",
  "notify_time": "2026-12-08T12:35:01Z"
}
```

Header 带签名：

| Header | 说明 |
| --- | --- |
| `X-Notify-Id` | 通知唯一 ID（去重用） |
| `X-Notify-Signature` | HMAC-SHA256 签名（app_key 密钥） |
| `X-Notify-Timestamp` | 通知发送时间戳（毫秒） |

### 4.3 回调签名验证

**回调签名采用与请求签名相同的 HMAC-SHA256 算法**，签名串构造规则：

```
ORDER_NO + "\n" + STATUS + "\n" + AMOUNT + "\n" + CURRENCY + "\n" + NOTIFY_TIME
```

```typescript
const stringToSign = `${orderNo}\n${status}\n${amount}\n${currency}\n${notifyTime}`;
const expected = crypto.createHmac("sha256", APP_KEY)
  .update(stringToSign, "utf8")
  .digest("hex");
if (signature !== expected) throw new Error("Invalid callback signature");
```

> **为什么回调签名和请求签名算法不同？** 请求签名需要覆盖复杂的 Body 参数（用 key=value 排序拼接），而回调签名只覆盖 5 个核心字段（固定顺序更简单）。两者密钥相同（`app_key`），但签名串构造方式不同。商户只需实现这两套签名函数。

### 4.4 回调重试

| 情况 | 处理 |
| --- | --- |
| 商户返回 HTTP 2xx | 通知完成 |
| 商户返回非 2xx 或超时（5 秒） | 平台自动重试，间隔 `15s / 30s / 60s / 120s / 300s`，最多 5 次 |
| 5 次仍失败 | `notify_status=failed`，需在商户后台手动触发重发 |

### 4.5 商户处理回调的最佳实践

1. **先验签再处理**：签名通过才解析 Body
2. **幂等处理**：同一个 `order_no` 可能收到多次通知（重试 + 网关重复推送），按订单当前状态判断是否需要处理
3. **快速返回**：业务处理放异步，HTTP 尽快返回 200（超时会触发重试）
4. **记录日志**：把收到的回调完整落库，出问题方便对账

```typescript
// Express/Koa 示例
app.post("/callback", async (req, res) => {
  // 1. 验签
  if (!verifyCallback(req.headers, req.body)) {
    return res.status(401).json({ ok: false, error: "invalid signature" });
  }

  // 2. 快速返回，异步处理
  res.json({ ok: true });

  // 3. 异步执行业务逻辑
  processEvent(req.body).catch(err => logger.error("callback process failed", err));
});
```

---

## 五、订单状态说明

| pay_status | 说明 | 是否终态 |
| --- | --- | --- |
| `pending` | 已建单，未发送网关 | 否 |
| `processing` | 已发送网关，等待结果 | 否 |
| `paid` | 支付成功 | **是** |
| `failed` | 支付失败 | 否（可冲正） |
| `returned` | 网关退单 | 否（可重试或退款） |
| `refunded` | 退款完成 | **是** |
| `reversed` | 冲正完成 | **是** |
| `expired` | 订单超时关闭 | **是** |

---

## 六、对接检查清单

| 步骤 | 内容 | 状态 |
| --- | --- | --- |
| 1 | 注册商户，创建应用，保管好 app_key | ☐ |
| 2 | 配置 notify_url（测试环境可先用 https://webhook.site 验证） | ☐ |
| 3 | 按五步法实现签名工具，用本文示例串自测通过 | ☐ |
| 4 | 联调代收建单，拿到 pay_url，验证状态更新 | ☐ |
| 5 | 联调代付建单 + 异步回调 | ☐ |
| 6 | 回调通知验签 + 幂等处理 | ☐ |
| 7 | 重复回调 / 网络超时 / 签名错误 边界测试 | ☐ |
| 8 | 上线前切换到生产 app_key，确保密钥不落盘 | ☐ |

---

## 七、联系方式

联调遇问题：提供 `order_no` 或 `merchant_no` + 报错截图，平台技术支持会协助排查。
