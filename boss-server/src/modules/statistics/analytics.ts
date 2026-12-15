import { and, count, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import { gateway_daily_stats, merchant_daily_stats, merchants, gateways } from "#database/schema";
import { db } from "#database";
import { formatStatDate, tzDayStart } from "#library/timezone";
import { orderMetrics, orderWindow, successRate } from "./index";

export interface Metrics {
  order_count: number;
  success_count: number;
  failed_count: number;
  success_amount: number;
  success_fee_amount: number;
  success_cost_amount: number;
  profit_amount: number;
  success_rate: number;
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

export type Board = "system" | "merchants" | "gateways";
export interface BoardFilter {
  board: Board;
  currency: string;
  days: number;
  id?: number;
}

function metrics(row: Record<string, unknown> = {}): Metrics {
  const orders = Number(row.order_count ?? 0);
  const success = Number(row.success_count ?? 0);
  const fees = Number(row.success_fee_amount ?? 0);
  const cost = Number(row.success_cost_amount ?? 0);
  return {
    order_count: orders,
    success_count: success,
    failed_count: Number(row.failed_count ?? 0),
    success_amount: Number(row.success_amount ?? 0),
    success_fee_amount: fees,
    success_cost_amount: cost,
    profit_amount: fees - cost,
    success_rate: successRate({ order_count: orders, success_count: success }),
  };
}

function total(rows: Metrics[]) {
  const sums: Record<string, number> = {};
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) sums[key] = (sums[key] ?? 0) + value;
  }
  return metrics(sums);
}

// 历史只取商户顶层汇总，避免将主通道、子通道和网关明细重复相加。
const merchantTotal = sql`main_channel_id is null and sub_channel_id is null and gateway_id is null`;

async function history(days: number, gateway: boolean, id?: number, currency?: string) {
  const table = gateway ? sql`gateway_daily_stats` : sql`merchant_daily_stats`;
  const key = gateway ? sql`gateway_id` : sql`merchant_id`;
  const rows = await db.execute(sql`
    select stat_date, sum(order_count) order_count, sum(success_count) success_count,
      sum(failed_count) failed_count, sum(success_amount) success_amount,
      sum(success_fee_amount) success_fee_amount,
      sum(success_cost_amount) success_cost_amount
    from ${table}
    where deleted_at is null and stat_date >= ${formatStatDate(tzDayStart(-days))}
      and stat_date < ${formatStatDate(new Date())}
      ${gateway ? sql`` : sql`and ${merchantTotal}`}
      ${id ? sql`and ${key} = ${id}` : sql``}
      ${currency ? sql`and currency = ${currency}` : sql``}
    group by stat_date order by stat_date
  `);
  return rows.map((row) => ({ stat_date: Number(row.stat_date), metrics: metrics(row) }));
}

export const analyticsService = {
  async board({ board, currency, days, id }: BoardFilter) {
    const gateway = board === "gateways";
    const key = gateway ? sql`gateway_id` : board === "merchants" ? sql`merchant_id` : sql`direction`;
    const name = gateway ? sql`g.name` : board === "merchants" ? sql`m.full_name` :
      sql`case when d.dimension = 'payin' then '代收' else '代付' end`;
    const join = gateway ? sql`left join gateways g on g.id = d.dimension` :
      board === "merchants" ? sql`left join merchants m on m.id = d.dimension` : sql``;
    const [live, series] = await Promise.all([
      db.execute(sql`
        select d.*, ${name} as name from (
          select ${key} as dimension, ${orderMetrics}
          from orders where ${orderWindow(tzDayStart(), tzDayStart(1))}
            and currency = ${currency} and ${key} is not null
            ${id && board !== "system" ? sql`and ${key} = ${id}` : sql``}
          group by ${key}
        ) d ${join} order by success_amount desc, d.dimension
      `),
      history(days, gateway, board === "system" ? undefined : id, currency),
    ]);
    const rows = live.map((row) => ({ name: String(row.name ?? "已删除"), metrics: metrics(row) }));
    return { today: total(rows.map((row) => row.metrics)), rows, series };
  },

  async summary(merchantId?: number) {
    const [live, series] = await Promise.all([
      db.execute(sql`select ${orderMetrics} from orders
        where ${orderWindow(tzDayStart(), tzDayStart(1))}
        ${merchantId ? sql`and merchant_id = ${merchantId}` : sql``}`),
      history(29, false, merchantId),
    ]);
    const today = metrics(live[0]);
    const yesterdayDate = formatStatDate(tzDayStart(-1));
    const yesterday = series.find((p) => p.stat_date === yesterdayDate)?.metrics ?? metrics();
    if (today.order_count) series.push({ stat_date: formatStatDate(new Date()), metrics: today });
    const week = formatStatDate(tzDayStart(-6));
    return {
      today, yesterday, series,
      last7: total(series.filter((p) => p.stat_date >= week).map((p) => p.metrics)),
      last30: total(series.map((p) => p.metrics)),
    };
  },
};

export interface HistoryFilter {
  gateway: boolean;
  id?: number;
  from?: number;
  to: number;
  currency?: string;
  direction?: string;
  page: number;
  limit: number;
}

// 商户日表保留交易方向。网关日表没有方向，按同日同币种的网关明细汇总。
const dailySettlement = sql`case when ${merchant_daily_stats.direction} = 'payout'
  then ${merchant_daily_stats.success_amount}::bigint + ${merchant_daily_stats.success_fee_amount}
  else ${merchant_daily_stats.success_amount}::bigint - ${merchant_daily_stats.success_fee_amount} end`;

const gatewaySettlement = sql`case when ${gateway_daily_stats.success_count} = 0 then 0 else (
  select case when sum(${merchant_daily_stats.success_count}) = ${gateway_daily_stats.success_count}
    then sum(${dailySettlement}) end
  from ${merchant_daily_stats}
  where ${merchant_daily_stats.gateway_id} = ${gateway_daily_stats.gateway_id}
    and ${merchant_daily_stats.stat_date} = ${gateway_daily_stats.stat_date}
    and ${merchant_daily_stats.currency} = ${gateway_daily_stats.currency}
    and ${merchant_daily_stats.deleted_at} is null
) end`;

export async function dailyStats(filter: HistoryFilter) {
  const { gateway, id, from, to, currency, direction, page, limit } = filter;
  const table = gateway ? gateway_daily_stats : merchant_daily_stats;
  const key = gateway ? gateway_daily_stats.gateway_id : merchant_daily_stats.merchant_id;
  const where = and(
    isNull(table.deleted_at),
    lte(table.stat_date, to),
    from ? gte(table.stat_date, from) : undefined,
    id ? eq(key, id) : undefined,
    currency ? eq(table.currency, currency) : undefined,
    !gateway ? merchantTotal : undefined,
    !gateway && (direction === "payin" || direction === "payout")
      ? eq(merchant_daily_stats.direction, direction) : undefined,
  );
  const source = gateway
    ? db.select({ stat: gateway_daily_stats, name: gateways.name, settlement: gatewaySettlement.mapWith(Number) }).from(gateway_daily_stats)
        .leftJoin(gateways, eq(key, gateways.id))
    : db.select({ stat: merchant_daily_stats, name: merchants.full_name, settlement: dailySettlement.mapWith(Number) }).from(merchant_daily_stats)
        .leftJoin(merchants, eq(key, merchants.id));
  const [rows, [result]] = await Promise.all([
    source.where(where).orderBy(desc(table.stat_date), desc(table.id)).limit(limit).offset((page - 1) * limit),
    db.select({
      n: count(),
      orders: sql`coalesce(sum(${table.order_count}), 0)`.mapWith(Number),
    }).from(table).where(where),
  ]);
  return { rows, total: result?.n ?? 0, orders: result?.orders ?? 0, page, limit };
}
