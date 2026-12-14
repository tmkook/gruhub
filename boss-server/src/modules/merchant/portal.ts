import { containsText } from "#library/list-search";
import { dayEnd, dayStart, tzDayStart } from "#library/timezone";
import { and, getTableColumns, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  channels,
  products,
  gateways,
  merchant_daily_stats,
  merchant_ledgers,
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
  paid_from?: string;
  paid_to?: string;
  amount?: string;
  channel_id?: number;
  pay_status?: string;
  direction?: string;
  merchant_id?: number;
  order_no?: string;
  merchant_no?: string;
  app_id?: string;
  product_code?: string;
  currency?: string;
  settlement_status?: string;
  notify_status?: string;
  gateway_no?: string;
  gateway_id?: number;

}

export interface SettlementListQuery extends ListQuery {
  settled_from?: string;
  settled_to?: string;
  merchant_no?: string;
  order_no?: string;
  settlement_status?: string;
  direction?: string;
  merchant_id?: number;
  currency?: string;
}

export interface CallbackLogListQuery extends ListQuery {
  merchant_no?: string;
  log_type?: string;
  result?: string;
  order_no?: string;
  merchant_id?: number;
}

export interface MerchantListQuery extends ListQuery {
  q?: string;
  enabled?: boolean;
}

export interface GatewayListQuery extends ListQuery {
  q?: string;
  enabled?: boolean;
  direction?: string;
}

export interface MerchantListRow {
  id: number;
  balance: number;
  currency: string;
  username: string;
  full_name: string;
  short_name: string;
  legal_name: string;
  legal_phone: string;
  legal_email: string;
  legal_idcard: string;
  legal_address: string;
  legal_license: string | null;
  legal_entity_type: string;
  legal_idcard_photo: string | null;
  legal_license_photo: string | null;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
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
  items: Array<Order & { product_code?: string | null; product_name?: string | null; channel_name?: string | null; gateway_name?: string | null; merchant_name?: string | null }>;
}

/** 管理后台 / 商户后台的只读查询 */
export const portalService = {
  async overview() {
    const todayStart = tzDayStart(0);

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
    if (query.q) conditions.push(containsText(query.q, merchants.full_name, merchants.short_name, merchants.username));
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
          currency: merchants.currency,
          balance: merchants.balance,
          username: merchants.username,
          full_name: merchants.full_name,
          short_name: merchants.short_name,
          legal_name: merchants.legal_name,
          legal_phone: merchants.legal_phone,
          legal_email: merchants.legal_email,
          legal_idcard: merchants.legal_idcard,
          legal_address: merchants.legal_address,
          legal_license: merchants.legal_license,
          legal_entity_type: merchants.legal_entity_type,
          legal_idcard_photo: merchants.legal_idcard_photo,
          legal_license_photo: merchants.legal_license_photo,
          enabled: merchants.enabled,
          created_at: merchants.created_at,
          updated_at: merchants.updated_at,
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
    if (query.app_id) conditions.push(eq(orders.app_id, query.app_id));
    if (query.product_code) conditions.push(eq(products.code, query.product_code));
    if (query.currency) conditions.push(eq(orders.currency, query.currency.toUpperCase()));
    if (query.settlement_status) conditions.push(eq(orders.settlement_status, query.settlement_status));
    if (query.notify_status) {
      const eligible = sql`(${orders.pay_status} in ('paid', 'closed') or (${orders.pay_status} = 'reversed' and ${orders.paid_at} is not null)))`;
      conditions.push(query.notify_status === "none" ? sql`not ${eligible}` :
        sql`${eligible} and ${orders.notify_status} = ${query.notify_status}`);
    }
    if (query.gateway_id) conditions.push(eq(orders.gateway_id, query.gateway_id));
    if (query.gateway_no) conditions.push(sql`(${orders.gateway_no} = ${query.gateway_no} or ${orders.gateway_request_no} = ${query.gateway_no})`);
    const paidFrom = query.paid_from && dayStart(query.paid_from);
    const paidTo = query.paid_to && dayEnd(query.paid_to);
    if (paidFrom) conditions.push(gte(orders.paid_at, paidFrom));
    if (paidTo) conditions.push(lte(orders.paid_at, paidTo));
    if (query.channel_id !== undefined) conditions.push(eq(orders.channel_id, query.channel_id));
    if (query.amount) {
      const cents = /^\d+(?:\.\d{1,2})?$/.test(query.amount) ? Math.round(Number(query.amount) * 100) : NaN;
      conditions.push(Number.isSafeInteger(cents) && cents <= 2147483647 ? eq(orders.amount, cents) : sql`false`);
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
      db.select({ total: sql<number>`count(*)` }).from(orders).leftJoin(products, eq(products.id, orders.product_id)).where(where),
      db
        .select({ ...getTableColumns(orders), product_code: products.code, product_name: products.name,
          channel_name: channels.name, gateway_name: gateways.name, merchant_name: merchants.short_name })
        .from(orders).leftJoin(products, eq(products.id, orders.product_id))
        .leftJoin(channels, eq(channels.id, orders.channel_id))
        .leftJoin(gateways, eq(gateways.id, orders.gateway_id))
        .leftJoin(merchants, eq(merchants.id, orders.merchant_id))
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
      .select({
        ...getTableColumns(orders),
        merchant_name: merchants.short_name,
      })
      .from(orders)
      .leftJoin(merchants, eq(merchants.id, orders.merchant_id))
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
    if (query.q) conditions.push(containsText(query.q, gateways.name, gateways.currency, gateways.adapter_uri));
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
  async dailyStats(filter: { date?: number; merchant_id?: number; direction?: string; currency?: string }) {
    const [latest] = await db
      .select({ stat_date: merchant_daily_stats.stat_date })
      .from(merchant_daily_stats)
      .orderBy(desc(merchant_daily_stats.stat_date))
      .limit(1);
    const date = filter.date ?? latest?.stat_date;
    if (!date) return { stat_date: null, rows: [] };

    const rows = await db
      .select({
        stat: merchant_daily_stats,
        merchant_name: merchants.full_name,
      })
      .from(merchant_daily_stats)
      .leftJoin(merchants, eq(merchants.id, merchant_daily_stats.merchant_id))
      .where(
        and(
          eq(merchant_daily_stats.stat_date, date),
          filter.merchant_id ? eq(merchant_daily_stats.merchant_id, filter.merchant_id) : undefined,
          filter.direction ? sql`${merchant_daily_stats.direction} = ${filter.direction}` : undefined,
          filter.currency ? eq(merchant_daily_stats.currency, filter.currency.toUpperCase()) : undefined,
          isNull(merchant_daily_stats.product_id),
          isNull(merchant_daily_stats.channel_id),
          isNull(merchant_daily_stats.gateway_id),
        ),
      )
      .orderBy(merchant_daily_stats.merchant_id);

    return {
      stat_date: date,
      rows: rows.map((row) => ({
        ...row.stat,
        merchant_name: row.merchant_name,
      })),
    };
  },

  async merchantLedgers(merchantId: number, limit = 20) {
    return db
      .select()
      .from(merchant_ledgers)
      .where(eq(merchant_ledgers.merchant_id, merchantId))
      .orderBy(desc(merchant_ledgers.id))
      .limit(limit);
  },

  /** 结算订单列表：已结算 / 结算失败 */
  async listSettlements(query: SettlementListQuery) {
    const conditions = [
      isNull(orders.deleted_at),
      sql`${orders.settlement_status} in ('processing', 'success', 'failed')`,
    ];
    const settledFrom = query.settled_from && dayStart(query.settled_from);
    const settledTo = query.settled_to && dayEnd(query.settled_to);
    if (settledFrom) conditions.push(gte(orders.settlement_at, settledFrom));
    if (settledTo) conditions.push(lte(orders.settlement_at, settledTo));
    if (query.merchant_no) conditions.push(eq(orders.merchant_no, query.merchant_no));
    if (query.order_no) conditions.push(eq(orders.order_no, query.order_no));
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
      conditions.push(eq(orders.currency, query.currency.toUpperCase()));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(orders.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(orders.created_at, to));
    }

    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;
    const [countRow, items] = await Promise.all([
      db.select({ total: sql<number>`count(*)` }).from(orders).where(where),
      db
        .select({
          ...getTableColumns(orders),
          product_code: products.code,
          product_name: products.name,
          channel_name: channels.name,
          gateway_name: gateways.name,
          merchant_name: merchants.short_name,
        })
        .from(orders)
        .leftJoin(products, eq(products.id, orders.product_id))
        .leftJoin(channels, eq(channels.id, orders.channel_id))
        .leftJoin(gateways, eq(gateways.id, orders.gateway_id))
        .leftJoin(merchants, eq(merchants.id, orders.merchant_id))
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
    if (query.merchant_no) conditions.push(eq(orders.merchant_no, query.merchant_no));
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
          merchant_no: orders.merchant_no,
          log_type: order_request_logs.log_type,
          request_url: order_request_logs.request_url,
          response_code: order_request_logs.response_code,
          duration_ms: order_request_logs.duration_ms,
          result: order_request_logs.result,
          error: order_request_logs.error,
          created_at: order_request_logs.created_at,
          updated_at: order_request_logs.updated_at,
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
