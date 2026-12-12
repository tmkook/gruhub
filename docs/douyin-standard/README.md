# 抖音充值网关规范（`douyin_pc` / `douyin_h5`）

本目录定义 `payment/src/gateways/douyin/` 下抖音钱包充值适配器的接口契约、配置模板与建单/查单规则。

---

## 1. 适配器注册与目录

全部实现位于 `payment/src/gateways/douyin/`，在 `payment/src/gateways/factory.ts` 中按以下 `adapter_uri` 注册：

| `adapter_uri` | 适配器类 | 端形态 | 说明 |
| --- | --- | --- | --- |
| `douyin_pc` | `DouyinPcAdapter` | PC 桌面端 | 默认返回 `cashdesk_pc` 收银台 URL；配置 `pay_channel` 时自动走收银台 `trade_confirm` 提取微信 `mweb_url`、支付宝 `url` 或聚合扫码链接 |
| `douyin_h5` | `DouyinH5Adapter` | 手机 H5 端 | 建单时指定 `caijing_pay_params` 确认渠道，直接提取微信 `mweb_url` 或支付宝 `url` |

所有抖音请求（用户信息、建单、查单）均必须通过在线核销设备的 WSS 代理（`createDeviceFetch`）发出。

---

## 2. `adapter_config` 配置模板

### 2.1 `douyin_pc`

```json
{
  "host": "www.douyin.com",
  "authorizationUrl": "https://www.douyin.com/pay",
  "pay_channel": "",
  "diamond_id": 888888,
  "way": 0,
  "source": 8,
  "guide_source": "pc_official_website",
  "redirect_url": "https://www.douyin.com/pay?lang=zh-CN",
  "orderExpirySeconds": 300,
  "timeoutMs": 20000,
  "user_agent": "",
  "extra": {},
  "biz_extra": {},
  "queries": {},
  "callbackSecret": ""
}
```

- `pay_channel`（可选）：留空时直接返回 `cashdesk_pc` 收银台 URL；配置为 `wx`、`alipay` 或 `qrcode`（亦支持下单 `payload` 传入覆盖）时，自动调用 `tp-pay.snssdk.com` 收银台确认链路提取直连链接。

### 2.2 `douyin_h5`

```json
{
  "host": "www.douyin.com",
  "authorizationUrl": "https://www.douyin.com/pay",
  "pay_channel": "wx",
  "diamond_id": 666666,
  "way": 0,
  "source": 5,
  "platform": "iphone",
  "redirect_url": "https://www.douyin.com/pay?lang=zh-CN",
  "orderExpirySeconds": 300,
  "timeoutMs": 20000,
  "user_agent": "",
  "caijing_pay_params": {},
  "extra": {},
  "biz_extra": {},
  "queries": {},
  "callbackSecret": ""
}
```

- `pay_channel`：支持 `wx`（别名 `wechat` / `weixin` / `微信`）和 `alipay`（别名 `ali` / `支付宝`），默认 `wx`。
- `createPayin` 阶段若下单 `payload` 传入 `pay_channel` / `pay_type` / `channel`，优先覆盖网关默认 `pay_channel`；预建单 `createPreorder` 使用网关配置的 `pay_channel`。

---

## 3. 建单接口差异（PC vs H5）

两端均通过：
1. `HEAD /webcast/wallet_api/diamond_buy_external_safe` 获取 `x-ware-csrf-token`
2. `POST /webcast/wallet_api/diamond_buy_external_safe/` 携带 `x-secsdk-csrf-token` 建单

| 维度 | `douyin_pc` | `douyin_h5` |
| --- | --- | --- |
| 默认 UA | macOS Chrome | iOS Safari (`iPhone OS 18_5`) |
| 默认 `diamond_id` | `888888` | `666666`（自定义金额档位） |
| 默认 `source` | `8` | `5` |
| 默认 `platform` | `unknown` | `iphone` |
| `recharge_channel` | `{"l1":"web","l2":"pc","l3":"browser"}` | `{"l1":"web","l2":"h5","l3":"browser"}` |
| `extra` 核心字段 | `is_net_bank_pay: 1`, `ab_test_type: "1"` | `domin_type: 1`, `create_pay_type: "1"`, `caijing_pay_params` |

### `douyin_h5` 的 `caijing_pay_params` 映射

| 渠道 | `ptcode` | `channel_support_scene` | 上游 `trade_type` | 提取字段 |
| --- | --- | --- | --- | --- |
| 微信 (`wx`) | `wx` | `WX_H5` | `MWEB` | `data.mweb_url` (`https://wx.tenpay.com/...`) |
| 支付宝 (`alipay`) | `alipay` | `ALI_H5` | `ALI_WAP` | `data.url` / `data.alipay_url` (`https://mclient.alipay.com/...`) |

建单响应中 `data.params` 为 JSON 字符串（内层 `data` 也是 JSON 字符串）：
- 校验外层 `ptcode`（若存在）与请求渠道一致；
- 按渠道严格提取 `https://` 协议的 `mweb_url`（微信）或 `url` / `alipay_url`（支付宝）作为 `payUrl`；
- 若未提取到目标渠道直连链接，抛出 `DouyinApiError`，不回退为 `snssdk1128://` 或收银台占位地址；
- 外层 `cashdesk_url`、`trade_no`、`ptcode`、`trade_type` 保留在 `pay_params` / `raw` 中供排查。

### `douyin_pc` 的收银台确认链路（配置 `pay_channel` 时）

PC 建单返回 `https://tp-pay.snssdk.com/cashdesk_pc?papi_id=<pcPapiId>` 后，依次通过设备 WSS 代理调用 `tp-pay.snssdk.com`：

1. `POST /gateway-cashier/tp.cashier.trade_create`（`scene=pc`，`biz_content={"params":{"papi_id": pcPapiId}}`）获取 `process` 与 `trade_no`；
2. `POST /gateway-cashier/tp.cashier.trade_confirm`（`scene=pc`，`channel_support_scene=WX_NATIVE,PC`，`ptcode=qrcode`）获取聚合二维码链接 `https://tp-pay.snssdk.com/caijing/qrcode/redirect?...&papi_id=<qrPapiId>&use_native=1`；
   - 若 `pay_channel=qrcode`，直接返回该聚合扫码链接；
3. 若 `pay_channel` 为 `wx` 或 `alipay`，使用 `<qrPapiId>` 继续调用：
   - `POST /gateway-cashier/tp.cashier.trade_create`（`scene=h5`）获取 H5 `process` 与 `trade_no`；
   - `POST /gateway-cashier/tp.cashier.trade_confirm`（`scene=h5`，微信 `WX_H5 / wx`，支付宝 `ALI_H5 / alipay`），提取 `mweb_url` 或支付宝 `url`。

---

## 4. 查单与关单规则

- 查单接口两端共用：`GET /webcast/wallet_api/query_order/?aid=1128&order_id=<orderId>&source=3`。
- 状态映射：`status === 1` 且订单号/金额校验通过 → `paid`；`status === 0` → `pending`；`status === 2` → `failed`；其余或接口报错 → `unknown`。
- 登录失效错误码：`20003`、`4005436`，触发 `DouyinAuthExpiredError` 并失效对应核销账号凭证。
- 关单清理码池：`orders.service.ts` 对 `douyin_pc`、`douyin_h5` 在关单事务内将关联的未终态 `agent_pay_codes` 标记为失效（`pay_status = 2, enabled = false`）。
