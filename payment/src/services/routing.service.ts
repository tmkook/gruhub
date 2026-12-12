import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#database";
import {
  channel_gateways,
  channels,
  gateways,
  gateway_daily_stats,
  merchant_products,
  merchants,
  orders,
  product_channels,
  products,
} from "#database/schema";
import type { RoutingStrategy } from "#database/schema";
import { DIRECTION } from "#database/schema";
import type {
  CallbackEvent,
  PayinParams,
  PayinResult,
  PayoutParams,
  PayoutResult,
  RefundParams,
  RefundResult,
} from "../gateways/base-adapter";
import { CallbackVerificationError } from "../gateways/base-adapter";
import { loadAdapter } from "../gateways/factory";
import { formatStatDate, tzDayStart } from "#library/timezone";

export class ProductNotAuthorizedError extends Error {
  constructor(productCode: string, merchantId: number) {
    super(`Product ${productCode} not authorized for merchant ${merchantId}`);
    this.name = "ProductNotAuthorizedError";
  }
}

export class NoRouteAvailableError extends Error {
  constructor(productCode: string, currency: string, amount: number) {
    super(`No route for product ${productCode} ${currency} ${amount}`);
    this.name = "NoRouteAvailableError";
  }
}

/** 上游回调验签/解析失败（适配器错误的领域化包装） */
export class CallbackVerifyFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CallbackVerifyFailedError";
  }
}

export interface MatchRouteInput {
  merchant_id: number;
  product_code: string;
  direction: (typeof DIRECTION)[keyof typeof DIRECTION];
  amount: number;
  currency: string;
  /** 指定支付方式时只匹配该 pay_type 的网关 */
  pay_type?: string;
}

export interface RouteMatch {
  product: typeof products.$inferSelect;
  channel: typeof channels.$inferSelect;
  gateway: typeof gateways.$inferSelect;
  merchantProduct: typeof merchant_products.$inferSelect;
  strategy: RoutingStrategy;
}

type GatewayCandidate = {
  cg: typeof channel_gateways.$inferSelect;
  g: typeof gateways.$inferSelect;
};

type ChannelRow = {
  pc: typeof product_channels.$inferSelect;
  ch: typeof channels.$inferSelect;
};

interface GatewayMetrics {
  success_rate: number;
  today_orders: number;
  latency_ms: number | null;
}

/** 进程内适配器耗时 EWMA：speed 策略使用（多进程各自统计） */
const latencyEwma = new Map<number, number>();

/**
 * 三级路由：产品 → 通道 → 网关
 * - 产品：校验商户授权（merchant_products）
 * - 通道：按 priority 升序，同优先级按 weight 加权随机
 * - 网关：金额/币种/方向/支付方式过滤后按策略排序
 */
export interface CreateGatewayInput {
  name: string;
  currency: string;
  direction: (typeof DIRECTION)[keyof typeof DIRECTION];
  pay_type: string;
  fee_rate: number;
  fee_fixed: number;
  adapter_uri: string;
  adapter_config: Record<string, unknown>;
  icon_url?: string;
  remark?: string;
  enabled?: boolean;
}

export interface UpdateGatewayInput {
  name: string;
  currency: string;
  direction: (typeof DIRECTION)[keyof typeof DIRECTION];
  pay_type: string;
  fee_rate: number;
  fee_fixed: number;
  adapter_uri: string;
  adapter_config: Record<string, unknown>;
  icon_url?: string;
  remark?: string;
  enabled?: boolean;
}

export const routingService = {
  async createGateway(input: CreateGatewayInput) {
    const [created] = await db
      .insert(gateways)
      .values({ ...input, enabled: input.enabled ?? true })
      .returning();
    return created!;
  },

  async updateGateway(id: number, input: UpdateGatewayInput) {
    const [updated] = await db
      .update(gateways)
      .set({ ...input, updated_at: new Date() })
      .where(and(eq(gateways.id, id), isNull(gateways.deleted_at)))
      .returning();
    return updated;
  },

  async listChannelOptions() {
    return db
      .select({
        id: channels.id,
        name: channels.name,
      })
      .from(channels)
      .where(isNull(channels.deleted_at))
      .orderBy(asc(channels.id));
  },

  async listGatewayOptions() {
    return db
      .select({
        id: gateways.id,
        name: gateways.name,
        direction: gateways.direction,
        currency: gateways.currency,
        adapter_uri: gateways.adapter_uri,
      })
      .from(gateways)
      .where(and(isNull(gateways.deleted_at), eq(gateways.enabled, true)))
      .orderBy(asc(gateways.id));
  },

  async setGatewayEnabled(id: number, enabled: boolean) {
    const [updated] = await db
      .update(gateways)
      .set({ enabled, updated_at: new Date() })
      .where(eq(gateways.id, id))
      .returning();
    return updated;
  },

  /** 软删除：停用并打删除标记 */
  async removeGateway(id: number) {
    const [updated] = await db
      .update(gateways)
      .set({
        enabled: false,
        deleted_at: new Date(),
        updated_at: new Date(),
      })
      .where(and(eq(gateways.id, id), isNull(gateways.deleted_at)))
      .returning();
    return updated;
  },

  /** 批量软删除网关 */
  async removeGateways(ids: number[]) {
    if (ids.length === 0) return;
    await db
      .update(gateways)
      .set({
        enabled: false,
        deleted_at: new Date(),
        updated_at: new Date(),
      })
      .where(and(inArray(gateways.id, ids), isNull(gateways.deleted_at)));
  },

  /** 返回按「通道优先级 → 网关策略」排序的全部候选，用于失败降级重试 */
  async matchRoutes(input: MatchRouteInput): Promise<RouteMatch[]> {
    const [authorized] = await db
      .select({ mp: merchant_products, p: products })
      .from(merchant_products)
      .innerJoin(products, eq(products.id, merchant_products.product_id))
      .innerJoin(merchants, eq(merchants.id, merchant_products.merchant_id))
      .where(
        and(
          eq(merchant_products.merchant_id, input.merchant_id),
          eq(products.code, input.product_code),
          eq(merchant_products.direction, input.direction),
          eq(merchants.enabled, true),
          eq(merchants.currency, input.currency),
          isNull(merchants.deleted_at),
          eq(merchant_products.enabled, true),
          isNull(merchant_products.deleted_at),
          eq(products.enabled, true),
          isNull(products.deleted_at),
        ),
      )
      .limit(1);

    if (!authorized) {
      throw new ProductNotAuthorizedError(input.product_code, input.merchant_id);
    }

    const { mp, p } = authorized;

    const channelRows = await db
      .select({ pc: product_channels, ch: channels })
      .from(product_channels)
      .innerJoin(channels, eq(channels.id, product_channels.channel_id))
      .where(
        and(
          eq(product_channels.product_id, p.id),
          eq(product_channels.enabled, true),
          isNull(product_channels.deleted_at),
          eq(channels.enabled, true),
          isNull(channels.deleted_at),
        ),
      )
      .orderBy(asc(product_channels.priority));

    const candidatesByChannel: Array<{
      row: ChannelRow;
      candidates: GatewayCandidate[];
    }> = [];
    const gatewayIds = new Set<number>();

    for (const row of channelRows) {
      const gatewayRows = await db
        .select({ cg: channel_gateways, g: gateways })
        .from(channel_gateways)
        .innerJoin(gateways, eq(gateways.id, channel_gateways.gateway_id))
        .where(
          and(
            eq(channel_gateways.channel_id, row.ch.id),
            eq(channel_gateways.enabled, true),
            isNull(channel_gateways.deleted_at),
            eq(gateways.enabled, true),
            eq(gateways.currency, input.currency),
            eq(gateways.direction, input.direction),
            input.pay_type ? eq(gateways.pay_type, input.pay_type) : undefined,
            isNull(gateways.deleted_at),
          ),
        );

      const candidates = gatewayRows.filter((candidate) =>
        isAmountAllowed(candidate, input.amount),
      );
      if (candidates.length === 0) continue;
      for (const candidate of candidates) gatewayIds.add(candidate.g.id);
      candidatesByChannel.push({ row, candidates });
    }

    if (candidatesByChannel.length === 0) {
      throw new NoRouteAvailableError(
        input.product_code,
        input.currency,
        input.amount,
      );
    }

    const metrics = await loadGatewayMetrics([...gatewayIds]);
    const orderedChannels = orderChannels(candidatesByChannel);
    const routes: RouteMatch[] = [];
    const seenGateway = new Set<number>();

    for (const item of orderedChannels) {
      const ordered = sortCandidates(
        item.candidates,
        item.row.pc.strategy,
        metrics,
      );
      for (const picked of ordered) {
        // 同一网关可能被多个通道关联，降级时不重复尝试
        if (seenGateway.has(picked.g.id)) continue;
        seenGateway.add(picked.g.id);
        routes.push({
          product: p,
          channel: item.row.ch,
          gateway: picked.g,
          merchantProduct: mp,
          strategy: item.row.pc.strategy,
        });
      }
    }

    return routes;
  },

  /** 通过命中的网关适配器发起代收下单（modules 不得直接依赖 gateways） */
  async requestPayin(
    gateway: typeof gateways.$inferSelect,
    params: PayinParams,
  ): Promise<PayinResult> {
    const adapter = loadAdapter(gateway.adapter_uri, {
      ...gateway.adapter_config,
      gatewayId: gateway.id,
      gatewayPayType: gateway.pay_type,
    });
    const startedAt = Date.now();
    try {
      return await adapter.createPayin({ ...params, gatewayId: gateway.id });
    } finally {
      recordLatency(gateway.id, Date.now() - startedAt);
    }
  },

  /** 通过命中的网关适配器发起代付下单 */
  async requestPayout(
    gateway: typeof gateways.$inferSelect,
    params: PayoutParams,
  ): Promise<PayoutResult> {
    const adapter = loadAdapter(gateway.adapter_uri, gateway.adapter_config);
    const startedAt = Date.now();
    try {
      return await adapter.createPayout(params);
    } finally {
      recordLatency(gateway.id, Date.now() - startedAt);
    }
  },

  /** 退款（部分网关不支持） */
  async refundGateway(
    gateway: typeof gateways.$inferSelect,
    params: RefundParams,
  ): Promise<RefundResult> {
    const adapter = loadAdapter(gateway.adapter_uri, gateway.adapter_config);
    return adapter.refund(params);
  },

  /** 校验并解析上游回调（验签由具体适配器实现） */
  async parseCallback(
    gateway: typeof gateways.$inferSelect,
    raw: string,
    headers: Record<string, string>,
  ): Promise<CallbackEvent> {
    const adapter = loadAdapter(gateway.adapter_uri, gateway.adapter_config);
    try {
      return await adapter.parseCallback(raw, headers);
    } catch (err) {
      if (err instanceof CallbackVerificationError) {
        throw new CallbackVerifyFailedError(err.message);
      }
      throw err;
    }
  },

  /** 主动查单（后台查单操作） */
  async queryGateway(gateway: typeof gateways.$inferSelect, orderNo: string) {
    const adapter = loadAdapter(gateway.adapter_uri, {
      ...gateway.adapter_config,
      gatewayId: gateway.id,
      gatewayPayType: gateway.pay_type,
    });
    return adapter.query(orderNo);
  },
};

function recordLatency(gatewayId: number, ms: number): void {
  const previous = latencyEwma.get(gatewayId);
  latencyEwma.set(gatewayId, previous === undefined ? ms : previous * 0.7 + ms * 0.3);
}

function isAmountAllowed(row: GatewayCandidate, amount: number): boolean {
  const allowed = row.cg.allowed_amount;
  if (allowed && allowed.length > 0) return allowed.includes(amount);
  if (row.cg.min_amount > 0 && amount < row.cg.min_amount) return false;
  if (row.cg.max_amount > 0 && amount > row.cg.max_amount) return false;
  return true;
}

/** 通道：priority 升序，同优先级按 weight 加权随机 */
function orderChannels(
  rows: Array<{ row: ChannelRow; candidates: GatewayCandidate[] }>,
): Array<{ row: ChannelRow; candidates: GatewayCandidate[] }> {
  const groups = new Map<
    number,
    Array<{ row: ChannelRow; candidates: GatewayCandidate[] }>
  >();
  for (const item of rows) {
    const list = groups.get(item.row.pc.priority) ?? [];
    list.push(item);
    groups.set(item.row.pc.priority, list);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a - b)
    .flatMap(([, list]) =>
      weightedOrder(list, (item) => Math.max(item.row.pc.weight, 1)),
    );
}

async function loadGatewayMetrics(
  gatewayIds: number[],
): Promise<Map<number, GatewayMetrics>> {
  const metrics = new Map<number, GatewayMetrics>();
  if (gatewayIds.length === 0) return metrics;

  const statDate = formatStatDate(tzDayStart(-6));
  const todayStart = tzDayStart(0);

  const [stats, todayRows] = await Promise.all([
    db
      .select({
        gateway_id: gateway_daily_stats.gateway_id,
        order_count: sql<number>`coalesce(sum(${gateway_daily_stats.order_count}), 0)`,
        success_count: sql<number>`coalesce(sum(${gateway_daily_stats.success_count}), 0)`,
      })
      .from(gateway_daily_stats)
      .where(
        and(
          inArray(gateway_daily_stats.gateway_id, gatewayIds),
          gte(gateway_daily_stats.stat_date, statDate),
        ),
      )
      .groupBy(gateway_daily_stats.gateway_id),
    db
      .select({
        gateway_id: orders.gateway_id,
        order_count: sql<number>`count(*)`,
      })
      .from(orders)
      .where(
        and(
          inArray(orders.gateway_id, gatewayIds),
          gte(orders.created_at, todayStart),
          isNull(orders.deleted_at),
        ),
      )
      .groupBy(orders.gateway_id),
  ]);

  const statsMap = new Map(
    stats.map((row) => [row.gateway_id, row] as const),
  );
  const todayMap = new Map(
    todayRows.map((row) => [row.gateway_id, Number(row.order_count)] as const),
  );

  for (const id of gatewayIds) {
    const stat = statsMap.get(id);
    const total = Number(stat?.order_count ?? 0);
    const success = Number(stat?.success_count ?? 0);
    metrics.set(id, {
      success_rate: total === 0 ? 0 : Math.round((success * 10000) / total),
      today_orders: todayMap.get(id) ?? 0,
      latency_ms: latencyEwma.get(id) ?? null,
    });
  }
  return metrics;
}

function sortCandidates(
  candidates: GatewayCandidate[],
  strategy: RoutingStrategy,
  metrics: Map<number, GatewayMetrics>,
): GatewayCandidate[] {
  const list = [...candidates];
  const metric = (id: number) =>
    metrics.get(id) ?? {
      success_rate: 0,
      today_orders: 0,
      latency_ms: null,
    };

  if (strategy === "fee") {
    return list.sort(
      (a, b) =>
        a.g.fee_rate - b.g.fee_rate ||
        a.g.fee_fixed - b.g.fee_fixed ||
        a.cg.priority - b.cg.priority ||
        b.cg.weight - a.cg.weight,
    );
  }

  if (strategy === "even") {
    return weightedOrder(list, (item) => Math.max(item.cg.weight, 1));
  }

  if (strategy === "quality") {
    return list.sort(
      (a, b) =>
        metric(b.g.id).success_rate - metric(a.g.id).success_rate ||
        a.cg.priority - b.cg.priority ||
        b.cg.weight - a.cg.weight,
    );
  }

  if (strategy === "speed") {
    return list.sort((a, b) => {
      const left = metric(a.g.id).latency_ms;
      const right = metric(b.g.id).latency_ms;
      if (left !== null && right !== null && left !== right) return left - right;
      if (left !== null && right === null) return -1;
      if (left === null && right !== null) return 1;
      return a.cg.priority - b.cg.priority || b.cg.weight - a.cg.weight;
    });
  }

  if (strategy === "idle") {
    return list.sort(
      (a, b) =>
        metric(a.g.id).today_orders - metric(b.g.id).today_orders ||
        a.cg.priority - b.cg.priority ||
        b.cg.weight - a.cg.weight,
    );
  }

  return list.sort(
    (a, b) => a.cg.priority - b.cg.priority || b.cg.weight - a.cg.weight,
  );
}

/** 按权重做一次不放回的随机排序 */
function weightedOrder<T>(list: T[], weightOf: (item: T) => number): T[] {
  const remaining = [...list];
  const ordered: T[] = [];
  while (remaining.length > 0) {
    const total = remaining.reduce((sum, item) => sum + weightOf(item), 0);
    let cursor = Math.random() * total;
    let index = remaining.length - 1;
    for (let i = 0; i < remaining.length; i += 1) {
      cursor -= weightOf(remaining[i]!);
      if (cursor <= 0) {
        index = i;
        break;
      }
    }
    ordered.push(remaining[index]!);
    remaining.splice(index, 1);
  }
  return ordered;
}
