import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  gateways,
  merchant_daily_stats,
  merchant_wallet_ledgers,
  merchants,
  order_request_logs,
  orders,
} from "#database/schema";
import type { Order } from "#database/schema";

export interface ListQuery {
  page: number;
  limit: number;
  id?: number;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  /** "1" 表示回收站（只看软删除数据） */
  trash?: string;
}

export interface OrderListQuery extends ListQuery {
  pay_status?: string;
  direction?: string;
  merchant_id?: number;
  order_no?: string;
  merchant_no?: string;
}

export interface SettlementListQuery extends ListQuery {
  settlement_status?: string;
  direction?: string;
  merchant_id?: number;
  currency?: string;
}

export interface CallbackLogListQuery extends ListQuery {
  log_type?: string;
  result?: string;
  order_no?: string;
  merchant_id?: number;
}

export interface MerchantListQuery extends ListQuery {
  enabled?: boolean;
}

export interface GatewayListQuery extends ListQuery {
  enabled?: boolean;
  direction?: string;
}

export interface MerchantListRow {
  id: number;
  username: string;
  full_name: string;
  short_name: string;
  enabled: boolean;
  created_at: Date;
}

export interface MerchantListResult {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: MerchantListRow[];
}

export type GatewayListRow = typeof gateways.$inferSelect;

export interface GatewayListResult {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: GatewayListRow[];
}

export interface OrderListResult {
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: Order[];
}

/** 管理后台 / 商户后台的只读查询 */
export const portalService = {
  async overview() {
    const todayStart = new Date();
    todayStart.setUTCHours(0, 0, 0, 0);

    const [merchantRow] = await db
      .select({ value: sql<number>`count(*)` })
      .from(merchants)
      .where(isNull(merchants.deleted_at));
    const [gatewayRow] = await db
      .select({ value: sql<number>`count(*)` })
      .from(gateways)
      .where(and(eq(gateways.enabled, true), isNull(gateways.deleted_at)));
    const [ordersToday] = await db
      .select({
        total: sql<number>`count(*)`,
        paid: sql<number>`count(*) filter (where ${orders.pay_status} = 'paid')`,
        volume: sql<number>`coalesce(sum(${orders.amount}) filter (where ${orders.pay_status} = 'paid'), 0)`,
      })
      .from(orders)
      .where(
        and(sql`${orders.created_at} >= ${todayStart.toISOString()}::timestamptz`),
      );

    return {
      merchants: Number(merchantRow?.value ?? 0),
      gateways: Number(gatewayRow?.value ?? 0),
      ordersToday: Number(ordersToday?.total ?? 0),
      paidToday: Number(ordersToday?.paid ?? 0),
      volumeToday: Number(ordersToday?.volume ?? 0),
    };
  },

  async listMerchants(
    query: MerchantListQuery,
  ): Promise<MerchantListResult> {
    const conditions = [
      query.trash === "1" ? isNotNull(merchants.deleted_at) : isNull(merchants.deleted_at),
    ];
    if (query.id !== undefined && !Number.isNaN(query.id)) {
      conditions.push(eq(merchants.id, query.id));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(merchants.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(merchants.created_at, to));
    }
    if (query.updated_from) {
      const from = dayStart(query.updated_from);
      if (from) conditions.push(gte(merchants.updated_at, from));
    }
    if (query.updated_to) {
      const to = dayEnd(query.updated_to);
      if (to) conditions.push(lte(merchants.updated_at, to));
    }
    if (query.enabled !== undefined) {
      conditions.push(eq(merchants.enabled, query.enabled));
    }

    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db.select({ total: sql<number>`count(*)` }).from(merchants).where(where),
      db
        .select({
          id: merchants.id,
          username: merchants.username,
          full_name: merchants.full_name,
          short_name: merchants.short_name,
          enabled: merchants.enabled,
          created_at: merchants.created_at,
        })
        .from(merchants)
        .where(where)
        .orderBy(desc(merchants.id))
        .limit(query.limit)
        .offset(offset),
    ]);

    const total = Number(countRow[0]?.total ?? 0);
    return {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      items,
    };
  },

  async listOrders(
    query: OrderListQuery,
    merchantId?: number,
  ): Promise<OrderListResult> {
    const conditions = [
      query.trash === "1" ? isNotNull(orders.deleted_at) : isNull(orders.deleted_at),
    ];
    if (merchantId !== undefined) {
      conditions.push(eq(orders.merchant_id, merchantId));
    } else if (query.merchant_id !== undefined) {
      conditions.push(eq(orders.merchant_id, query.merchant_id));
    }
    if (query.pay_status) {
      conditions.push(eq(orders.pay_status, query.pay_status));
    }
    if (query.direction) {
      conditions.push(eq(orders.direction, query.direction));
    }
    if (query.order_no) {
      conditions.push(eq(orders.order_no, query.order_no));
    }
    if (query.merchant_no) {
      conditions.push(eq(orders.merchant_no, query.merchant_no));
    }
    if (query.id !== undefined && !Number.isNaN(query.id)) {
      conditions.push(eq(orders.id, query.id));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(orders.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(orders.created_at, to));
    }
    if (query.updated_from) {
      const from = dayStart(query.updated_from);
      if (from) conditions.push(gte(orders.updated_at, from));
    }
    if (query.updated_to) {
      const to = dayEnd(query.updated_to);
      if (to) conditions.push(lte(orders.updated_at, to));
    }

    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db.select({ total: sql<number>`count(*)` }).from(orders).where(where),
      db
        .select()
        .from(orders)
        .where(where)
        .orderBy(desc(orders.id))
        .limit(query.limit)
        .offset(offset),
    ]);

    const total = Number(countRow[0]?.total ?? 0);
    return {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      items,
    };
  },

  async orderDetail(id: number, merchantId?: number) {
    const conditions = [eq(orders.id, id), isNull(orders.deleted_at)];
    if (merchantId !== undefined) {
      conditions.push(eq(orders.merchant_id, merchantId));
    }
    const [order] = await db
      .select()
      .from(orders)
      .where(and(...conditions))
      .limit(1);
    if (!order) return null;

    const logs = await db
      .select()
      .from(order_request_logs)
      .where(eq(order_request_logs.order_id, id))
      .orderBy(desc(order_request_logs.id))
      .limit(50);

    return { order, logs };
  },

  async listGateways(query: GatewayListQuery): Promise<GatewayListResult> {
    const conditions = [
      query.trash === "1" ? isNotNull(gateways.deleted_at) : isNull(gateways.deleted_at),
    ];
    if (query.id !== undefined && !Number.isNaN(query.id)) {
      conditions.push(eq(gateways.id, query.id));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(gateways.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(gateways.created_at, to));
    }
    if (query.updated_from) {
      const from = dayStart(query.updated_from);
      if (from) conditions.push(gte(gateways.updated_at, from));
    }
    if (query.updated_to) {
      const to = dayEnd(query.updated_to);
      if (to) conditions.push(lte(gateways.updated_at, to));
    }
    if (query.enabled !== undefined) {
      conditions.push(eq(gateways.enabled, query.enabled));
    }
    if (query.direction) {
      conditions.push(eq(gateways.direction, query.direction));
    }

    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db.select({ total: sql<number>`count(*)` }).from(gateways).where(where),
      db
        .select()
        .from(gateways)
        .where(where)
        .orderBy(gateways.id)
        .limit(query.limit)
        .offset(offset),
    ]);

    const total = Number(countRow[0]?.total ?? 0);
    return {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      items,
    };
  },

  /** 最近一天商户级汇总（各维度为 NULL 的行） */
  async latestStats() {
    const [latest] = await db
      .select({ stat_date: merchant_daily_stats.stat_date })
      .from(merchant_daily_stats)
      .orderBy(desc(merchant_daily_stats.stat_date))
      .limit(1);
    if (!latest) return { stat_date: null, rows: [] };

    const rows = await db
      .select({
        stat: merchant_daily_stats,
        merchant_name: merchants.full_name,
      })
      .from(merchant_daily_stats)
      .leftJoin(merchants, eq(merchants.id, merchant_daily_stats.merchant_id))
      .where(
        and(
          eq(merchant_daily_stats.stat_date, latest.stat_date),
          isNull(merchant_daily_stats.product_id),
          isNull(merchant_daily_stats.channel_id),
          isNull(merchant_daily_stats.gateway_id),
        ),
      )
      .orderBy(merchant_daily_stats.merchant_id);

    return {
      stat_date: latest.stat_date,
      rows: rows.map((row) => ({
        ...row.stat,
        merchant_name: row.merchant_name,
      })),
    };
  },

  async merchantLedgers(merchantId: number, limit = 20) {
    return db
      .select()
      .from(merchant_wallet_ledgers)
      .where(eq(merchant_wallet_ledgers.merchant_id, merchantId))
      .orderBy(desc(merchant_wallet_ledgers.id))
      .limit(limit);
  },

  /** 结算订单列表：已结算 / 结算失败 */
  async listSettlements(query: SettlementListQuery) {
    const conditions = [
      isNull(orders.deleted_at),
      sql`${orders.settlement_status} in ('success', 'failed')`,
    ];
    if (query.settlement_status) {
      conditions.push(eq(orders.settlement_status, query.settlement_status));
    }
    if (query.direction) {
      conditions.push(eq(orders.direction, query.direction));
    }
    if (query.merchant_id !== undefined) {
      conditions.push(eq(orders.merchant_id, query.merchant_id));
    }
    if (query.currency) {
      conditions.push(eq(orders.currency, query.currency));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(orders.settlement_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(orders.settlement_at, to));
    }

    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;
    const [countRow, items] = await Promise.all([
      db.select({ total: sql<number>`count(*)` }).from(orders).where(where),
      db
        .select()
        .from(orders)
        .where(where)
        .orderBy(desc(orders.settlement_at), desc(orders.id))
        .limit(query.limit)
        .offset(offset),
    ]);
    const total = Number(countRow[0]?.total ?? 0);
    return {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      items,
    };
  },

  /** 回调 / 通知日志列表 */
  async listCallbackLogs(query: CallbackLogListQuery) {
    const conditions = [isNull(order_request_logs.deleted_at)];
    if (query.log_type) {
      conditions.push(eq(order_request_logs.log_type, query.log_type as never));
    }
    if (query.result) {
      conditions.push(eq(order_request_logs.result, query.result as never));
    }
    if (query.order_no) {
      conditions.push(eq(order_request_logs.order_no, query.order_no));
    }
    if (query.merchant_id !== undefined) {
      conditions.push(eq(orders.merchant_id, query.merchant_id));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(order_request_logs.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(order_request_logs.created_at, to));
    }
    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db
        .select({ total: sql<number>`count(*)` })
        .from(order_request_logs)
        .leftJoin(orders, eq(orders.id, order_request_logs.order_id))
        .where(where),
      db
        .select({
          id: order_request_logs.id,
          order_id: order_request_logs.order_id,
          order_no: order_request_logs.order_no,
          log_type: order_request_logs.log_type,
          request_url: order_request_logs.request_url,
          response_code: order_request_logs.response_code,
          duration_ms: order_request_logs.duration_ms,
          result: order_request_logs.result,
          error: order_request_logs.error,
          created_at: order_request_logs.created_at,
          merchant_id: orders.merchant_id,
          direction: orders.direction,
        })
        .from(order_request_logs)
        .leftJoin(orders, eq(orders.id, order_request_logs.order_id))
        .where(where)
        .orderBy(desc(order_request_logs.id))
        .limit(query.limit)
        .offset(offset),
    ]);
    const total = Number(countRow[0]?.total ?? 0);
    return {
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
      items,
    };
  },

  async merchantRecentOrders(merchantId: number, limit = 8) {
    return db
      .select()
      .from(orders)
      .where(
        and(eq(orders.merchant_id, merchantId), isNull(orders.deleted_at)),
      )
      .orderBy(desc(orders.id))
      .limit(limit);
  },
};

/** 日期筛选输入（YYYY-MM-DD）转 UTC 日界；非法值返回 undefined */
function dayStart(value: string): Date | undefined {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function dayEnd(value: string): Date | undefined {
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
