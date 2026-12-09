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
  └─── 代付(payout) ──→ 路由匹配 → 校验并占额建单 → 网关适配器 → 上游网关
                                                                 │
                                          ◄──────── 回调/查单 ◄───┘
                                                     │
                                              paid / closed → 通知商户；paid → 定时结算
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
平台利润 = 商户手续费 - 网关成本
```

- 费率单位 **bp**（1bp = 0.01%）
- 金额单位 **分**；商户手续费和上游成本分别向上取整到分
- 订单创建时快照费率到 `orders` 表，结算时使用快照金额，不受后续配置变更影响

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
商户手续费 = ceil(amount × fee_rate / 10000) + fee_fixed
上游成本   = ceil(amount × cost_rate / 10000) + cost_fixed
平台利润   = 商户手续费 - 上游成本

代收结算金额 = amount - 商户手续费
代付扣款金额 = amount + 商户手续费
```

***

# 商户可用额度

```
可用额度 = merchants.balance + 待结算代收净额 − 已占用代付金额
建单条件：可用额度 > amount + fee_amount
```

- 代收只计 `paid + processing` 的 `settlement_amount`。代付从建单起占用本金和手续费，计入 `pay_status IN (pending, processing)` 及已支付但尚未入账的代付（含结算失败待处理）。
- 取得费率后，在同一事务内锁定商户、校验额度并写入占额订单。确认失败、退单或关闭时释放，支付成功后持续占用至入账扣款。

***

# 订单生命周期

## 状态定义

| 支付状态 | 含义 | 可流转至 |
| --- | --- | --- |
| `pending` | 已建单，尚未受理 | processing / failed / closed |
| `processing` | 已提交，等待上游确认 | paid / failed / returned / closed |
| `paid` | 已支付 | reversed（人工撤销） |
| `failed` | 已确认失败 | paid（人工核实上游实际成功） |
| `returned` | 代付网关确认退单 | pending（重试）/ closed |
| `reversed` | 已撤销支付入账或待入账金额 | — |
| `closed` | 未支付且已关闭 | — |

- 首次进入 `paid` 时，同一事务置 `settlement_status=processing`。人工纠正误判的失败订单时，从原费用快照恢复结算金额，按成功订单入账一次。
- `failed / returned / closed` 的结算金额为 0，结算状态为 `pending`。超时或人工关闭须确认上游不会付款；结果未知时继续查原网关。
- 退单重试保留订单号，重新路由、按当前配置重算费用和结算金额，并重新校验、占用代付额度。
- 人工撤销和定时结算按相同顺序锁定商户及订单。未入账时取消结算，置 `reversed + pending`、结算金额归零；已入账时同一事务置 `reversed`、保留原结算记录，并按原流水变动额的反数调整余额，写一笔冲正流水。

## 状态更新触发源

| 触发源    | 方向        | 说明               |
| ------ | --------- | ---------------- |
| **回调** | 上游网关 → 平台 | 接收网关异步通知，更新订单状态  |
| **查单** | 平台 → 上游网关 | 主动查询订单状态，与回调结果比对 |
| **过期** | 平台内部定时任务  | 确认不会付款后关闭订单    |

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
[用户完成支付] → 网关回调 → 确认 paid → 通知商户，并进入结算队列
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
额度校验并占额建单 ──→ 余额不足：拒绝
  │ 通过
  ▼
适配器下单 ──→ 提交代付请求
  │
  ▼
返回商户订单号
  │
  ▼
[网关处理代付] → 网关回调 → 确认 paid → 通知商户，并进入结算队列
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
- 订单、商户和网关币种一致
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
  ├── 结果未知（如响应超时）→ 保留本次网关请求标识，置 processing，查原网关
  └── 确认未受理
        │
        ▼
同子通道内按策略选下一个网关（跳过已失败的）
        │
        ├── 有可用网关 → 重试下单（订单 pay_status 保持 pending）
        │
        ├── 同子通道全部失败 → 降级到下一个优先级的子通道，重新走网关匹配
        │
        └── 所有子通道全部失败 → 订单标记 failed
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
| `pending` | 当前无需入账 | 建单或取消待结算款 |
| `processing` | 结算中，待定时任务处理 | 确认支付成功，或重试失败的结算 |
| `success` | 已入账 | 定时结算任务完成入账 |
| `failed` | 入账失败 | 定时结算任务失败，需人工介入或重试 |

## 费用字段

手续费、成本和利润按订单费用快照计算；平台利润只汇总 `pay_status='paid'` 的 `profit_amount`。

| 方向 | 订单结算金额 | 正常入账的余额变动 |
| --- | --- | --- |
| 代收 | `amount - fee_amount` | `+settlement_amount` |
| 代付 | `amount + fee_amount` | `−settlement_amount` |

## 定时批量结算，逐单记账

按 `settings.settlement_cron` 调度（默认每小时）。每个商户独立执行以下事务：

1. 锁定商户余额，再按订单 ID 锁定本批 `paid + processing` 订单（每批最多 5000 笔）。
2. 逐单计算余额变动，写一条关联订单的 `settlement` 流水。每条流水的期初余额承接上一条的期末余额。
3. 更新商户余额，标记本批订单 `success` 并写入 `settlement_at`，一起提交。事务中断则全部回滚，下次重跑。

余额不足时本批不入账，仅将本批订单的结算状态置为 `failed`。修复后转回 `processing` 重试，其他商户照常结算。

# 通知机制

## 通知类型

| 类型          | 方向        | 来源 | 目标 | 日志表                                       |
| ----------- | --------- | -- | -- | ----------------------------------------- |
| 回调 callback | 上游网关 → 平台 | 网关 | 平台 | `order_request_logs` (log_type=callback) |
| 通知 notify   | 平台 → 商户   | 平台 | 商户 | `order_request_logs` (log_type=notify)   |

## 通知内容

仅在订单首次进入 `paid` 或 `closed` 并提交后通知商户；投递失败重试原通知。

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
  ├── 当前状态不接受该回调 ──→ 记录 duplicate 日志，返回 200（幂等返回）
  └── 匹配本次网关请求且状态允许 ──→ 条件更新成功后触发后续动作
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
| 金额单位 | 分（整数；利润及余额变动可为负）                   |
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
| `balance`             | INTEGER      | 否  | 0     | 已入账余额               |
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
`pay_status` 枚举见「订单生命周期」；`settlement_status` 枚举见「结算章节」；`notify_status` 枚举：pending / success / failed。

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
| `settlement_amount` | INTEGER      | 否  | 0         | 结算金额（见「费用字段」）                                       |
| `settlement_status` | VARCHAR(24)  | 否  | 'pending' | 结算状态（pending 默认无结算 / processing 结算中 / success 已入账 / failed 入账失败） |
| `paid_at`           | timestamptz  | 是  | NULL      | 支付完成时间                                                  |
| `failed_at`         | timestamptz  | 是  | NULL      | 失败/退回/冲正时间                                              |
| `settlement_at`     | timestamptz  | 是  | NULL      | 结算完成时间                                                  |
| `expires_at`        | timestamptz  | 是  | NULL      | 过期时间（代付）                                                |

## `merchant_ledgers` 商户账单

每个事件追加一条流水。`settlement` 和 `reversal` 必须关联订单，分别按 `(order_id, event_type)` 唯一。

| 事件类型       | 说明                                               |
| ---------- | ------------------------------------------------ |
| deposit    | 后台给商户充值（merchants.balance + amount）              |
| settlement | 定时结算，每笔订单一条        |
| reversal   | 已入账订单冲正，event_amount 为原结算流水变动额的反数 |
| adjustment | 后台人工调整（盈亏补齐等）                                    |

| 字段               | 类型                 | 可空 | 默认    | 说明    |
| ---------------- | ------------------ | -- | ----- | ----- |
| `id`             | SERIAL PRIMARY KEY | 否  | —     | 主键    |
| `merchant_id`    | INTEGER            | 否  | —     | 商户ID  |
| `order_id`       | INTEGER            | 是  | NULL  | 关联订单 |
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

同一订单重复请求返回已绑定的码（非空 `order_id` 唯一）。在当前网关按金额匹配已启用、未支付、未过期且 `order_id IS NULL` 的预订单，原子绑定订单后才返回支付链接。竞争失败则另选，无可用码时新建并绑定。绑定后每 20 秒查单，直至支付成功或过期。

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
