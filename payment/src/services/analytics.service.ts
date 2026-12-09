import { sql, type SQL } from "drizzle-orm";
import { db } from "#database";

export interface Metrics {
  order_count: number;
  success_count: number;
  failed_count: number;
  success_amount: number;
  failed_amount: number;
  success_fee_amount: number;
  success_cost_amount: number;
  profit_amount: number;
  success_rate: number;
}

export interface DateRange {
  start: Date;
  end: Date;
}

export interface DashboardSummary {
  today: Metrics;
  yesterday: Metrics;
  last7: Metrics;
  last30: Metrics;
}

export interface DailyPoint {
  stat_date: number;
  metrics: Metrics;
}

export interface DimensionMetrics {
  id: number;
  name: string;
  today: Metrics;
  yesterday: Metrics;
  last7: Metrics;
  last30: Metrics;
}

const METRIC_FIELDS = `
  count(*)::int as order_count,
  count(*) filter (where pay_status = 'paid')::int as success_count,
  count(*) filter (where pay_status in ('failed','returned','expired','reversed'))::int as failed_count,
  coalesce(sum(amount) filter (where pay_status = 'paid'), 0)::bigint as success_amount,
  coalesce(sum(amount) filter (where pay_status in ('failed','returned','expired','reversed')), 0)::bigint as failed_amount,
  coalesce(sum(fee_amount) filter (where pay_status = 'paid'), 0)::bigint as success_fee_amount,
  coalesce(sum(cost_amount) filter (where pay_status = 'paid'), 0)::bigint as success_cost_amount,
  coalesce(sum(profit_amount) filter (where pay_status = 'paid'), 0)::bigint as profit_amount
`;

export const analyticsService = {
  async summary(merchantId?: number): Promise<DashboardSummary> {
    const todayStart = utcDayStart(0);
    const yesterdayStart = utcDayStart(-1);
    const tomorrowStart = utcDayStart(1);

    const [today, yesterday, last7, last30] = await Promise.all([
      aggregate(todayStart, tomorrowStart, merchantId),
      aggregate(yesterdayStart, todayStart, merchantId),
      aggregate(utcDayStart(-6), tomorrowStart, merchantId),
      aggregate(utcDayStart(-29), tomorrowStart, merchantId),
    ]);
    return { today, yesterday, last7, last30 };
  },

  async dailySeries(days: number, merchantId?: number): Promise<DailyPoint[]> {
    const start = utcDayStart(-(days - 1));
    const end = utcDayStart(1);
    const merchantCond = merchantId
      ? sql` and merchant_id = ${merchantId}`
      : sql``;
    const rows = await db.execute(sql`
      select
        to_char(created_at at time zone 'UTC', 'YYYYMMDD')::int as stat_date,
        ${sql.raw(METRIC_FIELDS)}
      from orders
      where deleted_at is null
        and created_at >= ${start.toISOString()}::timestamptz
        and created_at < ${end.toISOString()}::timestamptz
        ${merchantCond}
      group by 1
      order by 1
    `);
    return (rows as unknown as Record<string, unknown>[]).map((row) => ({
      stat_date: Number(row.stat_date),
      metrics: normalizeMetrics(row),
    }));
  },

  async byGateway(): Promise<DimensionMetrics[]> {
    const rows = await db.execute(sql`
      select
        o.gateway_id as id,
        coalesce(g.name, '未分配网关') as name,
        ${periodMetricColumns()}
      from orders o
      left join gateways g on g.id = o.gateway_id
      where o.deleted_at is null and o.gateway_id is not null
      group by o.gateway_id, g.name
      order by last30_success_amount desc
    `);
    return (rows as unknown as Record<string, unknown>[]).map((row) => ({
      id: Number(row.id),
      name: String(row.name),
      today: normalizeMetrics(row, "today_"),
      yesterday: normalizeMetrics(row, "yesterday_"),
      last7: normalizeMetrics(row, "last7_"),
      last30: normalizeMetrics(row, "last30_"),
    }));
  },

  async byMerchant(): Promise<DimensionMetrics[]> {
    const rows = await db.execute(sql`
      select
        o.merchant_id as id,
        coalesce(m.full_name, '未知商户') as name,
        ${periodMetricColumns()}
      from orders o
      left join merchants m on m.id = o.merchant_id
      where o.deleted_at is null
      group by o.merchant_id, m.full_name
      order by last30_success_amount desc
    `);
    return (rows as unknown as Record<string, unknown>[]).map((row) => ({
      id: Number(row.id),
      name: String(row.name),
      today: normalizeMetrics(row, "today_"),
      yesterday: normalizeMetrics(row, "yesterday_"),
      last7: normalizeMetrics(row, "last7_"),
      last30: normalizeMetrics(row, "last30_"),
    }));
  },

  /** 按方向拆分（近 30 天） */
  async byDirection() {
    const start = utcDayStart(-29);
    const end = utcDayStart(1);
    const rows = await db.execute(sql`
      select
        direction,
        count(*)::int as order_count,
        count(*) filter (where pay_status = 'paid')::int as success_count,
        coalesce(sum(amount) filter (where pay_status = 'paid'), 0)::bigint as success_amount,
        coalesce(sum(profit_amount) filter (where pay_status = 'paid'), 0)::bigint as profit_amount
      from orders
      where deleted_at is null
        and created_at >= ${start.toISOString()}::timestamptz
        and created_at < ${end.toISOString()}::timestamptz
      group by direction
    `);
    return (rows as unknown as Record<string, unknown>[]).map((row) => ({
      direction: String(row.direction),
      order_count: Number(row.order_count),
      success_count: Number(row.success_count),
      success_amount: Number(row.success_amount),
      profit_amount: Number(row.profit_amount),
    }));
  },
};

function periodMetricColumns(): SQL {
  const prefixes: Array<[string, string]> = [
    ["today", utcDayStartIso(0)],
    ["yesterday", utcDayStartIso(-1)],
    ["last7", utcDayStartIso(-6)],
    ["last30", utcDayStartIso(-29)],
  ];
  return sql.join(
    prefixes.map(([prefix, start]) => sql.raw(periodColumns(prefix, start))),
    sql.raw(",\n"),
  );
}

function periodColumns(prefix: string, startIso: string): string {
  const cond =
    prefix === "yesterday"
      ? `o.created_at >= '${startIso}'::timestamptz and o.created_at < '${utcDayStartIso(0)}'::timestamptz`
      : `o.created_at >= '${startIso}'::timestamptz`;
  return `
    count(*) filter (where ${cond})::int as ${prefix}_order_count,
    count(*) filter (where ${cond} and pay_status = 'paid')::int as ${prefix}_success_count,
    coalesce(sum(amount) filter (where ${cond} and pay_status = 'paid'), 0)::bigint as ${prefix}_success_amount,
    coalesce(sum(fee_amount) filter (where ${cond} and pay_status = 'paid'), 0)::bigint as ${prefix}_success_fee_amount,
    coalesce(sum(cost_amount) filter (where ${cond} and pay_status = 'paid'), 0)::bigint as ${prefix}_success_cost_amount,
    coalesce(sum(profit_amount) filter (where ${cond} and pay_status = 'paid'), 0)::bigint as ${prefix}_profit_amount,
    count(*) filter (where ${cond} and pay_status in ('failed','returned','expired','reversed'))::int as ${prefix}_failed_count
  `;
}

async function aggregate(
  start: Date,
  end: Date,
  merchantId?: number,
): Promise<Metrics> {
  const merchantCond = merchantId
    ? sql` and merchant_id = ${merchantId}`
    : sql``;
  const rows = await db.execute(sql`
    select ${sql.raw(METRIC_FIELDS)}
    from orders
    where deleted_at is null
      and created_at >= ${start.toISOString()}::timestamptz
      and created_at < ${end.toISOString()}::timestamptz
      ${merchantCond}
  `);
  return normalizeMetrics((rows[0] ?? {}) as Record<string, unknown>);
}

function normalizeMetrics(
  row: Record<string, unknown>,
  prefix = "",
): Metrics {
  const orderCount = Number(row[`${prefix}order_count`] ?? 0);
  const successCount = Number(row[`${prefix}success_count`] ?? 0);
  return {
    order_count: orderCount,
    success_count: successCount,
    failed_count: Number(row[`${prefix}failed_count`] ?? 0),
    success_amount: Number(row[`${prefix}success_amount`] ?? 0),
    failed_amount: Number(row[`${prefix}failed_amount`] ?? 0),
    success_fee_amount: Number(row[`${prefix}success_fee_amount`] ?? 0),
    success_cost_amount: Number(row[`${prefix}success_cost_amount`] ?? 0),
    profit_amount: Number(row[`${prefix}profit_amount`] ?? 0),
    success_rate:
      orderCount === 0 ? 0 : Math.round((successCount * 10000) / orderCount),
  };
}

function utcDayStart(offsetDays: number): Date {
  const now = new Date();
  return new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() + offsetDays,
    ),
  );
}

function utcDayStartIso(offsetDays: number): string {
  return utcDayStart(offsetDays).toISOString();
}
