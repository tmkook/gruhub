import { eq, sql } from "drizzle-orm";
import { db } from "#database";
import {
  gateway_daily_stats,
  merchant_daily_stats,
  orders,
  type Direction,
} from "#database/schema";

/** 统计任务互斥锁名 */
const LOCK_NAME = "gateway:stats-daily";

export interface StatsRebuildResult {
  acquired: boolean;
  stat_date: number;
  merchant_rows: number;
  gateway_rows: number;
}

interface LeafRow {
  merchant_id: number;
  product_id: number | null;
  channel_id: number | null;
  gateway_id: number | null;
  currency: string;
  direction: Direction;
  order_count: number;
  success_count: number;
  failed_count: number;
  success_amount: number;
  failed_amount: number;
  success_fee_amount: number;
  failed_fee_amount: number;
  success_cost_amount: number;
  failed_cost_amount: number;
}

type Metrics = Omit<
  LeafRow,
  "merchant_id" | "product_id" | "channel_id" | "gateway_id" | "currency" | "direction"
>;

/** 商户统计的汇总层级：网关 → 通道 → 产品 → 商户（上级为下级汇总） */
const ROLLUP_LEVELS = [
  (row: LeafRow) => ({
    product_id: row.product_id,
    channel_id: row.channel_id,
    gateway_id: row.gateway_id,
  }),
  (row: LeafRow) => ({
    product_id: row.product_id,
    channel_id: row.channel_id,
    gateway_id: null,
  }),
  (row: LeafRow) => ({
    product_id: row.product_id,
    channel_id: null,
    gateway_id: null,
  }),
  () => ({ product_id: null, channel_id: null, gateway_id: null }),
];

/**
 * 日终统计：按订单终态时间（paid_at / failed_at / created_at）归集当日订单，
 * 生成商户多级汇总与网关汇总；同一日期可重复执行（先删后插）。
 */
export const statsService = {
  async rebuild(statDate?: number): Promise<StatsRebuildResult> {
    const target = statDate ?? yesterdayUtc();
    const acquired = await tryAcquireLock();
    if (!acquired) {
      return {
        acquired: false,
        stat_date: target,
        merchant_rows: 0,
        gateway_rows: 0,
      };
    }

    try {
      const { start, end } = parseStatDate(target);
      const leafRows = await queryLeafRows(start, end);

      const merchantRows = buildMerchantRows(leafRows, target);
      const gatewayRows = buildGatewayRows(leafRows, target);

      await db.transaction(async (tx) => {
        await tx
          .delete(merchant_daily_stats)
          .where(eq(merchant_daily_stats.stat_date, target));
        await tx
          .delete(gateway_daily_stats)
          .where(eq(gateway_daily_stats.stat_date, target));

        if (merchantRows.length > 0) {
          await tx.insert(merchant_daily_stats).values(merchantRows);
        }
        if (gatewayRows.length > 0) {
          await tx.insert(gateway_daily_stats).values(gatewayRows);
        }
      });

      return {
        acquired: true,
        stat_date: target,
        merchant_rows: merchantRows.length,
        gateway_rows: gatewayRows.length,
      };
    } finally {
      await releaseLock();
    }
  },
};

async function queryLeafRows(start: Date, end: Date): Promise<LeafRow[]> {
  const rows = await db.execute(sql`
    select
      merchant_id,
      main_channel_id as product_id,
      sub_channel_id as channel_id,
      gateway_id,
      currency,
      direction,
      count(*)::int as order_count,
      count(*) filter (where pay_status = 'paid')::int as success_count,
      count(*) filter (
        where pay_status in ('failed', 'returned', 'closed', 'reversed')
      )::int as failed_count,
      coalesce(sum(amount) filter (where pay_status = 'paid'), 0)::int as success_amount,
      coalesce(sum(amount) filter (
        where pay_status in ('failed', 'returned', 'closed', 'reversed')
      ), 0)::int as failed_amount,
      coalesce(sum(fee_amount) filter (where pay_status = 'paid'), 0)::int as success_fee_amount,
      coalesce(sum(fee_amount) filter (
        where pay_status in ('failed', 'returned', 'closed', 'reversed')
      ), 0)::int as failed_fee_amount,
      coalesce(sum(cost_amount) filter (where pay_status = 'paid'), 0)::int as success_cost_amount,
      coalesce(sum(cost_amount) filter (
        where pay_status in ('failed', 'returned', 'closed', 'reversed')
      ), 0)::int as failed_cost_amount
    from orders
    where deleted_at is null
      and coalesce(paid_at, failed_at, created_at) >= ${start.toISOString()}::timestamptz
      and coalesce(paid_at, failed_at, created_at) < ${end.toISOString()}::timestamptz
    group by merchant_id, main_channel_id, sub_channel_id, gateway_id, currency, direction
  `);
  return (rows as unknown as LeafRow[]).map(normalizeLeafRow);
}

function normalizeLeafRow(row: LeafRow): LeafRow {
  return {
    merchant_id: Number(row.merchant_id),
    product_id: row.product_id === null ? null : Number(row.product_id),
    channel_id: row.channel_id === null ? null : Number(row.channel_id),
    gateway_id: row.gateway_id === null ? null : Number(row.gateway_id),
    currency: row.currency,
    direction: row.direction as Direction,
    order_count: Number(row.order_count),
    success_count: Number(row.success_count),
    failed_count: Number(row.failed_count),
    success_amount: Number(row.success_amount),
    failed_amount: Number(row.failed_amount),
    success_fee_amount: Number(row.success_fee_amount),
    failed_fee_amount: Number(row.failed_fee_amount),
    success_cost_amount: Number(row.success_cost_amount),
    failed_cost_amount: Number(row.failed_cost_amount),
  };
}

function buildMerchantRows(
  rows: LeafRow[],
  statDate: number,
): (typeof merchant_daily_stats.$inferInsert)[] {
  const groups = new Map<
    string,
    {
      merchant_id: number;
      product_id: number | null;
      channel_id: number | null;
      gateway_id: number | null;
      currency: string;
      direction: Direction;
      metrics: Metrics;
    }
  >();

  for (const row of rows) {
    for (const level of ROLLUP_LEVELS) {
      const dim = level(row);
      const key = [
        row.merchant_id,
        row.currency,
        row.direction,
        dim.product_id,
        dim.channel_id,
        dim.gateway_id,
      ].join(":");
      const group = groups.get(key) ?? {
        merchant_id: row.merchant_id,
        ...dim,
        currency: row.currency,
        direction: row.direction,
        metrics: emptyMetrics(),
      };
      addMetrics(group.metrics, row);
      groups.set(key, group);
    }
  }

  return [...groups.values()].map((group) => ({
    merchant_id: group.merchant_id,
    product_id: group.product_id,
    channel_id: group.channel_id,
    gateway_id: group.gateway_id,
    currency: group.currency,
    direction: group.direction,
    stat_date: statDate,
    ...group.metrics,
    success_rate: successRate(group.metrics),
  }));
}

function buildGatewayRows(
  rows: LeafRow[],
  statDate: number,
): (typeof gateway_daily_stats.$inferInsert)[] {
  const groups = new Map<
    string,
    { gateway_id: number; currency: string; metrics: Metrics }
  >();

  for (const row of rows) {
    if (row.gateway_id === null) continue;
    const key = `${row.gateway_id}:${row.currency}`;
    const group = groups.get(key) ?? {
      gateway_id: row.gateway_id,
      currency: row.currency,
      metrics: emptyMetrics(),
    };
    addMetrics(group.metrics, row);
    groups.set(key, group);
  }

  return [...groups.values()].map((group) => ({
    gateway_id: group.gateway_id,
    currency: group.currency,
    stat_date: statDate,
    ...group.metrics,
    success_rate: successRate(group.metrics),
  }));
}

function emptyMetrics(): Metrics {
  return {
    order_count: 0,
    success_count: 0,
    failed_count: 0,
    success_amount: 0,
    failed_amount: 0,
    success_fee_amount: 0,
    failed_fee_amount: 0,
    success_cost_amount: 0,
    failed_cost_amount: 0,
  };
}

function addMetrics(metrics: Metrics, row: LeafRow): void {
  metrics.order_count += row.order_count;
  metrics.success_count += row.success_count;
  metrics.failed_count += row.failed_count;
  metrics.success_amount += row.success_amount;
  metrics.failed_amount += row.failed_amount;
  metrics.success_fee_amount += row.success_fee_amount;
  metrics.failed_fee_amount += row.failed_fee_amount;
  metrics.success_cost_amount += row.success_cost_amount;
  metrics.failed_cost_amount += row.failed_cost_amount;
}

function successRate(metrics: Metrics): number {
  if (metrics.order_count === 0) return 0;
  return Math.round((metrics.success_count * 10000) / metrics.order_count);
}

/** 默认统计昨天（UTC），与 crontab 每日 0 点触发对齐 */
function yesterdayUtc(): number {
  const d = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return Number(
    `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(
      d.getUTCDate(),
    ).padStart(2, "0")}`,
  );
}

function parseStatDate(statDate: number): { start: Date; end: Date } {
  const text = String(statDate);
  if (!/^\d{8}$/.test(text)) {
    throw new Error(`stat_date 必须是 YYYYMMDD，收到 ${statDate}`);
  }
  const start = new Date(
    Date.UTC(
      Number(text.slice(0, 4)),
      Number(text.slice(4, 6)) - 1,
      Number(text.slice(6, 8)),
    ),
  );
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
}

async function tryAcquireLock(): Promise<boolean> {
  const rows = await db.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_lock(hashtext(${LOCK_NAME})) as locked`,
  );
  return Boolean(rows[0]?.locked);
}

async function releaseLock(): Promise<void> {
  await db.execute(sql`select pg_advisory_unlock(hashtext(${LOCK_NAME}))`);
}
