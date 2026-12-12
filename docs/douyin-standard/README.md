# 抖音充值网关规范（`douyin`）

本目录定义 `payment/src/gateways/douyin/` 下抖音钱包充值适配器的接口契约、极简配置与建单/查单规则。

---

## 1. 适配器与入口策略注册

全部实现位于 `payment/src/gateways/douyin/`，在 `payment/src/gateways/factory.ts` 中统一注册为单一 `adapter_uri = "douyin"`（`DouyinAdapter`）。

网关内部通过**入口策略注册表**（`DOUYIN_ENTRIES`）管理各类建单入口，所有抖音协议参数、轮询与容灾切换均在代码内部自控，不暴露到 `adapter_config`：

| 内置入口 `mode` | 支持渠道 | 说明 |
| --- | --- | --- |
| `h5` | `wx`、`alipay` | 手机 H5 建单，通过 `caijing_pay_params` 直接提取微信 `mweb_url` 或支付宝 `url` |
| `pc` | `wx`、`alipay`、`qrcode`、收银台 | PC 桌面端建单；指定渠道时自动走 `tp-pay.snssdk.com` 收银台确认链路提取直连链接 |

> 后续扩展 `app`、`app_h5`、`wx_h5` 等新入口时，只需实现 `DouyinEntryStrategy`（声明 `mode`、`supports(channel)`、`createOrder(ctx)`）并注册进 `DOUYIN_ENTRIES`，轮询、按渠道过滤与失败自动切换自动生效。

所有抖音请求（用户信息、建单、查单）均必须通过在线核销设备的 WSS 代理（`createDeviceFetch`）发出。

---

## 2. 渠道分发与内部轮询规则

### 2.1 渠道分发

建单与预建单的支付渠道由网关自身的 `gateways.pay_type` 决定（不依赖商户下单 `pay_type`）：

- `wx` / `wechat` / `weixin` / `微信` → `wx`
- `alipay` / `ali` / `支付宝` → `alipay`
- `qrcode` / `qr` / `扫码` → `qrcode`
- 留空或 `other` → 未指定渠道（仅匹配支持收银台的入口，当前为 `pc`）

### 2.2 内部入口轮询与故障切换（代码内置）

- 每次建单从 `DOUYIN_ENTRIES` 中自动筛选 `supports(channel) === true` 的入口列表。
- 候选入口数 > 1 时，按网关维度的进程内游标做 Round-Robin 轮询。
- 遇到非登录失效类错误（风控、上游异常、超时）且存在备用入口时，自动依次切换下一入口重试；遇到 `DouyinAuthExpiredError`（`20003` / `4005436`）立即终止并失效账号凭证，不做切换重试。
- 若某个账号在所有可用入口轮询切换后仍建单失败（排除设备离线与登录失效），自动将该账号 `ready_status` 置为 `false` 暂停分配（保留登录态，核实后可手动恢复就绪）。
- 码池 `agent_pay_codes.pay_params` 记录 `mode` 与 `pay_channel`，预建单匹配按 `pay_channel` 匹配。

---

## 3. `adapter_config` 配置模板

仅需配置核销客户端登录页地址（其余协议参数、码池有效期、请求超时、入口轮询与容灾切换均由代码内部及系统设置 `pool_code_expiry_minutes` 统一控制）：

```json
{
  "authorizationUrl": "https://www.douyin.com/pay"
}
```

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `authorizationUrl` | `string` | `"https://www.douyin.com/pay"` | 核销客户端打开的抖音登录页地址 |

---

## 4. 建单协议差异（内置实现参考）

PC 与 H5 均通过 `HEAD /webcast/wallet_api/diamond_buy_external_safe` 获取 `x-ware-csrf-token`，再 `POST /webcast/wallet_api/diamond_buy_external_safe/` 携带 `x-secsdk-csrf-token` 建单：

| 维度 | `pc` 入口 | `h5` 入口 |
| --- | --- | --- |
| 默认 UA | macOS Chrome | iOS Safari (`iPhone OS 18_5`) |
| `diamond_id` | `888888` | `666666`（自定义金额档位） |
| `source` / `platform` | `8` / `unknown` | `5` / `iphone` |
| `recharge_channel` | `{"l1":"web","l2":"pc","l3":"browser"}` | `{"l1":"web","l2":"h5","l3":"browser"}` |

- `h5` 入口：建单携带 `caijing_pay_params`（微信 `wx / WX_H5`，支付宝 `alipay / ALI_H5`），从 `data.params` 严格提取 `https://` 协议的 `mweb_url` 或 `url` / `alipay_url`。
- `pc` 入口：建单获得 `cashdesk_pc` 后，若指定渠道则依次通过设备 WSS 代理调用 `tp-pay.snssdk.com` 的 `trade_create` / `trade_confirm` 提取 `qrcode`、`wx` 或 `alipay` 链接。

---

## 5. 查单与关单规则

- 抖音无上游异步回调（`parseCallback` 抛出 `AdapterUnsupportedError`），由 `upstream-poll.service.ts` 定时主动查单推进订单状态。
- 查单接口全入口共用：`GET /webcast/wallet_api/query_order/?aid=1128&order_id=<orderId>&source=3`。
- 状态映射：`status === 1` 且订单号/金额校验通过 → `paid`；`status === 0` → `pending`；`status === 2` → `failed`；其余或接口报错 → `unknown`。
- 登录失效错误码：`20003`、`4005436`，触发 `DouyinAuthExpiredError` 并失效对应核销账号凭证。
- 关单清理码池：`orders.service.ts` 在关单事务内按 `order_id` 直接将关联的未终态 `agent_pay_codes` 标记为失效（`pay_status = 2, enabled = false`），无需耦合具体 `adapter_uri`。
