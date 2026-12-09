# 系统简述

四方聚合支付平台，核心能力：**网关路由、代收、代付、码池、结算**。

> 本文件定义系统的**业务标准**：核心架构、业务流程、费率规则、结算模型、表结构为最终范本，如有修改必须获得我的批准，不要增加任何与标准无关的修订记录备注等内容。

***

# 整体架构

```
商户(Merchant)
  │
  ├─── 代收(payin) ──→ 订单创建 → 路由匹配 → 网关适配器 → 上游网关
  │                                                                 │
  └─── 代付(payout) ──→ 额度校验 → 订单创建 → 路由匹配 → 网关适配器 → 上游网关
                                                                 │
                                          ◄──────── 回调/查单 ◄───┘
                                                     │
                                              状态更新 → 定时批量结算 → 通知商户
```

核心路由模型：**主通道 → 子通道 → 网关 → 适配器**

| 层级          | 说明                      | 配置表                                        |
| ----------- | ----------------------- | ------------------------------------------ |
| 主通道 Product | 面向商户的业务入口，商户通过主通道编码发起支付 | `main_channels` + `merchant_main_channels` |
| 子通道 Channel | 聚合一类网关，按策略筛选排序          | `sub_channels` + `main_sub_channels`       |
| 网关 Gateway  | 对接上游支付渠道，配置成本与适配参数      | `gateways` + `sub_channel_gateways`        |
| 适配器 Adapter | 统一接口实现（下单/查单/退款/初始化）    | `gateways.adapter_uri` + `adapter_config`  |

***

# 安全机制

| 校验项    | 说明                                                  |
| ------ | --------------------------------------------------- |
| IP 白名单 | 商户应用配置 `allowed_ips`，建单请求来源 IP 必须命中列表（为空则不限制）       |
| 签名验证   | 商户使用 `app_key` 对请求参数签名，平台验签通过后处理                    |
| 应用密钥   | `merchant_apps` 中每个应用独立密钥，**明文存储**（仅限受控环境），创建时只显示一次 |
| 商户隔离   | 所有查询/操作均按 `merchant_id` 隔离                          |

## 应用密钥存储

验签需要服务端用 `app_key` **原文**参与 HMAC 计算，因此**哈希存储不可行**（无法从哈希还原原文）。
当前阶段采用**明文存储**，并遵守以下约束：

明文只存在于 `merchant_apps.app_key`，接口响应与日志**不得输出**（创建时返回一次）

***

# 费率与费用计算

## 费率层级

```
商户费率(merchant_main_channels.fee_rate/fee_fixed)  ← 平台向商户收取或支付
     │
     ▼
网关成本(gateways.fee_rate/fee_fixed)            ← 平台向上游收取或支付
     │
     ▼
平台利润 = 商户费率 - 网关成本
```

- 费率单位 **bp**（1bp = 0.01%）
- 金额单位 **分**（整数，避免浮点精度问题）
- 订单创建时快照费率到 `orders` 表，结算时按快照计算，不受后续配置变更影响

## 计算示例

| 方向        | 商户 | 主通道编码 | 商户费率 | 子通道  | 网关  | 网关成本 | 利润   |
| --------- | -- | ----- | ---- | ---- | --- | ---- | ---- |
| 代收 payin  | A  | 888   | 1%   | 子通道1 | 网关1 | 0.8% | 0.2% |
| 代付 payout | B  | 999   | 2%   | 子通道2 | 网关2 | 1.2% | 0.8% |

### 代收示例（payin 100元）

| 角色    | 金额变化     | 说明              |
| ----- | -------- | --------------- |
| 商户账户  | +99.00 元 | 实际到账 = 100 - 1  |
| 平台手续费 | +1.00 元  | 商户费率 1% × 100   |
| 网关成本  | -0.80 元  | 网关成本 0.8% × 100 |
| 平台利润  | +0.20 元  | 1.00 - 0.80     |

### 代付示例（payout 100元）

| 角色    | 金额变化      | 说明              |
| ----- | --------- | --------------- |
| 商户账户  | -102.00 元 | 实际扣款 = 100 + 2  |
| 平台手续费 | +2.00 元   | 商户费率 2% × 100   |
| 网关成本  | -1.20 元   | 网关成本 1.2% × 100 |
| 平台利润  | +0.80 元   | 2.00 - 1.20     |

## 费率计算公式

```
商户手续费 = amount × fee_rate(bp) / 10000 + fee_fixed
上游成本   = amount × cost_rate(bp) / 10000 + cost_fixed
平台利润   = 商户手续费 - 上游成本

代收结算金额 = amount - 商户手续费
代付扣款金额 = amount + 商户手续费
```

***

# 商户可用额度

代付订单创建前必须校验可用额度，公式：

```
可用额度 = balance + 未结算代收(sum) - 未结算代付(sum)
校验条件：可用额度 > amount + fee_amount
```

- `balance`：商户可用余额（`merchants.balance`）
- 未结算代收：`orders` 中 `direction=payin` 且 `settlement_status='processing'` 的 `settlement_amount` 汇总
- 未结算代付：`orders` 中 `direction=payout` 且 `settlement_status='processing'` 的 `settlement_amount` 汇总

***

# 订单生命周期

## 状态定义

| 状态           | 含义                            | 终态    | 可流转至                       |
| ------------ | ----------------------------- | ----- | -------------------------- |
| `pending`    | 待处理：订单创建成功，尚未发送网关             | 否     | processing                 |
| `processing` | 处理中：已发送网关，等待结果                | 否     | paid / failed / returned   |
| `paid`       | 已支付：网关通知成功                    | **是** | —                          |
| `failed`     | 已失败：网关通知失败                    | 是     | —                          |
| `returned`   | 已退单：代付网关退单                    | 否     | pending（重新分配）、closed（关闭订单） |
| `reversed`   | 已冲正：后台人工冲正，对订单做一次结算修正（仅能冲正一次） | **是** | —                          |
| `closed`     | 已关闭：代付超时关闭或 returned 手动关闭     | **是** | —                          |

- reversed 跳过定时任务，直接更新 merchants.balance + 写 merchant_ledgers。
- close 只有超时或人工触发，只有 pending,processing,returned 状态订单才能关闭，关闭订单要向商户通知退单。
- 已结算（settlement_status=success）：settlement_amount 取反
- 未结算（settlement_status='pending'）：按 correct 金额补记
- 只有 paid 终态订单才进入定时结算流程，其他终态（failed / closed / returned→closed）置 settlement_status=processing，其他终态 settlement_amount=0 保持 pending。
- 代付可用额度校验：统计所有 settlement_status='pending' 的 settlement_amount 汇总，余额与该汇总比较。
- returned → pending 重新分配时：按完整路由匹配重走主通道→子通道→网关，merchant 费率快照重置为新主通道当前配置，fee_rate / fee_fixed / fee_amount / cost_rate / cost_fixed / cost_amount / profit_amount / settlement_amount 全部重算；settlement_status 重置为 pending；订单号不变。
- returned → closed 关闭时：settlement_amount 保持 0，不触发结算。

## 状态更新触发源

| 触发源    | 方向        | 说明               |
| ------ | --------- | ---------------- |
| **回调** | 上游网关 → 平台 | 接收网关异步通知，更新订单状态  |
| **查单** | 平台 → 上游网关 | 主动查询订单状态，与回调结果比对 |
| **过期** | 平台内部定时任务  | 超时关闭订单，归档不再变更    |

***

# 订单处理流程

## 代收订单 (payin)

```
商户建单
  │
  ▼
IP 白名单校验 ──→ 失败：拒绝
  │ 通过
  ▼
签名验证 ──→ 失败：拒绝
  │ 通过
  ▼
匹配主通道(merchant_main_channels) ──→ 未授权：拒绝
  │ 找到费率
  ▼
匹配子通道(main_sub_channels) ──→ 按策略排序
  │
  ▼
匹配网关(sub_channel_gateways) ──→ 金额过滤 → 按优先级/权重排序
  │
  ▼
适配器初始化 ──→ 获取适配器配置
  │
  ▼
适配器下单 ──→ 返回支付链接 pay_url
  │
  ▼
返回商户订单号 + 支付链接
  │
  ▼
[用户完成支付] → 网关回调 → 状态更新 → 定时批量结算入账 → 通知商户
```

## 代付订单 (payout)

```
商户建单
  │
  ▼
IP 白名单校验 ──→ 失败：拒绝
  │ 通过
  ▼
签名验证 ──→ 失败：拒绝
  │ 通过
  ▼
额度校验 ──→ 余额不足：拒绝
  │ 通过
  ▼
匹配主通道(merchant_main_channels) ──→ 未授权：拒绝
  │ 找到费率
  ▼
匹配子通道(main_sub_channels) ──→ 按策略排序
  │
  ▼
匹配网关(sub_channel_gateways) ──→ 金额过滤 → 按优先级/权重排序
  │
  ▼
适配器初始化 ──→ 获取适配器配置
  │
  ▼
适配器下单 ──→ 提交代付请求
  │
  ▼
返回商户订单号
  │
  ▼
[网关处理代付] → 网关回调 → 状态更新 → 定时批量结算入账 → 通知商户
```

***

# 三级路由匹配逻辑

## 第一步：主通道匹配

根据商户请求的主通道编码，从 `merchant_main_channels` 查找：

- 商户是否授权该主通道
- 方向（direction）是否匹配
- 获取商户费率（fee_rate / fee_fixed）

## 第二步：子通道匹配

从 `main_sub_channels` 获取该主通道关联的所有子通道，按以下条件筛选：

- 子通道启用状态（`enabled=true`）
- 按优先级（`priority`）排序，同优先级按权重（`weight`）加权随机

## 第三步：网关匹配

从 `sub_channel_gateways` 获取子通道关联的所有网关，按以下条件筛选：

- 网关启用状态（`enabled=true`）
- 币种匹配
- 金额过滤：
  - 若 `allowed_amount` 非空，订单金额必须在列表中（优先）
  - 否则检查 `min_amount` ≤ 订单金额 ≤ `max_amount`（`max_amount=0` 表示不限）
- 支付方向（`direction`）匹配
- 支付方式（`pay_type`）匹配
- 按 `main_sub_channels.strategy` 排序：

| 策略        | 说明                  |
| --------- | ------------------- |
| `quality` | 按成功率排序（优先历史成功率高的网关） |
| `speed`   | 按响应时间排序（优先响应快的网关）   |
| `fee`     | 按成本排序（优先低成本网关）      |
| `idle`    | 按分配数排序（优先当前订单量少的网关） |
| `even`    | 均衡分配（轮询）            |

## 第四步：适配器调用

选中网关后，通过 `adapter_uri` 加载适配器实现：

- 调用初始化接口，传入 `adapter_config` 获取运行时配置
- 适配器必须实现统一接口：下单、查单、退款
- 网关不支持的操作，适配器返回「暂不支持该功能」

## 失败降级与重试

下单失败或 returned 状态重试时，按以下策略降级：

```
路由选中网关下单
  │
  ├── 成功 → 返回 pay_url / 等待回调
  │
  └── 失败（网络/响应/网关返回错误）
        │
        ▼
同子通道内按策略选下一个网关（跳过已失败的）
        │
        ├── 有可用网关 → 重试下单（订单 pay_status 保持 pending）
        │
        ├── 同子通道全部失败 → 降级到下一个优先级的子通道，重新走网关匹配
        │
        └── 所有子通道全部失败 → 订单标记 failed，通知商户
```

returned 状态重试时**重新走完整路由匹配**（不从上次选中的网关开始），因为：

- 原网关可能已被禁用或成功率已下降
- 原子通道可能有新的可用网关
- 重试时网关排序可能已变化（quality/speed/fee 策略是动态的）

***

# 结算

## 结算状态

`orders.settlement_status` 有四种状态，默认 `pending`：

| 状态 | 含义 | 进入条件 |
| --- | --- | --- |
| `pending` | 默认，无结算需求（未进入 paid 终态） | 订单创建默认值 |
| `processing` | 结算中，待定时任务处理 | paid 终态到达时置为 processing |
| `success` | 已入账 | 定时结算任务完成入账 |
| `failed` | 入账失败 | 定时结算任务失败，需人工介入或重试 |

## 费用字段

`fee_amount` / `cost_amount` / `profit_amount` 在**建单时一次性计算完毕**（公式见「费率与费用计算」），结算时只读不写。

`settlement_amount` 取值规则：

| pay_status | settlement_amount    | 说明     |
| ----------- | --------------------- | ------ |
| paid（代收）    | `amount - fee_amount` | 定时结算入账 |
| paid（代付）    | `amount + fee_amount` | 定时结算入账 |
| reversed    | 见上方 reversed 规则       | —      |
| 其他终态        | 0                     | 无结算需求  |

`profit_amount` 存在 `orders` 上，平台利润通过 `SUM(profit_amount)` 统计，无需独立账单表。

## 结算模型：orders → balance → ledger

结算链路**跳过独立账单表**，订单终态后直接由定时任务从 orders 入账。

```
订单终态（paid）
  │ 立即置 settlement_status = processing
  ▼
定时批量结算（每小时或 settings.settlement_cron 配置）
  │
  │ [条件更新抢占订单 — 原子操作]
  │ UPDATE orders SET settlement_status = 'success'
  │ WHERE id IN (...) AND settlement_status = 'processing'
  │ RETURNING *;
  │
  │ [按 merchant_id 聚合 settlement_amount]
  │ 每个 merchant 计算净变动：
  │   net_amount = Σ(settlement_amount)  — 代收为正，代付为负
  │
  │ [按商户独立事务入账]
  │ UPDATE merchants
  │ SET balance += net_amount
  │ WHERE id = ?;
  │
  │ INSERT merchant_ledgers（每个商户写一条汇总流水）
  │   merchant_id / event_type='settlement' / event_amount
  │   balance_before / balance_after / remark
  │
  ▼
结算完成
```

- 代付场景手续费已包含在 `settlement_amount` 里，不拆分独立入账。平台利润直接从 `orders.profit_amount` 聚合即可。
- reversed 为后台人工操作，跳过定时任务实时入账，详见「订单生命周期 → 状态定义」reversed 规则。

## 并发控制

多 worker 并发执行批量结算时，**条件更新天然具备抢占语义**：

```sql
BEGIN;
WITH batch AS (
  SELECT id FROM orders
  WHERE settlement_status = 'processing'
  ORDER BY id
  LIMIT 5000
  FOR UPDATE SKIP LOCKED
)
UPDATE orders
SET settlement_status = 'success'
WHERE id IN (SELECT id FROM batch)
  AND settlement_status = 'processing'
RETURNING *;
COMMIT;
```

| 设计点 | 做法 |
| --- | --- |
| 抢占粒度 | order 行（一个订单只被一个 worker 完整处理） |
| 防重入 | `WHERE settlement_status='processing'` 条件更新，已被其他 worker 处理的不受影响 |
| 三态流转 | processing → success / failed，崩溃恢复时重新捞 processing 即可 |

## 崩溃恢复

- 事务提交前崩溃：订单保持 processing，下次定时任务照常捞起
- 事务提交后崩溃：订单已变 success，不会被重复处理
- 商户余额更新在同一事务内，保证订单结算与余额变更的原子性

## 结算异常处理

| 异常 | 处理方式 |
| --- | --- |
| 商户余额不足（代付场景） | 该商户本次所有 processing 订单标记 `settlement_status=failed`，不影响其他商户继续结算 |
| DB 连接中断 | 事务回滚，订单保持 processing，下次定时任务重新捞起 |
| 单个商户结算失败 | 批量按商户独立事务，失败只影响自身，其他商户正常入账 |

# 通知机制

## 通知类型

| 类型          | 方向        | 来源 | 目标 | 日志表                                       |
| ----------- | --------- | -- | -- | ----------------------------------------- |
| 回调 callback | 上游网关 → 平台 | 网关 | 平台 | `order_request_logs` (log_type=callback) |
| 通知 notify   | 平台 → 商户   | 平台 | 商户 | `order_request_logs` (log_type=notify)   |

## 通知内容

回调/通知的核心数据：订单号、订单状态、金额、币种、时间戳、签名。

## 通知重试

- 商户通知失败时自动重试，记录 `notify_count`
- 最终仍失败则 `notify_status=failed`，需人工介入重试

## 回调幂等性

上游网关必然重复推送回调，必须保证幂等处理：

| 场景                            | 处理方式                                                                |
| ----------------------------- | ------------------------------------------------------------------- |
| 同一 `order_no` 收到重复 paid 回调    | 订单已是终态 → 记录 `order_request_logs.result=duplicate`，直接返回 success      |
| 同一 `order_no` 先 paid 后 failed | 已进入终态的状态不可被逆向覆盖。记录日志，返回 success，不做状态变更                              |
| 已 `processing` 的订单收到 paid 回调  | 正常更新 → paid，  返回 success                                            |
| 查单与回调结果不一致                    | 以**终态优先**：若查单拿到终态而回调还是 processing，以查单结果为准；若回调已终态则忽略查单 processing 结果 |

## 网关回调处理流程

```
收到上游回调
  │
  ▼
验签 ──→ 失败：记录 error，返回 400
  │ 通过
  ▼
查单(order_no) ──→ 不存在：记录 error，返回 404
  │ 存在
  ▼
判断订单 pay_status
  ├── 已是终态 ──→ 记录 duplicate 日志，返回 200（幂等返回）
  └── 非终态 ──→ 更新订单状态，触发后续动作
                  ├── paid → 查单确认 → 置 settlement_status=processing + 状态更新 + 通知商户
                  ├── failed/returned  → 状态更新
                  └── other  → 仅记录
```

***

# 统计

| 统计表                    | 维度                  | 说明                  |
| ---------------------- | ------------------- | ------------------- |
| `merchant_daily_stats` | 商户 → 主通道 → 子通道 → 网关 | 商户交易汇总，上级维度是下级维度的汇总 |
| `gateway_daily_stats`  | 网关                  | 网关交易汇总              |

统计指标：订单数、成功/失败笔数、成功/失败金额、手续费、成本、成功率（bp）。

***

# 通用约定

| 约定项  | 规则                                   |
| ---- | ------------------------------------ |
| 表名   | snake_case 复数小写                     |
| 字段名  | snake_case 单数小写                     |
| 费率单位 | bp（1bp = 0.01%,整数无负数）                |
| 金额单位 | 分（整数无负数）                             |
| 币种   | VARCHAR(3)；配置类表默认 USD，订单类表必填         |
| 开关字段 | BOOLEAN；配置类 `enabled` 默认 TRUE        |
| 状态字段 | VARCHAR(24)，程序控制枚举                   |
| 时间存储 | UTC timestamptz                      |
| 统计日期 | INTEGER，格式 YYYYMMDD（如 20260222）整数无负数 |
| 扩展信息 | JSONB                                |
| 密钥   | VARCHAR(255) 明文存储，创建时只显示一次           |
| 外键   | 统一 `ON DELETE CASCADE`               |
| 软删除  | `deleted_at` 非空表示已删除                 |
| 数据归档 | 所有软删除数据 90 天后硬删除                     |

## 全表公共字段

| 字段           | 类型                 | 可空 | 默认    | 说明    |
| ------------ | ------------------ | -- | ----- | ----- |
| `id`         | SERIAL PRIMARY KEY | 否  | —     | 主键    |
| `created_at` | timestamptz        | 否  | now() | 创建时间  |
| `updated_at` | timestamptz        | 否  | now() | 更新时间  |
| `deleted_at` | timestamptz        | 是  | NULL  | 软删除标记 |

***

# 数据库表结构模型

## `settings` 配置

系统配置和字典，运营中可动态修改的配置项新增在这里。

| 字段        | 类型           | 可空 | 默认   | 说明     |
| --------- | ------------ | -- | ---- | ------ |
| `key`     | VARCHAR(255) | 否  | —    | 键名（唯一） |
| `name`    | VARCHAR(64)  | 否  | —    | 配置名称   |
| `value`   | VARCHAR(128) | 否  | —    | 配置值    |
| `remark`  | VARCHAR(64)  | 否  | —    | 备注     |
| `enabled` | BOOLEAN      | 否  | true | 是否启用   |

## `merchants` 商户

后台添加商户，或商户注册时创建。
`legal_entity_type` 枚举：company 公司的 / individual 个体的 / personal 个人的。

| 字段                    | 类型           | 可空 | 默认    | 说明                  |
| --------------------- | ------------ | -- | ----- | ------------------- |
| `username`            | VARCHAR(64)  | 否  | —     | 用户名（唯一）             |
| `password`            | VARCHAR(255) | 否  | —     | 密码（哈希）              |
| `full_name`           | VARCHAR(128) | 否  | —     | 商户名称                |
| `short_name`          | VARCHAR(64)  | 否  | —     | 商户简称                |
| `legal_name`          | VARCHAR(64)  | 否  | —     | 法人姓名                |
| `legal_phone`         | VARCHAR(32)  | 否  | —     | 法人手机号               |
| `legal_email`         | VARCHAR(128) | 否  | —     | 法人邮箱                |
| `legal_idcard`        | VARCHAR(255) | 否  | —     | 法人身份证号              |
| `legal_address`       | VARCHAR(255) | 否  | —     | 法人联系地址              |
| `legal_license`       | VARCHAR(128) | 是  | NULL  | 法人营业执照号（个人主体为空）     |
| `legal_entity_type`   | VARCHAR(24)  | 否  | —     | 主体类型                |
| `legal_idcard_photo`  | VARCHAR(512) | 是  | NULL  | 法人身份证照片URL          |
| `legal_license_photo` | VARCHAR(512) | 是  | NULL  | 法人营业执照照片URL（个人主体为空） |
| `contract_agreed`     | BOOLEAN      | 否  | false | 是否已阅读并同意合同          |
| `currency`            | VARCHAR(3)   | 否  | —     | 币种（商户唯一）            |
| `balance`             | INTEGER      | 否  | 0     | 可用余额                |
| `enabled`             | BOOLEAN      | 否  | true  | 是否启用                |

## `main_channels` 主通道

主通道表，用于聚合子通道，授权商户向 code 编码请求支付、轮询子通道。

| 字段        | 类型           | 可空 | 默认   | 说明        |
| --------- | ------------ | -- | ---- | --------- |
| `code`    | VARCHAR(64)  | 否  | —    | 主通道编码（唯一） |
| `name`    | VARCHAR(128) | 否  | —    | 主通道名称     |
| `remark`  | VARCHAR(255) | 否  | —    | 备注        |
| `enabled` | BOOLEAN      | 否  | true | 是否启用      |

## `sub_channels` 支付子通道

支付子通道表，用于聚合网关，筛选符合条件的网关。

| 字段        | 类型           | 可空 | 默认   | 说明    |
| --------- | ------------ | -- | ---- | ----- |
| `name`    | VARCHAR(128) | 否  | —    | 子通道名称 |
| `remark`  | VARCHAR(255) | 否  | —    | 备注    |
| `enabled` | BOOLEAN      | 否  | true | 是否启用  |

## `gateways` 支付网关

支付网关表，配置网关方向、成本与适配参数；一个网关只服务一个方向。

| 字段               | 类型           | 可空 | 默认      | 说明             |
| ---------------- | ------------ | -- | ------- | -------------- |
| `name`           | VARCHAR(128) | 否  | —       | 网关名称           |
| `currency`       | VARCHAR(3)   | 否  | 'USD'   | 币种             |
| `direction`      | VARCHAR(24)  | 否  | 'payin' | 支付方向           |
| `pay_type`       | VARCHAR(32)  | 否  | 'other' | 支付方式           |
| `fee_rate`       | INTEGER      | 否  | 0       | 每笔费率（bp，上游成本）  |
| `fee_fixed`      | INTEGER      | 否  | 0       | 每笔固定费用（分，上游成本） |
| `icon_url`       | VARCHAR(128) | 否  | —       | 网关图标URL        |
| `adapter_uri`    | VARCHAR(256) | 否  | —       | 适配器URI         |
| `adapter_config` | JSONB        | 否  | —       | 适配器配置          |
| `remark`         | VARCHAR(255) | 否  | —       | 网关备注           |
| `enabled`        | BOOLEAN      | 否  | true    | 是否启用           |

## `orders` 订单

记录商户代收、代付订单信息。
`pay_status` 枚举见「订单状态流转」；`settlement_status` 枚举见「结算章节」；`notify_status` 枚举：pending / success / failed。

| 字段                  | 类型           | 可空 | 默认        | 说明                                                      |
| ------------------- | ------------ | -- | --------- | ------------------------------------------------------- |
| `merchant_id`       | INTEGER      | 否  | —         | 商户ID                                                    |
| `main_channel_id`   | INTEGER      | 是  | NULL      | 主通道ID                                                   |
| `sub_channel_id`    | INTEGER      | 是  | NULL      | 子通道ID                                                   |
| `gateway_id`        | INTEGER      | 是  | NULL      | 网关ID                                                    |
| `app_id`            | VARCHAR(32)  | 是  | NULL      | 下单应用（通知签名与回调地址按应用定位）                                    |
| `merchant_no`       | VARCHAR(64)  | 否  | —         | 商户订单号（商户侧唯一）                                            |
| `gateway_no`        | VARCHAR(128) | 是  | NULL      | 上游订单号（网关侧唯一）                                            |
| `order_no`          | VARCHAR(64)  | 否  | —         | 系统订单号（系统唯一）                                             |
| `currency`          | VARCHAR(3)   | 否  | —         | 币种                                                      |
| `amount`            | INTEGER      | 否  | —         | 订单金额                                                    |
| `payload`           | JSONB        | 是  | NULL      | 支付数据（含代付收款信息）                                           |
| `extra`             | JSONB        | 是  | NULL      | 扩展数据                                                    |
| `notify_url`        | TEXT         | 是  | NULL      | 通知地址                                                    |
| `notify_count`      | INT          | 否  | 0         | 商户通知次数                                                  |
| `notify_status`     | VARCHAR(24)  | 否  | 'pending' | 商户通知状态                                                  |
| `pay_url`           | TEXT         | 是  | NULL      | 支付链接（未生成时为空）                                            |
| `pay_type`          | VARCHAR(32)  | 否  | 'other'   | 支付方式                                                    |
| `pay_status`        | VARCHAR(24)  | 否  | 'pending' | 处理状态                                                    |
| `direction`         | VARCHAR(24)  | 否  | 'payin'   | 支付方向                                                    |
| `fee_rate`          | INTEGER      | 否  | 0         | 商户计费费率（bp，建单时计算快照）                                      |
| `fee_fixed`         | INTEGER      | 否  | 0         | 商户固定费用（分，建单时计算）                                         |
| `fee_amount`        | INTEGER      | 否  | 0         | 商户手续费（建单时计算）                                            |
| `cost_rate`         | INTEGER      | 否  | 0         | 上游成本费率（bp，建单时快照）                                        |
| `cost_fixed`        | INTEGER      | 否  | 0         | 上游固定成本（分，建单时计算）                                         |
| `cost_amount`       | INTEGER      | 否  | 0         | 上游成本（建单时计算）                                             |
| `profit_amount`     | INTEGER      | 否  | 0         | 平台利润 = fee_amount - cost_amount（建单时计算）                |
| `settlement_amount` | INTEGER      | 否  | 0         | 结算金额（建单时计算，冲正时取反）                                       |
| `settlement_status` | VARCHAR(24)  | 否  | 'pending' | 结算状态（pending 默认无结算 / processing 结算中 / success 已入账 / failed 入账失败） |
| `paid_at`           | timestamptz  | 是  | NULL      | 支付完成时间                                                  |
| `failed_at`         | timestamptz  | 是  | NULL      | 失败/退回/冲正时间                                              |
| `settlement_at`     | timestamptz  | 是  | NULL      | 结算完成时间                                                  |
| `expires_at`        | timestamptz  | 是  | NULL      | 过期时间（代付）                                                |

## `merchant_ledgers` 商户账单

每个事件记录一条账单，只增加不修改。

| 事件类型       | 说明                                               |
| ---------- | ------------------------------------------------ |
| deposit    | 后台给商户充值（merchants.balance + amount）              |
| settlement | 定时批量结算入账（merchants.balance + net_amount）        |
| reversal   | 后台人工冲正（merchants.balance - 原 settlement_amount） |
| adjustment | 后台人工调整（盈亏补齐等）                                    |

平台利润（profit_amount）不在流水里，通过 `SUM(orders.profit_amount)` 按商户+时间聚合统计。

| 字段               | 类型                 | 可空 | 默认    | 说明    |
| ---------------- | ------------------ | -- | ----- | ----- |
| `id`             | SERIAL PRIMARY KEY | 否  | —     | 主键    |
| `merchant_id`    | INTEGER            | 否  | —     | 商户ID  |
| `event_type`     | VARCHAR(16)        | 否  | —     | 事件类型  |
| `event_amount`   | INTEGER            | 否  | 0     | 事件金额  |
| `balance_before` | INTEGER            | 否  | 0     | 事件前余额 |
| `balance_after`  | INTEGER            | 否  | 0     | 事件后余额 |
| `remark`         | VARCHAR(255)       | 否  | —     | 备注    |
| `created_at`     | timestamptz        | 否  | now() | 创建时间  |

## `merchant_apps` 商户应用

商户对接应用，每个应用一个密钥，用于安全验证和回调。

| 字段            | 类型           | 可空 | 默认   | 说明              |
| ------------- | ------------ | -- | ---- | --------------- |
| `merchant_id` | INTEGER      | 否  | —    | 商户ID            |
| `app_id`      | VARCHAR(32)  | 否  | —    | 应用ID            |
| `app_key`     | VARCHAR(255) | 否  | —    | 应用密钥（明文，仅创建时返回） |
| `app_name`    | VARCHAR(64)  | 否  | —    | 应用名称            |
| `remark`      | VARCHAR(255) | 否  | —    | 应用备注            |
| `notify_url`  | VARCHAR(512) | 是  | NULL | 回调地址            |
| `allowed_ips` | CIDR[]      | 是  | NULL | 允许的IP列表（为空不限制）  |
| `enabled`     | BOOLEAN      | 否  | true | 是否启用            |

## `merchant_main_channels` 商户主通道

商户主通道表，按支付方向授权商户使用主通道并计费；商户计费以本表为准，子通道成本见 gateways。

| 字段                | 类型          | 可空 | 默认      | 说明        |
| ----------------- | ----------- | -- | ------- | --------- |
| `merchant_id`     | INTEGER     | 否  | —       | 商户ID      |
| `main_channel_id` | INTEGER     | 否  | —       | 主通道ID     |
| `fee_rate`        | INTEGER     | 否  | 0       | 每笔费率（bp）  |
| `fee_fixed`       | INTEGER     | 否  | 0       | 每笔固定费用（分） |
| `direction`       | VARCHAR(24) | 否  | 'payin' | 支付方向      |
| `enabled`         | BOOLEAN     | 否  | true    | 是否启用      |

## `main_sub_channels` 主通道子通道关联

主通道子通道关联表，设置每个主通道下对应子通道的网关排序策略、子通道优先级、子通道权重等。
策略类型：quality 成功率 / speed 响应 / fee 低价 / idle 分配数 / even 均衡

| 字段                | 类型          | 可空 | 默认        | 说明     |
| ----------------- | ----------- | -- | --------- | ------ |
| `main_channel_id` | INTEGER     | 否  | —         | 主通道ID  |
| `sub_channel_id`  | INTEGER     | 否  | —         | 子通道ID  |
| `strategy`        | VARCHAR(24) | 否  | 'quality' | 网关排序策略 |
| `priority`        | INTEGER     | 否  | 1         | 子通道优先级 |
| `weight`          | INTEGER     | 否  | 1         | 子通道权重  |
| `enabled`         | BOOLEAN     | 否  | true      | 是否启用   |

## `sub_channel_gateways` 子通道网关关联

子通道网关关联表，设置网关的金额过滤条件、优先级和权重。

| 字段               | 类型         | 可空 | 默认   | 说明                                     |
| ---------------- | ---------- | -- | ---- | -------------------------------------- |
| `sub_channel_id` | INTEGER    | 否  | —    | 子通道ID                                  |
| `gateway_id`     | INTEGER    | 否  | —    | 网关ID                                   |
| `min_amount`     | INTEGER    | 否  | 0    | 订单最小金额                                 |
| `max_amount`     | INTEGER    | 否  | 0    | 订单最大金额（0 表示不限）                         |
| `allowed_amount` | INTEGER[] | 是  | NULL | 接受订单金额（非空时优先于 min_amount/max_amount） |
| `priority`       | INTEGER    | 否  | 1    | 优先级                                    |
| `weight`         | INTEGER    | 否  | 1    | 权重                                     |
| `enabled`        | BOOLEAN    | 否  | true | 是否启用                                   |

## `order_request_logs` 订单请求日志

记录上游回调与商户通知的请求/响应，按 log_type 区分；验签、IP 等校验失败的原因写入 response_body。
log_type 枚举：callback 上游回调 / notify 商户通知；result 枚举：success / failed / duplicate。

| 字段              | 类型           | 可空 | 默认   | 说明     |
| --------------- | ------------ | -- | ---- | ------ |
| `order_id`      | INTEGER      | 否  | —    | 订单ID   |
| `order_no`      | VARCHAR(64)  | 否  | —    | 订单号    |
| `log_type`      | VARCHAR(24)  | 否  | —    | 类型     |
| `request_url`   | TEXT         | 否  | —    | 请求地址   |
| `request_body`  | TEXT         | 否  | —    | 请求报文   |
| `response_code` | INT          | 是  | NULL | 响应状态码  |
| `response_body` | TEXT         | 是  | NULL | 响应报文   |
| `duration_ms`   | INT          | 是  | NULL | 耗时（毫秒） |
| `result`        | VARCHAR(24)  | 否  | —    | 结果     |
| `error`         | VARCHAR(255) | 是  | NULL | 失败原因   |

## `merchant_daily_stats` 商户日统计

商户交易汇总，统计商户每天的主通道、子通道、网关维度的订单数据，上级维度是下级维度的汇总。

| 字段                    | 类型          | 可空 | 默认      | 说明                   |
| --------------------- | ----------- | -- | ------- | -------------------- |
| `merchant_id`         | INTEGER     | 否  | —       | 商户ID                 |
| `main_channel_id`     | INTEGER     | 是  | NULL    | 主通道ID；NULL 表示不含主通道维度 |
| `sub_channel_id`      | INTEGER     | 是  | NULL    | 子通道ID；NULL 表示不含子通道维度 |
| `gateway_id`          | INTEGER     | 是  | NULL    | 网关ID；NULL 表示不含网关维度   |
| `currency`            | VARCHAR(3)  | 否  | —       | 币种                   |
| `direction`           | VARCHAR(24) | 否  | 'payin' | 支付方向                 |
| `order_count`         | INTEGER     | 否  | 0       | 订单数                  |
| `success_count`       | INTEGER     | 否  | 0       | 成功笔数                 |
| `failed_count`        | INTEGER     | 否  | 0       | 失败笔数（含退回）            |
| `success_amount`      | INTEGER     | 否  | 0       | 成功金额                 |
| `failed_amount`       | INTEGER     | 否  | 0       | 失败金额                 |
| `success_fee_amount`  | INTEGER     | 否  | 0       | 成功手续费                |
| `failed_fee_amount`   | INTEGER     | 否  | 0       | 失败手续费                |
| `success_cost_amount` | INTEGER     | 否  | 0       | 成功成本手续费              |
| `failed_cost_amount`  | INTEGER     | 否  | 0       | 失败成本手续费              |
| `success_rate`        | SMALLINT    | 否  | 0       | 成功率（bp，0-10000）      |
| `stat_date`           | INTEGER     | 否  | —       | 统计日期                 |

## `gateway_daily_stats` 网关日统计

网关交易汇总，统计网关每天的订单数据。

| 字段                    | 类型         | 可空 | 默认 | 说明              |
| --------------------- | ---------- | -- | -- | --------------- |
| `gateway_id`          | INTEGER    | 否  | —  | 网关ID            |
| `currency`            | VARCHAR(3) | 否  | —  | 币种              |
| `order_count`         | INTEGER    | 否  | 0  | 订单数             |
| `success_count`       | INTEGER    | 否  | 0  | 成功笔数            |
| `failed_count`        | INTEGER    | 否  | 0  | 失败笔数（含退回）       |
| `success_amount`      | INTEGER    | 否  | 0  | 成功金额            |
| `failed_amount`       | INTEGER    | 否  | 0  | 失败金额            |
| `success_fee_amount`  | INTEGER    | 否  | 0  | 成功手续费           |
| `failed_fee_amount`   | INTEGER    | 否  | 0  | 失败手续费           |
| `success_cost_amount` | INTEGER    | 否  | 0  | 成功成本手续费         |
| `failed_cost_amount`  | INTEGER    | 否  | 0  | 失败成本手续费         |
| `success_rate`        | SMALLINT   | 否  | 0  | 成功率（bp，0-10000） |
| `stat_date`           | INTEGER    | 否  | —  | 统计日期            |

## `agents` 代理人

代收网关的代理人（用于码池代收场景）

| 字段            | 类型                 | 可空 | 默认   | 说明             |
| ------------- | ------------------ | -- | ---- | -------------- |
| `id`          | SERIAL PRIMARY KEY | 否  | —    | 主键             |
| `gateway_id`  | INTEGER            | 否  | —    | 网关ID           |
| `nickname`    | VARCHAR(64)        | 否  | —    | 代理人名称          |
| `balance`     | INTEGER            | 否  | 0    | 余额             |
| `currency`    | VARCHAR(3)         | 否  | —    | 币种             |
| `min_amount`  | INTEGER            | 否  | 0    | 订单最小金额         |
| `max_amount`  | INTEGER            | 否  | 0    | 订单最大金额（0 表示不限） |
| `daily_limit` | INTEGER            | 否  | 0    | 每日最大金额（0 表示不限） |
| `enabled`     | BOOLEAN            | 否  | true | 是否启用           |

## `agent_proxies` 代理人代理节点设备

代理人网关代理节点设备

| 字段              | 类型                 | 可空 | 默认    | 说明     |
| --------------- | ------------------ | -- | ----- | ------ |
| `id`            | SERIAL PRIMARY KEY | 否  | —     | 主键     |
| `gateway_id`    | INTEGER            | 否  | —     | 网关ID   |
| `agent_id`      | INTEGER            | 否  | —     | 代理人ID  |
| `device_name`   | VARCHAR(64)        | 否  | —     | 设备名称   |
| `device_model`  | VARCHAR(64)        | 否  | —     | 设备型号   |
| `ping_ms`       | INTEGER            | 否  | 0     | Ping时间 |
| `priority`      | INTEGER            | 否  | 0     | 优先级    |
| `weight`        | INTEGER            | 否  | 0     | 权重     |
| `region`        | VARCHAR(3)         | 否  | —     | 区域     |
| `city`          | VARCHAR(64)        | 否  | —     | 城市     |
| `online_status` | BOOLEAN            | 否  | false | 在线状态   |
| `ready_status`  | BOOLEAN            | 否  | false | 准备状态   |
| `enabled`       | BOOLEAN            | 否  | true  | 是否启用   |

## `agent_accounts` 代理人账户

代理人网关账户

| 字段           | 类型                 | 可空 | 默认   | 说明          |
| ------------ | ------------------ | -- | ---- | ----------- |
| `id`         | SERIAL PRIMARY KEY | 否  | —    | 主键          |
| `gateway_id` | INTEGER            | 否  | —    | 网关ID        |
| `agent_id`   | INTEGER            | 否  | —    | 代理人ID       |
| `proxy_id`   | INTEGER            | 否  | —    | 代理人代理节点设备ID |
| `nickname`   | VARCHAR(64)        | 否  | —    | 账号名称        |
| `avatar`     | INTEGER            | 否  | 0    | 头像          |
| `balance`    | INTEGER            | 否  | 0    | 余额          |
| `cookie`     | TEXT               | 否  | —    | Cookie      |
| `extra`      | TEXT               | 否  | —    | 额外信息        |
| `priority`   | INTEGER            | 否  | 0    | 优先级         |
| `weight`     | INTEGER            | 否  | 0    | 权重          |
| `enabled`    | BOOLEAN            | 否  | true | 是否启用        |

## `agent_pay_codes` 代理人支付码池

代理人支付码池，用于生成支付码。
没有 order_id 的为预订单，预订单超时失效。
支付网关支付优先匹配预订单 amount == pay_amount and pay_expires > current_time。
如果没有匹配到预订单，则创建新的支付码订单。
一但分配了 order_id 每 20 秒查询一次支付状态，一直到订单失效。

| 字段            | 类型                 | 可空 | 默认    | 说明                         |
| ------------- | ------------------ | -- | ----- | -------------------------- |
| `id`          | SERIAL PRIMARY KEY | 否  | —     | 主键                         |
| `gateway_id`  | INTEGER            | 否  | —     | 网关ID                       |
| `account_id`  | INTEGER            | 否  | —     | 代理人账户ID                    |
| `agent_id`    | INTEGER            | 否  | —     | 代理人ID                      |
| `proxy_id`    | INTEGER            | 否  | —     | 代理人代理节点设备ID                |
| `order_id`    | INTEGER            | 是  | NULL  | 关联订单ID；NULL 为预订单（尚未分配正式订单） |
| `pay_url`     | TEXT               | 否  | —     | 支付URL                      |
| `pay_params`  | TEXT               | 否  | —     | 支付订单参数                     |
| `pay_query`   | TEXT               | 否  | —     | 支付查单结果                     |
| `pay_amount`  | INTEGER            | 否  | —     | 支付金额                       |
| `pay_expires` | INTEGER            | 否  | —     | 支付过期时间                     |
| `pay_status`  | BOOLEAN            | 否  | false | 支付状态                       |
| `enabled`     | BOOLEAN            | 否  | true  | 是否启用(过期关闭)                 |
