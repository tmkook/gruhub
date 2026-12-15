# 商户对接文档

聚合支付平台开放 API 对接指南：**创建应用获取 `app_id` / `app_key`** → **按签名规范调用接口** → **接收并验签回调**。

---

## 一、接入准备

1. 联系平台运营开通商户账号，登录商户后台（`/merchant/`）。
2. 在「应用管理」创建应用，获取：
   - `app_id`：应用 ID（32 位字符串）
   - `app_key`：应用密钥（**仅创建时显示一次，务必仅存服务端环境变量**）
   - `notify_url`：默认回调地址（下单时可按单覆盖）
   - `allowed_ips`：请求来源 IP 白名单（CIDR，留空不限制）

---

## 二、请求签名规范

### 2.1 请求头

| Header | 必传 | 说明 |
| --- | --- | --- |
| `X-App-Id` | ✅ | 应用 ID |
| `X-Timestamp` | ✅ | Unix **秒**时间戳（10 位整数），与服务端时间差须 ≤ **5 分钟** |
| `X-Signature` | ✅ | HMAC-SHA256 签名，**64 位 hex 小写** |
| `Content-Type` | ✅（POST） | `application/json` |

### 2.2 签名算法

1. **组装待签参数**：
   - `POST`：请求 JSON Body 顶层字段 + `timestamp`（来自 `X-Timestamp`）
   - `GET`：URL Query 参数 + `timestamp`（来自 `X-Timestamp`）
2. **过滤空值**：仅排除值为 `""` / `null` / `undefined` 的字段。
3. **排序与编码**：按参数名 **ASCII 升序**排列，值转字符串（对象/数组用 `JSON.stringify`）后按 **RFC 3986** 编码（含 `! ' ( ) *`），拼成 `k1=v1&k2=v2`。
4. **构造待签名串**：
   ```text
   METHOD + "\n" + PATH + "\n" + queryString
   ```
   - `METHOD`：大写（`GET` / `POST`）
   - `PATH`：`POST` 用 `pathname`（如 `/api/payin`）；`GET` 用 `pathname + search`（如 `/api/order?merchant_no=ORDER001`）
5. **计算签名**：`HMAC-SHA256(app_key, 待签名串)` 输出 **64 位小写 hex**。

### 2.3 参考代码（Node.js / TypeScript）

```typescript
import { createHmac } from "node:crypto";

const rfc3986 = (v: string) =>
  encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const toStr = (v: unknown) =>
  typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v);

function signRequest(appKey: string, method: "GET" | "POST", path: string, params: Record<string, unknown>) {
  const qs = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((k) => `${k}=${rfc3986(toStr(params[k]))}`)
    .join("&");
  return createHmac("sha256", appKey).update(`${method}\n${path}\n${qs}`, "utf8").digest("hex");
}

// 代收建单示例
const body = {
  merchant_no: "ORDER20261208001",
  product_code: "888",
  amount: 10000,
  currency: "CNY",
  notify_url: "https://merchant.example.com/callback",
  extra: { user_id: "u_1001" },
};
const timestamp = String(Math.floor(Date.now() / 1000));
const signature = signRequest(APP_KEY, "POST", "/api/payin", { ...body, timestamp });

await fetch("https://api.example.com/api/payin", {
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

---

## 三、接口规范

### 3.1 通用约定

- **Base URL**：`https://api.example.com/api`
- **响应格式**：所有业务接口 **HTTP 状态码恒为 200**，通过 `code === 0` 判断业务成败（仅代理故障返回 502/504，路径不存在返回 404）。

```json
// 成功
{ "code": 0, "message": "ok", "data": { ... } }

// 失败（参数错误等场景附带 details 字段）
{ "code": 40001, "message": "INVALID_SIGNATURE", "data": null }
```

### 3.2 错误码

| code | message | 说明 |
| --- | --- | --- |
| `0` | `ok` | 成功 |
| `40001` | `INVALID_SIGNATURE` | 签名校验失败 |
| `40002` | `INVALID_TIMESTAMP` | 时间戳无效或超出 5 分钟窗口 |
| `40004` | `INVALID_APP` | `app_id` 不存在或已禁用 |
| `40005` | `IP_NOT_ALLOWED` | 来源 IP 不在白名单 |
| `40010` | `PARAM_ERROR` | 参数校验失败（明细见 `details`） |
| `40101` | `ORDER_NOT_FOUND` | 订单不存在 |
| `40201` | `PRODUCT_NOT_AVAILABLE` | 产品未授权或已禁用 |
| `40202` | `INSUFFICIENT_BALANCE` | 代付可用余额不足（`details` 含 `available` / `required`） |
| `40203` | `DUPLICATE_ORDER` | 同一 `merchant_no` 重复建单（`data` 返回已有订单） |
| `50001` | `GATEWAY_UNAVAILABLE` | 上游网关不可用或无可用路由，请重试 |
| `50002` | `INTERNAL_ERROR` | 平台内部错误 |

### 3.3 代收建单

`POST /api/payin`

| 参数 | 类型 | 必传 | 说明 |
| --- | --- | --- | --- |
| `merchant_no` | string(64) | ✅ | 商户唯一订单号（同商户下幂等唯一） |
| `product_code` | string(64) | ✅ | 产品编码 |
| `amount` | integer | ✅ | 金额（**分**，正整数） |
| `currency` | string(3) | ✅ | ISO 4217 币种代码（如 `CNY`、`USD`） |
| `pay_type` | string(32) | ❌ | 按已开通的支付方式精确匹配，不传由平台路由。网银 `bank`、微信 `wechat`、支付宝 `alipay`、收银台 `cashier`、银行卡 `card`、云闪付 `unionpay`、转账汇款 `transfer`、数字货币 `crypto`、其他方式 `other`、电子钱包 `wallet`、数字人民币 `ecny`。不确定时省略，`other` 不代表自动选择 |
| `notify_url` | string(URL) | ❌ | 回调地址（覆盖应用默认配置） |
| `payload` | object | ❌ | 下单参数，传递给上游网关（如指定渠道 `pay_channel` 等） |
| `extra` | object | ❌ | 透传参数，平台不做业务解析，查单与回调通知原样回传 |

**响应 `data`**

```json
{
  "order_no": "ORD20261208123456789012",
  "merchant_no": "ORDER20261208001",
  "amount": 10000,
  "currency": "CNY",
  "pay_status": "processing",
  "pay_url": "https://...",
  "fee_amount": 100,
  "settlement_amount": 9900,
  "settlement_status": "pending",
  "extra": { "user_id": "u_1001" },
  "expires_at": "2026-12-08T12:35:00.000Z",
  "created_at": "2026-12-08T12:30:00.000Z"
}
```

### 3.4 代付建单

`POST /api/payout`

公共字段同代收建单，`payload` **必传**（收款方下单参数）：

| 参数 | 类型 | 必传 | 说明 |
| --- | --- | --- | --- |
| `payload.bank_code` | string(32) | ✅ | 银行编码 |
| `payload.bank_account` | string(64) | ✅ | 收款账号 |
| `payload.account_name` | string(128) | ✅ | 收款人姓名 |

响应 `data` 结构同代收建单；代付为异步受理，`pay_url` 与 `expires_at` 为 `null`。

### 3.5 查单

`GET /api/order?merchant_no=ORDER20261208001` 或 `GET /api/order?order_no=ORD20261208123456789012`（二选一，必传其一）。

响应 `data` 在建单字段基础上补充：

| 字段 | 说明 |
| --- | --- |
| `direction` | `payin` / `payout` |
| `gateway_no` | 上游网关订单号 |
| `paid_at` | 支付成功时间 |
| `failed_at` | 失败 / 退回 / 关闭时间 |
| `settlement_at` | 结算入账时间 |

---

## 四、异步回调通知（Notify）

### 4.1 触发与重试

- **触发时机**：正常支付或关单后 POST 推送至订单指定的 `notify_url`，未指定时采用应用默认地址。人工冲正补记的支付需平台审核后手动发送。结算完成不另发通知。
- **重试策略**：商户返回 HTTP `2xx` 视为成功；非 `2xx` 或超时（5 秒）自动重试，间隔 `15s / 30s / 60s / 120s / 300s`（默认最多 5 次），实际发送时刻取决于任务调度。超过上限后请联系平台重发。

### 4.2 回调请求与验签

**Headers**

| Header | 说明 |
| --- | --- |
| `X-Notify-Id` | 通知唯一 ID（`${order_no}:${pay_status}`，可用于去重） |
| `X-Notify-Signature` | HMAC-SHA256 签名（64 位小写 hex） |
| `X-Notify-Timestamp` | 发送时间戳（秒） |

**Body（JSON）**

```json
{
  "event": "order.paid",
  "order_no": "ORD20261208123456789012",
  "merchant_no": "ORDER20261208001",
  "pay_status": "paid",
  "amount": 10000,
  "fee_amount": 100,
  "settlement_amount": 9900,
  "settlement_status": "processing",
  "currency": "CNY",
  "extra": { "user_id": "u_1001" },
  "paid_at": "2026-12-08T12:35:00.000Z",
  "notify_time": "2026-12-08T12:35:00.000Z"
}
```

**验签规则**：使用 `app_key` 对固定 5 字段拼接串做 HMAC-SHA256：

```typescript
const stringToSign = `${body.order_no}\n${body.pay_status}\n${body.amount}\n${body.currency}\n${body.notify_time}`;
const expected = createHmac("sha256", APP_KEY).update(stringToSign, "utf8").digest("hex");
if (req.headers["x-notify-signature"] !== expected) throw new Error("invalid signature");
```

**处理建议**：先验签 → 快速返回 HTTP `200` → 异步按 `order_no` 幂等更新业务状态。

---

## 五、订单状态

| `pay_status` | 说明 | 是否终态 |
| --- | --- | --- |
| `pending` | 已建单，待发送网关 | 否 |
| `processing` | 已发往网关，等待支付结果 | 否 |
| `expired` | 已超过支付有效期（关单前确认支付仍会自动通知商户） | 否 |
| `paid` | 支付成功（触发通知） | 是 |
| `failed` | 支付失败 | 是 |
| `returned` | 网关退单（可重试或关闭） | 否 |
| `reversed` | 已冲正 | 是 |
| `closed` | 订单已关闭（触发通知，商户不可再操作） | 是 |

异常处理时，平台可在人工核实漏单后冲正，已关闭订单也可能收到经审核的支付成功通知。请按订单号与通知状态幂等处理，避免重复履约。错账撤销后查单为 `reversed`，不再推送支付成功通知。
