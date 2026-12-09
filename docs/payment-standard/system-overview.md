# 系统简述

四方聚合支付平台，核心能力：**网关路由、代收、代付、结算**。

> 本文件定义系统的**业务标准**：核心架构、业务流程、费率规则、结算模型、表结构、通用约定。
> 实施架构（目录分层、模块职责、数据流向、导入规则）见 `system-layered.md`。
---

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

核心路由模型：**产品 → 通道 → 网关 → 适配器**

| 层级 | 说明 | 配置表 |
| --- | --- | --- |
| 产品 Product | 面向商户的业务入口，商户通过产品编码发起支付 | `products` + `merchant_products` |
| 通道 Channel | 聚合一类网关，按策略筛选排序 | `channels` + `product_channels` |
| 网关 Gateway | 对接上游支付渠道，配置成本与适配参数 | `gateways` + `channel_gateways` |
| 适配器 Adapter | 统一接口实现（下单/查单/退款/初始化） | `gateways.adapter_uri` + `adapter_config` |

---

# 安全机制

| 校验项 | 说明 |
| --- | --- |
| IP 白名单 | 商户应用配置 `allowed_ips`，建单请求来源 IP 必须命中列表（为空则不限制） |
| 签名验证 | 商户使用 `app_key` 对请求参数签名，平台验签通过后处理 |
| 应用密钥 | `merchant_apps` 中每个应用独立密钥，**明文存储**（仅限受控环境），创建时只显示一次 |
| 商户隔离 | 所有查询/操作均按 `merchant_id` 隔离 |

## 应用密钥存储

验签需要服务端用 `app_key` **原文**参与 HMAC 计算，因此**哈希存储不可行**（无法从哈希还原原文）。
当前阶段采用**明文存储**，并遵守以下约束：

- 明文只存在于 `merchant_apps.app_key`，接口响应与日志**不得输出**（创建时返回一次）
- 数据库部署在受控网络，账号权限最小化
- 上线前重新评估加固方案：KMS 托管、可逆加密，或改为非对称签名（平台存公钥，库中无机密）

> 非对称签名可做到"库中不出现可用密钥"，但需要同步修改商户对接方式与签名文档。

---

# 费率与费用计算

## 费率层级

```
商户费率(merchant_products.fee_rate/fee_fixed)  ← 平台向商户收取
     │
     ▼
网关成本(gateways.fee_rate/fee_fixed)            ← 平台向上游支付
     │
     ▼
平台利润 = 商户费率 - 网关成本
```

- 费率单位 **bp**（1bp = 0.01%）
- 金额单位 **分**（整数，避免浮点精度问题）
- 订单创建时快照费率到 `orders` 表，结算时按快照计算，不受后续配置变更影响

## 计算示例

| 方向 | 商户 | 产品编码 | 商户费率 | 通道 | 网关 | 网关成本 | 利润 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 代收 payin | A | 888 | 1% | 通道1 | 网关1 | 0.8% | 0.2% |
| 代付 payout | B | 999 | 2% | 通道2 | 网关2 | 1.2% | 0.8% |

### 代收示例（payin 100元）

| 角色 | 金额变化 | 说明 |
| --- | --- | --- |
| 商户账户 | +99.00 元 | 实际到账 = 100 - 1 |
| 平台手续费 | +1.00 元 | 商户费率 1% × 100 |
| 网关成本 | -0.80 元 | 网关成本 0.8% × 100 |
| 平台利润 | +0.20 元 | 1.00 - 0.80 |

### 代付示例（payout 100元）

| 角色 | 金额变化 | 说明 |
| --- | --- | --- |
| 商户账户 | -102.00 元 | 实际扣款 = 100 + 2 |
| 平台手续费 | +2.00 元 | 商户费率 2% × 100 |
| 网关成本 | -1.20 元 | 网关成本 1.2% × 100 |
| 平台利润 | +0.80 元 | 2.00 - 1.20 |

## 费率计算公式

```
商户手续费 = amount × fee_rate(bp) / 10000 + fee_fixed
上游成本   = amount × cost_rate(bp) / 10000 + cost_fixed
平台利润   = 商户手续费 - 上游成本

代收结算金额 = amount - 商户手续费
代付扣款金额 = amount + 商户手续费
```

---

# 商户可用额度

代付订单创建前必须校验可用额度，公式：

```
可用额度 = balance + 未结算代收(sum) - 未结算代付(sum)
校验条件：可用额度 > amount + fee_amount
```

- `balance`：商户钱包可用余额（`merchant_wallets.balance`）
- 未结算代收：`orders` 中 `direction=payin`、`pay_status='paid'` 且 `settlement_status='pending'` 的 `settlement_amount` 汇总
- 未结算代付：`orders` 中 `direction=payout`、`pay_status='paid'` 且 `settlement_status='pending'` 的 `settlement_amount` 汇总

---

# 订单生命周期

## 状态定义

| 状态 | 含义 | 终态 | 可流转至 |
| --- | --- | --- | --- |
| `pending` | 待处理：订单创建成功，尚未发送网关 | 否 | `processing` |
| `processing` | 处理中：已发送网关，等待结果 | 否 | 以下任意状态 |
| `paid` | 已支付：网关通知成功 | **是** | — |
| `failed` | 已失败：网关通知失败 | 否 | `reversed` |
| `returned` | 已退单：网关通知退单 | 否 | `pending`（重试）或 `refunded`（退款） |
| `refunded` | 已退款：对退单执行退款 | **是** | — |
| `reversed` | 已冲正：失败订单逆向结算 | **是** | — |
| `expired` | 已过期：订单超时关闭 | **是** | — |

## 状态流转图

```
                    ┌────────────────────────────────────────────────┐
                    │                                                │
                    ▼                                                │
 ┌────────┐   send  ┌────────────┐                                    │
 │ pending │───────→│ processing │──── callback success ──────────→ paid
 └────────┘         └────────────┘                                    │
                    │       │        │                                 │
                    │       │        │ callback failed                 │
                    │       │        ▼                                 │
                    │       │      failed ──── 冲正 ───→ reversed      │
                    │       │                                          │
                    │       │ callback returned                        │
                    │       ▼                                          │
                    │    returned ──── 退款 ───→ refunded              │
                    │                                                  │
                    └──── 过期 ───→ expired                            │
                                                                       │
                    returned 重试 → pending → processing (循环) ────────┘
```

## 状态更新触发源

| 触发源 | 方向 | 说明 |
| --- | --- | --- |
| **回调** | 上游网关 → 平台 | 接收网关异步通知，更新订单状态 |
| **查单** | 平台 → 上游网关 | 主动查询订单状态，与回调结果比对 |
| **过期** | 平台内部定时任务 | 超时订单 `enabled=false`，归档不再变更 |

## 状态更新后动作

订单状态变更后触发以下处理：

| 动作 | 触发时机 | 说明 |
| --- | --- | --- |
| 触发结算 | `paid` / `refunded` / `reversed` | 订单 `settlement_status` 置 pending，等待定时批量结算入账 |
| 通知商户 | 任意终态 | 回调 `merchant_apps.notify_url` 或订单 `notify_url`，失败重试并记录 `notify_count` |
| 冲正 | `failed` | 失败订单可发起冲正，订单标记 `pay_status=reversed`，`settlement_amount` 取反，下次批量结算时逆向入账 |
| 退单处理 | `returned` | 可选择退款或重新分配通道重试 |

注意：订单终态后**立即把 `settlement_status` 置为 pending**，后续由定时任务统一批量结算，无需单独生成账单。

---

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
匹配产品(merchant_products) ──→ 未授权：拒绝
  │ 找到费率
  ▼
匹配通道(product_channels) ──→ 按策略排序
  │
  ▼
匹配网关(channel_gateways) ──→ 金额过滤 → 按优先级/权重排序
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
匹配产品(merchant_products) ──→ 未授权：拒绝
  │ 找到费率
  ▼
匹配通道(product_channels) ──→ 按策略排序
  │
  ▼
匹配网关(channel_gateways) ──→ 金额过滤 → 按优先级/权重排序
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

---

# 三级路由匹配逻辑

## 第一步：产品匹配

根据商户请求的产品编码，从 `merchant_products` 查找：
- 商户是否授权该产品
- 方向（direction）是否匹配
- 获取商户费率（fee_rate / fee_fixed）

## 第二步：通道匹配

从 `product_channels` 获取该产品关联的所有通道，按以下条件筛选：
- 通道启用状态（`enabled=true`）
- 按优先级（`priority`）排序，同优先级按权重（`weight`）加权随机

## 第三步：网关匹配

从 `channel_gateways` 获取通道关联的所有网关，按以下条件筛选：
- 网关启用状态（`enabled=true`）
- 币种匹配
- 金额过滤：
  - 若 `allowed_amount` 非空，订单金额必须在列表中（优先）
  - 否则检查 `min_amount` ≤ 订单金额 ≤ `max_amount`（`max_amount=0` 表示不限）
- 支付方向（`direction`）匹配
- 支付方式（`pay_type`）匹配
- 按 `product_channels.strategy` 排序：

| 策略 | 说明 |
| --- | --- |
| `quality` | 按成功率排序（优先历史成功率高的网关） |
| `speed` | 按响应时间排序（优先响应快的网关） |
| `fee` | 按成本排序（优先低成本网关） |
| `idle` | 按分配数排序（优先当前订单量少的网关） |
| `even` | 均衡分配（轮询） |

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
同通道内按策略选下一个网关（跳过已失败的）
        │
        ├── 有可用网关 → 重试下单（订单 pay_status 保持 pending）
        │
        ├── 同通道全部失败 → 降级到下一个优先级的通道，重新走网关匹配
        │
        └── 所有通道全部失败 → 订单标记 failed，通知商户
```

returned 状态重试时**重新走完整路由匹配**（不从上次选中的网关开始），因为：
- 原网关可能已被禁用或成功率已下降
- 原通道可能有新的可用网关
- 重试时网关排序可能已变化（quality/speed/fee 策略是动态的）

---

# 结算

## 结算状态

`orders.settlement_status` 有三种状态，**没有 processing 中间态**：

| 状态 | 含义 |
| --- | --- |
| `pending` | 待结算，订单已终态尚未入账 |
| `success` | 已入账，已写入商户钱包余额 |
| `failed` | 入账失败，需人工介入或重试 |

订单进入终态时 `settlement_status` 立即置 `pending`，由定时任务统一批量结算。

## 费用字段

`fee_amount` / `cost_amount` / `profit_amount` 在**建单时一次性计算完毕**（公式见「费率与费用计算」），结算时只读不写。

`settlement_amount` 按终态取值：

| 终态 | 取值 |
| --- | --- |
| 代收 paid | `amount - fee_amount` |
| 代付 paid | `amount + fee_amount` |
| refunded / reversed | `-原 settlement_amount` |

`profit_amount` 存在 `orders` 上，平台利润通过 `SUM(profit_amount)` 统计，无需独立账单表。

## 结算模型：orders → wallet → ledger

结算链路**跳过独立账单表**，订单终态后直接由定时任务从 orders 聚合入账：

```
订单终态（paid / refunded / reversed）
  │ 立即置 settlement_status = pending
  ▼
定时批量结算（每小时或 settings.settlement_cron 配置）
  │
  │ [条件更新抢占订单 — 原子操作]
  │ UPDATE orders SET settlement_status = 'success'
  │ WHERE id IN (...) AND settlement_status = 'pending'
  │ RETURNING *;
  │
  │ [按 merchant_id + currency 聚合 settlement_amount]
  │ 每个 (merchant, currency) 计算净变动：
  │   net_amount = Σ(settlement_amount)  — 代收为正，代付为负
  │
  │ [按商户独立事务入账]
  │ UPDATE merchant_wallets
  │ SET balance += net_amount, version = version + 1
  │ WHERE merchant_id = ? AND currency = ? AND version = ?;
  │
  │ INSERT merchant_wallet_ledgers（每个商户写一条汇总流水）
  │   balance_before / balance_after / event_amount
  │
  ▼
结算完成
```

### 各类终态的 settlement_amount 取值

| 订单终态 | direction | settlement_amount | merchant_wallets.balance 变动 |
| --- | --- | --- | --- |
| 代收 paid | payin | `amount - fee_amount` | + settlement_amount（增加） |
| 代付 paid | payout | `amount + fee_amount` | - settlement_amount（减少） |
| refunded / reversed | 同原订单 | `-原 settlement_amount` | 与原入账方向相反 |

> 代付场景手续费已包含在 settlement_amount 里，不拆分独立入账。如果需要平台利润明细，直接从 `orders.profit_amount` 聚合即可。

### 冲正/退款结算

冲正和退款在订单层面就把 `settlement_amount` 取反，定时批量结算时与其他 pending 订单一起处理：

```
订单原状态：payin paid, settlement_amount=99 (已结算)
  │ 发起冲正
  ▼
订单新状态：pay_status=reversed, settlement_amount=-99, settlement_status=pending
  │
  ▼
下次定时任务：net_amount = -99 → wallets.balance -= 99
```

## 并发控制

多 worker 并发执行批量结算时，**条件更新天然具备抢占语义**，不需要显式加锁也不需要 processing 中间态：

```sql
BEGIN;
WITH batch AS (
  SELECT id FROM orders
  WHERE settlement_status = 'pending'
    AND pay_status IN ('paid', 'refunded', 'reversed')
  ORDER BY id
  LIMIT 5000
  FOR UPDATE SKIP LOCKED                -- 跳过被其他 worker 锁定的行
)
UPDATE orders
SET settlement_status = 'success'
WHERE id IN (SELECT id FROM batch)
  AND settlement_status = 'pending'      -- 双重保险
RETURNING *;
COMMIT;
```

| 设计点 | 做法 |
| --- | --- |
| 抢占粒度 | order 行（一个订单只被一个 worker 完整处理，原子性天然保证） |
| 防重入 | `WHERE settlement_status='pending'` 条件更新，已被其他 worker 处理的订单不受影响 |
| 无 processing | 直接 pending → success，没有中间态需要回退 |

## 崩溃恢复

**不需要专门的崩溃恢复机制**：

- 事务提交前崩溃：订单保持 pending，下次定时任务照常捞起
- 事务提交后崩溃：订单已变 success，不会被重复处理
- 钱包余额更新在同一事务内，保证了"订单结算"与"钱包余额变更"的原子性

## 结算异常处理

| 异常 | 处理方式 |
| --- | --- |
| 钱包余额不足（代付场景） | 该商户本次所有 pending 订单标记 `settlement_status=failed`，不影响其他商户继续结算 |
| 乐观锁冲突（version 不匹配） | 重试最多 3 次，仍失败则标记 failed |
| DB 连接中断 | 事务回滚，订单保持 pending，下次定时任务重新捞起 |
| 单个商户结算失败 | 批量按商户独立事务，失败只影响自身，其他商户正常入账 |

---

# 通知机制

## 通知类型

| 类型 | 方向 | 来源 | 目标 | 日志表 |
| --- | --- | --- | --- | --- |
| 回调 callback | 上游网关 → 平台 | 网关 | 平台 | `order_request_logs` (log_type=callback) |
| 通知 notify | 平台 → 商户 | 平台 | 商户 | `order_request_logs` (log_type=notify) |

## 通知内容

回调/通知的核心数据：订单号、订单状态、金额、币种、时间戳、签名。

## 通知重试

- 商户通知失败时自动重试，记录 `notify_count`
- 最终仍失败则 `notify_status=failed`，需人工介入

## 回调幂等性

上游网关必然重复推送回调，必须保证幂等处理：

| 场景 | 处理方式 |
| --- | --- |
| 同一 `order_no` 收到重复 paid 回调 | 订单已是终态 → 记录 `order_request_logs.result=duplicate`，直接返回 success |
| 同一 `order_no` 先 paid 后 failed | 已进入终态的状态不可被逆向覆盖。记录日志，返回 success，不做状态变更 |
| 已 processing 的订单收到 paid 回调 | 正常更新 → paid，置 `settlement_status=pending`，等待定时结算 |
| 查单与回调结果不一致 | 以**终态优先**：若查单拿到终态而回调还是 processing，以查单结果为准；若回调已终态则忽略查单 processing 结果 |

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
                  ├── paid/refunded/reversed → settlement_status=pending + 通知商户
                  ├── failed/returned        → 状态更新 + 通知商户
                  └── processing             → 仅记录
```

---

# 统计

| 统计表 | 维度 | 说明 |
| --- | --- | --- |
| `merchant_daily_stats` | 商户 → 产品 → 通道 → 网关 | 商户交易汇总，上级维度是下级维度的汇总 |
| `gateway_daily_stats` | 网关 | 网关交易汇总 |

统计指标：订单数、成功/失败笔数、成功/失败金额、手续费、成本、成功率（bp）。

---

# 通用约定

| 约定项 | 规则 |
| --- | --- |
| 表名 | snake_case 复数小写 |
| 字段名 | snake_case 单数小写 |
| 费率单位 | bp（1bp = 0.01%） |
| 金额单位 | 分（整数） |
| 币种 | VARCHAR(3)；配置类表默认 USD，订单类表必填 |
| 开关字段 | BOOLEAN；配置类 `enabled` 默认 TRUE |
| 状态字段 | VARCHAR(24)，程序控制枚举 |
| 时间存储 | UTC timestamptz |
| 统计日期 | INTEGER，格式 YYYYMMDD（如 20260222） |
| 扩展信息 | JSONB |
| 密钥 | VARCHAR(255) 明文存储（受控环境），创建时只显示一次 |
| 外键 | 统一 `ON DELETE CASCADE` |
| 软删除 | **配置类/主业务表**（merchants、products、channels、gateways、orders 等）支持软删除，`deleted_at` 非空表示已删除；**审计/流水表**（merchant_wallet_ledgers、order_request_logs、各类 stats）为 append-only，不做软删除，定期归档后硬删除 |
| 数据归档 | 订单/统计/流水数据保留 90 天后硬删除 |

## 全表公共字段

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `id` | SERIAL PRIMARY KEY | 否 | — | 主键 |
| `created_at` | timestamptz | 否 | now() | 创建时间 |
| `updated_at` | timestamptz | 否 | now() | 更新时间 |
| `deleted_at` | timestamptz | 是 | NULL | 软删除标记；NULL=未删除 |

---

# 数据库表结构模型

## `settings` 配置

系统配置和字典，运营中可动态修改的配置项新增在这里。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `key` | VARCHAR(255) | 否 | — | 键名（唯一） |
| `name` | VARCHAR(64) | 否 | — | 配置名称 |
| `value` | VARCHAR(128) | 否 | — | 配置值 |
| `remark` | VARCHAR(64) | 否 | — | 备注 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `roles` 角色

管理后台角色定义。`code` 与 Better Auth `user.role` 对应，`admin` 为内置超级角色（始终拥有全部权限）。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `code` | VARCHAR(32) | 否 | — | 角色编码（唯一） |
| `name` | VARCHAR(64) | 否 | — | 角色名称 |
| `description` | VARCHAR(255) | 否 | — | 角色说明 |
| `builtin` | BOOLEAN | 否 | false | 是否内置角色（不可删除） |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `permissions` 权限点

管理后台权限点，按 `group_name` 分组展示；`code` 与路由 `requirePermission()` 校验码一致。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `code` | VARCHAR(64) | 否 | — | 权限编码（唯一） |
| `name` | VARCHAR(64) | 否 | — | 权限名称 |
| `group_name` | VARCHAR(32) | 否 | — | 分组名称（系统/看板/商户/产品/订单） |
| `description` | VARCHAR(255) | 否 | — | 权限说明 |
| `builtin` | BOOLEAN | 否 | false | 是否内置权限（编码不可修改） |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `role_permissions` 角色权限关联

角色与权限点的多对多关联，删除角色时级联删除。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `role_id` | INTEGER | 否 | — | 角色ID |
| `permission_id` | INTEGER | 否 | — | 权限ID |

## `merchants` 商户

后台添加商户，或商户注册时创建。
`legal_entity_type` 枚举：company 公司 / studio 工作室 / individual 个人。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `username` | VARCHAR(64) | 否 | — | 用户名（唯一） |
| `password` | VARCHAR(255) | 否 | — | 密码（哈希） |
| `full_name` | VARCHAR(128) | 否 | — | 商户名称 |
| `short_name` | VARCHAR(64) | 否 | — | 商户简称 |
| `legal_name` | VARCHAR(64) | 否 | — | 法人姓名 |
| `legal_phone` | VARCHAR(32) | 否 | — | 法人手机号 |
| `legal_email` | VARCHAR(128) | 否 | — | 法人邮箱 |
| `legal_idcard` | VARCHAR(255) | 否 | — | 法人身份证号 |
| `legal_address` | VARCHAR(255) | 否 | — | 法人联系地址 |
| `legal_license` | VARCHAR(128) | 是 | NULL | 法人营业执照号（个人主体为空） |
| `legal_entity_type` | VARCHAR(24) | 否 | — | 主体类型 |
| `legal_idcard_photo` | VARCHAR(512) | 是 | NULL | 法人身份证照片URL |
| `legal_license_photo` | VARCHAR(512) | 是 | NULL | 法人营业执照照片URL（个人主体为空） |
| `contract_agreed` | BOOLEAN | 否 | false | 是否已阅读并同意合同 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `products` 产品

产品表，用于聚合通道，授权商户向 code 编码请求支付、轮询通道。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `code` | VARCHAR(64) | 否 | — | 产品编码（唯一） |
| `name` | VARCHAR(128) | 否 | — | 产品名称 |
| `remark` | VARCHAR(255) | 否 | — | 备注 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `channels` 支付通道

支付通道表，用于聚合网关，筛选符合条件的网关。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `name` | VARCHAR(128) | 否 | — | 通道名称 |
| `remark` | VARCHAR(255) | 否 | — | 备注 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `gateways` 支付网关

支付网关表，配置网关方向、成本与适配参数；一个网关只服务一个方向。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `name` | VARCHAR(128) | 否 | — | 网关名称 |
| `currency` | VARCHAR(3) | 否 | 'USD' | 币种 |
| `direction` | VARCHAR(24) | 否 | 'payin' | 支付方向 |
| `pay_type` | VARCHAR(32) | 否 | 'other' | 支付方式 |
| `fee_rate` | INTEGER | 否 | 0 | 每笔费率（bp，上游成本） |
| `fee_fixed` | INTEGER | 否 | 0 | 每笔固定费用（分，上游成本） |
| `icon_url` | VARCHAR(128) | 否 | — | 网关图标URL |
| `adapter_uri` | VARCHAR(256) | 否 | — | 适配器URI |
| `adapter_config` | JSONB | 否 | — | 适配器配置 |
| `remark` | VARCHAR(255) | 否 | — | 网关备注 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `payment_interfaces` 支付接口（适配器）

支付接口即网关适配器注册表，与 `gateways.adapter_uri` 对应；记录适配器元数据，供后台查看、启停与新增登记。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `uri` | VARCHAR(64) | 否 | — | 适配器 URI（唯一，对应 `gateways.adapter_uri`） |
| `name` | VARCHAR(128) | 否 | — | 接口名称 |
| `description` | VARCHAR(255) | 否 | — | 接口说明 |
| `builtin` | BOOLEAN | 否 | false | 是否随代码内置 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `orders` 订单

记录商户代收、代付订单信息。
`pay_status` 枚举见「订单状态流转」；`settlement_status` 枚举见「结算章节」；`notify_status` 枚举：pending / success / failed。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `merchant_id` | INTEGER | 否 | — | 商户ID |
| `app_id` | VARCHAR(32) | 是 | NULL | 下单应用（通知签名与回调地址按应用定位） |
| `product_id` | INTEGER | 是 | NULL | 产品ID |
| `channel_id` | INTEGER | 是 | NULL | 通道ID |
| `gateway_id` | INTEGER | 是 | NULL | 网关ID |
| `merchant_no` | VARCHAR(64) | 否 | — | 商户订单号（商户侧唯一） |
| `gateway_no` | VARCHAR(128) | 是 | NULL | 上游订单号（网关侧唯一） |
| `order_no` | VARCHAR(64) | 否 | — | 系统订单号（系统唯一） |
| `currency` | VARCHAR(3) | 否 | — | 币种 |
| `amount` | INTEGER | 否 | — | 订单金额 |
| `payload` | JSONB | 是 | NULL | 支付数据（含代付收款信息） |
| `extra` | JSONB | 是 | NULL | 扩展数据 |
| `notify_url` | TEXT | 是 | NULL | 通知地址 |
| `notify_count` | INT | 否 | 0 | 商户通知次数 |
| `notify_status` | VARCHAR(24) | 否 | 'pending' | 商户通知状态 |
| `pay_url` | TEXT | 是 | NULL | 支付链接（未生成时为空） |
| `pay_type` | VARCHAR(32) | 否 | 'other' | 支付方式 |
| `pay_status` | VARCHAR(24) | 否 | 'pending' | 处理状态 |
| `direction` | VARCHAR(24) | 否 | 'payin' | 支付方向 |
| `fee_rate` | INTEGER | 否 | 0 | 商户计费费率（bp，建单时计算快照） |
| `fee_fixed` | INTEGER | 否 | 0 | 商户固定费用（分，建单时计算） |
| `fee_amount` | INTEGER | 否 | 0 | 商户手续费（建单时计算） |
| `cost_rate` | INTEGER | 否 | 0 | 上游成本费率（bp，建单时快照） |
| `cost_fixed` | INTEGER | 否 | 0 | 上游固定成本（分，建单时计算） |
| `cost_amount` | INTEGER | 否 | 0 | 上游成本（建单时计算） |
| `profit_amount` | INTEGER | 否 | 0 | 平台利润 = fee_amount - cost_amount（建单时计算） |
| `settlement_amount` | INTEGER | 否 | 0 | 结算金额（建单时计算，冲正时取反） |
| `settlement_status` | VARCHAR(24) | 否 | 'pending' | 结算状态 |
| `paid_at` | timestamptz | 是 | NULL | 支付完成时间 |
| `failed_at` | timestamptz | 是 | NULL | 失败/退回/冲正时间 |
| `settlement_at` | timestamptz | 是 | NULL | 结算完成时间 |
| `expires_at` | timestamptz | 是 | NULL | 过期时间（代付） |

## `merchant_wallets` 商户钱包

每个商户一个币种一条记录，定时任务批量将该商户 pending 状态的订单汇总结算至余额。
结算频率由 `settings.settlement_cron` 配置，默认每小时。
结算公式：`balance += Σ(orders.settlement_amount)` 按 merchant+currency 聚合，冲正订单 settlement_amount 已取反。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `merchant_id` | INTEGER | 否 | — | 商户ID |
| `currency` | VARCHAR(3) | 否 | — | 币种（商户币种唯一） |
| `balance` | INTEGER | 否 | 0 | 可用余额 |
| `version` | INTEGER | 否 | 0 | 钱包版本 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `merchant_wallet_ledgers` 商户钱包账单

每个钱包事件记录一条账单，只增加不修改。
事件类型：deposit 充值 / settlement 代收代付结算 / reversal 冲正 / adjustment 人工调整
平台利润（profit_amount）不在钱包流水里，通过 `SUM(orders.profit_amount)` 按商户+时间聚合统计。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `merchant_id` | INTEGER | 否 | — | 商户ID |
| `merchant_wallet_id` | INTEGER | 否 | — | 商户钱包ID |
| `event_type` | VARCHAR(16) | 否 | — | 事件类型 |
| `event_amount` | INTEGER | 否 | 0 | 事件金额 |
| `balance_before` | INTEGER | 否 | 0 | 事件前余额 |
| `balance_after` | INTEGER | 否 | 0 | 事件后余额 |
| `wallet_version` | INTEGER | 否 | 0 | 钱包版本 |
| `remark` | VARCHAR(255) | 否 | — | 备注 |

## `merchant_apps` 商户应用

商户对接应用，每个应用一个密钥，用于安全验证和回调。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `merchant_id` | INTEGER | 否 | — | 商户ID |
| `app_id` | VARCHAR(32) | 否 | — | 应用ID |
| `app_key` | VARCHAR(255) | 否 | — | 应用密钥（明文，仅创建时返回） |
| `app_name` | VARCHAR(64) | 否 | — | 应用名称 |
| `remark` | VARCHAR(255) | 否 | — | 应用备注 |
| `notify_url` | VARCHAR(512) | 是 | NULL | 回调地址 |
| `allowed_ips` | CIDR[] | 是 | NULL | 允许的IP列表（为空不限制） |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `merchant_products` 商户产品

商户产品表，按支付方向授权商户使用产品并计费；商户计费以本表为准，通道成本见 gateways。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `merchant_id` | INTEGER | 否 | — | 商户ID |
| `product_id` | INTEGER | 否 | — | 产品ID |
| `fee_rate` | INTEGER | 否 | 0 | 每笔费率（bp） |
| `fee_fixed` | INTEGER | 否 | 0 | 每笔固定费用（分） |
| `direction` | VARCHAR(24) | 否 | 'payin' | 支付方向 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `product_channels` 产品通道关联

产品通道关联表，设置每个产品下对应通道的网关排序策略、通道优先级、通道权重等。
策略类型：quality 成功率 / speed 响应 / fee 低价 / idle 分配数 / even 均衡

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `product_id` | INTEGER | 否 | — | 产品ID |
| `channel_id` | INTEGER | 否 | — | 通道ID |
| `strategy` | VARCHAR(24) | 否 | 'quality' | 网关排序策略 |
| `priority` | INTEGER | 否 | 1 | 通道优先级 |
| `weight` | INTEGER | 否 | 1 | 通道权重 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `channel_gateways` 通道网关关联

通道网关关联表，设置网关的金额过滤条件、优先级和权重。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `channel_id` | INTEGER | 否 | — | 通道ID |
| `gateway_id` | INTEGER | 否 | — | 网关ID |
| `min_amount` | INTEGER | 否 | 0 | 订单最小金额 |
| `max_amount` | INTEGER | 否 | 0 | 订单最大金额（0 表示不限） |
| `allowed_amount` | INTEGER[] | 是 | NULL | 接受订单金额（非空时优先于 min_amount/max_amount） |
| `priority` | INTEGER | 否 | 1 | 优先级 |
| `weight` | INTEGER | 否 | 1 | 权重 |
| `enabled` | BOOLEAN | 否 | true | 是否启用 |

## `order_request_logs` 订单请求日志

记录上游回调与商户通知的请求/响应，按 log_type 区分；验签、IP 等校验失败的原因写入 response_body。
log_type 枚举：callback 上游回调 / notify 商户通知；result 枚举：success / failed / duplicate。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `order_id` | INTEGER | 否 | — | 订单ID |
| `order_no` | VARCHAR(64) | 否 | — | 订单号 |
| `log_type` | VARCHAR(24) | 否 | — | 类型 |
| `request_url` | TEXT | 否 | — | 请求地址 |
| `request_body` | TEXT | 否 | — | 请求报文 |
| `response_code` | INT | 是 | NULL | 响应状态码 |
| `response_body` | TEXT | 是 | NULL | 响应报文 |
| `duration_ms` | INT | 是 | NULL | 耗时（毫秒） |
| `result` | VARCHAR(24) | 否 | — | 结果 |
| `error` | VARCHAR(255) | 是 | NULL | 失败原因 |

## `merchant_daily_stats` 商户日统计

商户交易汇总，统计商户每天的产品、通道、网关维度的订单数据，上级维度是下级维度的汇总。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `merchant_id` | INTEGER | 否 | — | 商户ID |
| `product_id` | INTEGER | 是 | NULL | 产品ID；NULL 表示不含产品维度 |
| `channel_id` | INTEGER | 是 | NULL | 通道ID；NULL 表示不含通道维度 |
| `gateway_id` | INTEGER | 是 | NULL | 网关ID；NULL 表示不含网关维度 |
| `currency` | VARCHAR(3) | 否 | — | 币种 |
| `direction` | VARCHAR(24) | 否 | 'payin' | 支付方向 |
| `order_count` | INTEGER | 否 | 0 | 订单数 |
| `success_count` | INTEGER | 否 | 0 | 成功笔数 |
| `failed_count` | INTEGER | 否 | 0 | 失败笔数（含退回） |
| `success_amount` | INTEGER | 否 | 0 | 成功金额 |
| `failed_amount` | INTEGER | 否 | 0 | 失败金额 |
| `success_fee_amount` | INTEGER | 否 | 0 | 成功手续费 |
| `failed_fee_amount` | INTEGER | 否 | 0 | 失败手续费 |
| `success_cost_amount` | INTEGER | 否 | 0 | 成功成本手续费 |
| `failed_cost_amount` | INTEGER | 否 | 0 | 失败成本手续费 |
| `success_rate` | SMALLINT | 否 | 0 | 成功率（bp，0-10000） |
| `stat_date` | INTEGER | 否 | — | 统计日期 |

## `gateway_daily_stats` 网关日统计

网关交易汇总，统计网关每天的订单数据。

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| `gateway_id` | INTEGER | 否 | — | 网关ID |
| `currency` | VARCHAR(3) | 否 | — | 币种 |
| `order_count` | INTEGER | 否 | 0 | 订单数 |
| `success_count` | INTEGER | 否 | 0 | 成功笔数 |
| `failed_count` | INTEGER | 否 | 0 | 失败笔数（含退回） |
| `success_amount` | INTEGER | 否 | 0 | 成功金额 |
| `failed_amount` | INTEGER | 否 | 0 | 失败金额 |
| `success_fee_amount` | INTEGER | 否 | 0 | 成功手续费 |
| `failed_fee_amount` | INTEGER | 否 | 0 | 失败手续费 |
| `success_cost_amount` | INTEGER | 否 | 0 | 成功成本手续费 |
| `failed_cost_amount` | INTEGER | 否 | 0 | 失败成本手续费 |
| `success_rate` | SMALLINT | 否 | 0 | 成功率（bp，0-10000） |
| `stat_date` | INTEGER | 否 | — | 统计日期 |

> **已移除 `order_bills` 表**。结算链路简化为 orders → wallet → ledger，平台利润直接通过 `orders.profit_amount` 聚合统计。若后期需要分账（一笔订单拆多笔入账给不同收款方），可重新引入独立账单表。
