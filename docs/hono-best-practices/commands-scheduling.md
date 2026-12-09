# 后台任务：commands + crontab 模式

本文定义后台任务（批量结算、通知重试、日终统计、数据归档）的运行方式与可靠性约束。

> **本项目的唯一落地方式**：`commands/*.ts` 是极薄的可执行外壳，业务逻辑在 `services/*`；
> 调度声明由运维在系统 crontab / CronJob 中维护，代码内不写 cron 表达式。
> 目录结构见 `system-layered.md` 第三、四节。

---

## 为什么用 commands + crontab

大多数非平凡系统都有不该在请求生命周期内完成的工作：批量处理、定时维护、重试、清理、与缓慢外部系统集成。
放在请求内会阻塞响应，随手 `setInterval` 又会引发多副本重复执行。

| 考量 | commands + crontab |
| --- | --- |
| 故障隔离 | 命令崩溃不影响 HTTP 服务，反之亦然 |
| 内存 | 批量任务独立进程，不挤占请求处理内存 |
| 自愈 | 服务重启不影响调度，cron 到点继续触发 |
| 可观测 | 每次执行是独立进程，日志与退出码可直接采集 |
| 并发 | 多机/重复触发由 advisory lock + 条件更新保证幂等 |
| 无外部依赖 | 不需要 Redis、队列或常驻调度进程 |

---

## 核心原则

| 原则 | 理由 |
| --- | --- |
| **命令是短生命周期进程** | `bun src/commands/<name>.ts` 跑完即退，不常驻、不监听端口 |
| **命令是极薄外壳** | 只做「读参数 → 调一个 service 方法 → `process.exit(code)`」，不含业务逻辑 |
| **幂等** | 任何命令都可以安全重复执行：`ON CONFLICT DO NOTHING`、状态检查、条件更新 |
| **至少一次，而非恰好一次** | 跨进程恰好一次不可实现；针对重复执行做设计，而不是对抗它 |
| **进度可观测** | 每次执行写入条数、耗时、错误；不允许「发射后不管」 |
| **一个命令 = 一个工作单元** | 不把五件事串进 `doEverything()`，拆成可独立重试的单元 |

---

## 命令结构

```
src/commands/
├── settlement.ts       # 批量结算
├── notify-retry.ts     # 通知重试
├── stats-daily.ts      # 日终统计
└── cleanup.ts          # 数据归档
```

```typescript
// src/commands/settlement.ts — 极薄外壳
import { settlementService } from "../services/settlement.service";

const dryRun = process.env.SETTLEMENT_DRY_RUN === "1";
const batchSize = Number(process.env.SETTLEMENT_BATCH_SIZE ?? 1000);

const result = await settlementService.execute({ batchSize, dryRun });
console.log(JSON.stringify(result, null, 2));
process.exit(result.failed > 0 ? 1 : 0);
```

约束：

- **不写** cron 表达式、不启动 HTTP、不做业务判断
- 应用配置统一走 `src/env.ts`；命令专属参数（如 `SETTLEMENT_BATCH_SIZE`）由命令自行读取
- 业务逻辑一律留在 `*.service.ts`，与 Handler 的「HTTP 外壳」对称
- 退出码语义：`0` 成功，非 `0` 失败（便于 crontab 日志与告警采集）

---

## 调度声明

cron 表达式不在代码中，由运维在系统 crontab 或 K8s CronJob 中声明：

```bash
# 系统 crontab 示例
0 * * * *   cd /app && bun src/commands/settlement.ts   >> /var/log/gateway/settlement.log 2>&1
*/15 * * * * cd /app && bun src/commands/notify-retry.ts >> /var/log/gateway/notify.log 2>&1
0 0 * * *   cd /app && bun src/commands/stats-daily.ts   >> /var/log/gateway/stats.log 2>&1
0 3 * * *   cd /app && bun src/commands/cleanup.ts       >> /var/log/gateway/cleanup.log 2>&1
```

每次调用都是一个全新进程：获取锁 → 运行 → 退出。不会有任何调度进程常驻。

---

## 可靠性模式

### 分布式锁 —— 防止重复执行

多实例部署或多机 cron 会在同一时刻触发多个命令。使用 PostgreSQL 咨询锁，拿不到锁立即退出：

```typescript
// services/*.service.ts 内部
const [{ locked }] = await db.execute(
  sql`select pg_try_advisory_lock(hashtext('gateway:settlement')) as locked`
);
if (!locked) return { skipped: true };

try {
  // ... 业务处理
} finally {
  await db.execute(sql`select pg_advisory_unlock(hashtext('gateway:settlement'))`);
}
```

同一工作单元必须使用固定的锁名，锁名与命令一一对应。

### 抢占 —— 条件更新代替长事务

批量任务不要「先查后改」。用 `FOR UPDATE SKIP LOCKED` 抢占待处理行，并在同一条 `UPDATE` 里带状态条件，天然防重：

```sql
SELECT id FROM orders
WHERE settlement_status = 'pending'
ORDER BY id
LIMIT $1
FOR UPDATE SKIP LOCKED;

UPDATE orders SET settlement_status = 'success'
WHERE id = ANY($1) AND settlement_status = 'pending';
```

### 批量 —— 拆分大工作量

绝不要一次性对百万行执行全表 `UPDATE`/`DELETE`：

```typescript
const BATCH_SIZE = 5000;
let lastId = 0;

while (true) {
  const rows = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(isNotNull(orders.deletedAt), gt(orders.id, lastId)))
    .limit(BATCH_SIZE);

  if (rows.length === 0) break;

  const ids = rows.map((r) => r.id);
  await db.delete(orders).where(inArray(orders.id, ids));
  lastId = ids[ids.length - 1];
}
```

### 检查点 —— 可恢复的长任务

长任务把进度持久化，重启后从断点继续，而不是回到原点：

```typescript
await db.update(jobRuns)
  .set({ checkpoint: `processed:${lastId}`, rowsDone: total })
  .where(eq(jobRuns.runId, ctx.runId));
```

### 超时 + 中止

命令必须有整体超时，避免卡死占用锁：

```typescript
export const withTimeout = <T>(fn: () => Promise<T>, ms: number) => {
  let timer: ReturnType<typeof setTimeout>;
  const signal = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Command timed out after ${ms}ms`)), ms);
  });
  return Promise.race([fn(), signal]).finally(() => clearTimeout(timer!));
};
```

---

## 可观测性

每次命令执行都应产出：

| 信号 | 位置 |
| --- | --- |
| 开始 / 结束时间戳 | `job_runs` 表或结构化日志 |
| 处理条数（抢占 / 成功 / 跳过 / 失败） | 日志中的计数器 |
| 耗时 | 计时指标 |
| 错误信息 + 堆栈 | 写入日志，**不要**静默吞掉 |
| 退出码 | crontab 日志 / 告警系统 |

最小执行记录表（需要持久化时使用）：

```sql
CREATE TABLE job_runs (
  id TEXT PRIMARY KEY,              -- UUID
  name TEXT NOT NULL,
  status TEXT NOT NULL,             -- running / success / failed
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  rows_done INTEGER DEFAULT 0,
  checkpoint TEXT,
  error TEXT
);
CREATE INDEX job_runs_name_started ON job_runs (name, started_at DESC);
```

> 若不需要跨次查询，结构化日志即可满足，不必为此加表。

---

## 优雅停机

命令进程可能被 `SIGTERM`（部署、缩容、cron 超时）。收到信号后应停止抢占新数据、等待当前批次并释放锁：

```typescript
// services 内部维护 AbortController，命令入口注册信号处理
let running = true;
const ctrl = new AbortController();

process.on("SIGTERM", () => {
  running = false;
  ctrl.abort();
});

// 循环中检查 running，finally 中释放 advisory lock
```

---

## 反模式

| 模式 | 为什么错 | 应该怎么做 |
| --- | --- | --- |
| 在 Hono handler 里用 `setInterval` | 进程可能被回收、多副本重复执行 | crontab 调用 command 进程 |
| 把 cron 表达式写进代码 | 调度分散、改频率要发版 | 由运维在系统 crontab 中声明 |
| 命令里写业务逻辑 | 无法被 handler 复用、无法单测 | 逻辑放 `services/*`，命令只做外壳 |
| 在请求里 fire-and-forget `.then()` | 进程结束工作即丢失 | 队列或 command 重试 |
| `SELECT *` 然后循环 | 全部数据进内存 | 批量 + keyset 分页 |
| 没有并发控制 | N 个实例 = N 次执行 | advisory lock + 条件更新 |
| 命令抛错不设退出码 | cron 无法感知失败 | `process.exit(1)` + 日志 |
| 超时直接杀进程 | DB 连接泄漏、锁未释放 | `AbortSignal` + `finally` 解锁 |

---

## 参考

- https://bun.sh/docs/api/spawn（命令进程的启动与退出码）
- https://www.postgresql.org/docs/current/explicit-locking.html#ADVISORY-LOCKS（咨询锁）
- https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE（`SKIP LOCKED`）
- https://man7.org/linux/man-pages/man5/crontab.5.html（crontab 语法）
