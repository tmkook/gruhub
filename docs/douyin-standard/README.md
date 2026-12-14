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

### 2.2 入口绑定与风控防护规则（代码内置）

- 每次建单根据账号登录时采集的 `user_agent` 固定绑定单一入口（移动端 UA 绑定 `h5`，桌面端 UA 绑定 `pc`；若目标渠道仅支持单一入口如 `qrcode` 仅支持 `pc`，则使用支持该渠道的首选入口），避免同一账号在 `h5` 与 `pc` 间来回切换导致设备指纹漂移。
- 每次建单仅尝试单一匹配入口，遇上游风控（频繁、违规）、业务拒绝或登录失效时立即中止，不做同账号跨入口二次重试。
- 遇到 `DouyinAuthExpiredError`（`20003` / `4005436`）立即失效账号凭证；遇到其他建单失败（排除设备离线与登录失效）自动将该账号 `ready_status` 置为 `false` 暂停分配（保留登录态，待后台「测试」建单通过后恢复就绪）。
- 账号调度采用 **LRU（最久未下单优先）** 并限制单账号最小建单间隔（20 秒）与单账号未支付有效码池上限（3 笔）；批量预建单在连续建单间增加 3~6 秒随机抖动间隔。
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

- 建单请求统一从 Cookie 提取 `s_v_web_id` 填入 `fp`（缺失时自动生成并同步写入 Cookie），透传 `short_id`、`msToken`，在 `extra` 中附带与当前 UA 平台匹配的 `sharkParams`（`screen_size`、`mouse_area`、`page_stay_time`），并补齐 `Sec-Fetch-*`、`Accept-Language` 等浏览器标准请求头。
- `h5` 入口：建单携带 `caijing_pay_params`（微信 `wx / WX_H5`，支付宝 `alipay / ALI_H5`），从 `data.params` 严格提取 `https://` 协议的 `mweb_url` 或 `url` / `alipay_url`。
- `pc` 入口：建单获得 `cashdesk_pc` 后，若指定渠道则依次通过设备 WSS 代理调用 `tp-pay.snssdk.com` 的 `trade_create` / `trade_confirm` 提取 `qrcode`、`wx` 或 `alipay` 链接。

---

## 5. 查单与关单规则

- 抖音无上游异步回调（`parseCallback` 抛出 `AdapterUnsupportedError`），由 `upstream-poll.service.ts` 定时主动查单推进订单状态。
- 查单接口全入口共用：`GET /webcast/wallet_api/query_order/?aid=1128&order_id=<orderId>&source=3`。
- 状态映射：`status === 1` 且订单号/金额校验通过 → `paid`；`status === 0` → `pending`；`status === 2` → `failed`；其余或接口报错 → `unknown`。
- 登录失效错误码：`20003`、`4005436`，触发 `DouyinAuthExpiredError` 并失效对应核销账号凭证。
- 关单清理码池：`orders.service.ts` 在关单事务内按 `order_id` 直接将关联的未终态 `agent_pay_codes` 标记为失效（`pay_status = 2, enabled = false`），无需耦合具体 `adapter_uri`。

## client-server 与 client-v2 的脚本契约

三端业务参数 ptcode 固定为 cashier、wechat、alipay。上述旧版 payment 的渠道别名不适用于新建单接口。仅在抖音收银台协议内部使用 wx、qrcode。脚本 createOrder 接收 price（正整数分）、ptcode，并据此决定是否确认。cashier 不确认，微信与支付宝按渠道提取链接。queryOrder 对照订单号、金额及支付状态，异常不确认支付。客户端按登录接口提供的 SHA-256 校验脚本，不使用校验失败或已过期的缓存。
