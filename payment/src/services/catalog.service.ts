import { containsText } from "#library/list-search";
import { and, asc, desc, eq, exists, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  channel_gateways,
  channels,
  gateways,
  payment_interfaces,
  product_channels,
  products,
} from "#database/schema";
import type { Direction, RoutingStrategy } from "#database/schema";

export class CatalogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogError";
  }
}

export interface ProductChannelBinding {
  id: number;
  channel_id: number;
  name: string;
  strategy: string;
  priority: number;
  weight: number;
  enabled: boolean;
}

export interface ProductRow {
  id: number;
  code: string;
  name: string;
  remark: string | null;
  enabled: boolean;
  created_at: Date;
  channel_count: number;
  channels: ProductChannelBinding[];
}

export interface ChannelGatewayBinding {
  id: number;
  gateway_id: number;
  name: string;
  direction: string;
  currency: string;
  gateway_enabled: boolean;
  min_amount: number;
  max_amount: number;
  allowed_amount: number[] | null;
  priority: number;
  weight: number;
  enabled: boolean;
}

export interface ChannelRow {
  id: number;
  name: string;
  remark: string | null;
  enabled: boolean;
  created_at: Date;
  gateway_count: number;
  gateways: ChannelGatewayBinding[];
}

export interface InterfaceRow {
  id: number;
  uri: string;
  name: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  created_at: Date;
  gateway_count: number;
}

export interface CatalogListFilter {
  direction?: Direction;
  q?: string;
  enabled?: boolean;
  id?: number;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  trash?: string;
}

function dayStart(value: string): Date | undefined {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
function dayEnd(value: string): Date | undefined {
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function activeGatewayRoutes() {
  return db.select({ id: gateways.id })
    .from(channel_gateways)
    .innerJoin(gateways, eq(gateways.id, channel_gateways.gateway_id));
}

function activeGatewayConditions(direction?: Direction, currency?: string) {
  return and(
    eq(channel_gateways.enabled, true),
    isNull(channel_gateways.deleted_at),
    eq(gateways.enabled, true),
    isNull(gateways.deleted_at),
    direction ? eq(gateways.direction, direction) : undefined,
    currency ? eq(gateways.currency, currency) : undefined,
  );
}

function productGatewayRoutes(direction: Direction, currency?: string) {
  return activeGatewayRoutes()
    .innerJoin(channels, eq(channels.id, channel_gateways.channel_id))
    .innerJoin(product_channels, eq(product_channels.channel_id, channels.id))
    .where(and(
      eq(product_channels.product_id, products.id),
      eq(product_channels.enabled, true), isNull(product_channels.deleted_at),
      eq(channels.enabled, true), isNull(channels.deleted_at),
      activeGatewayConditions(direction, currency),
    ));
}

export const catalogService = {
  async listRoutableProducts(currency: string, direction: Direction, productId?: number) {
    const routes = productGatewayRoutes(direction, currency);
    return db.select({ id: products.id, code: products.code, name: products.name })
      .from(products)
      .where(and(eq(products.enabled, true), isNull(products.deleted_at), exists(routes),
        productId === undefined ? undefined : eq(products.id, productId)))
      .orderBy(asc(products.code));
  },
  async listProducts(
    filter: CatalogListFilter = {},
  ): Promise<ProductRow[]> {
    const conditions = [
      filter.trash === "1" ? isNotNull(products.deleted_at) : isNull(products.deleted_at),
    ];
    if (filter.direction) conditions.push(exists(productGatewayRoutes(filter.direction)));
    if (filter.q) conditions.push(containsText(filter.q, products.name, products.code));
    if (filter.enabled !== undefined) {
      conditions.push(eq(products.enabled, filter.enabled));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(products.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(products.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(products.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(products.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(products.updated_at, to));
    }
    const rows = await db
      .select({
        id: products.id,
        code: products.code,
        name: products.name,
        remark: products.remark,
        enabled: products.enabled,
        created_at: products.created_at,
        channel_count: sql<number>`(
          select count(*) from ${product_channels} pc
          where pc.main_channel_id = ${products.id} and pc.deleted_at is null
        )`,
      })
      .from(products)
      .where(and(...conditions))
      .orderBy(desc(products.id));

    const productIds = rows.map((row) => row.id);
    const bindings =
      productIds.length === 0
        ? []
        : await db
            .select({
              id: product_channels.id,
              product_id: product_channels.product_id,
              channel_id: product_channels.channel_id,
              name: channels.name,
              strategy: product_channels.strategy,
              priority: product_channels.priority,
              weight: product_channels.weight,
              enabled: product_channels.enabled,
            })
            .from(product_channels)
            .innerJoin(channels, eq(channels.id, product_channels.channel_id))
            .where(
              and(
                inArray(product_channels.product_id, productIds),
                isNull(product_channels.deleted_at),
              ),
            )
            .orderBy(asc(product_channels.priority), asc(product_channels.id));

    const byProduct = new Map<number, ProductChannelBinding[]>();
    for (const binding of bindings) {
      const list = byProduct.get(binding.product_id) ?? [];
      list.push(binding);
      byProduct.set(binding.product_id, list);
    }

    return rows.map((row) => ({
      ...row,
      channel_count: Number(row.channel_count),
      channels: byProduct.get(row.id) ?? [],
    }));
  },

  async createProduct(input: { code: string; name: string; remark: string }) {
    const code = input.code.trim();
    const [existing] = await db
      .select({ id: products.id })
      .from(products)
      .where(eq(products.code, code))
      .limit(1);
    if (existing) throw new CatalogError("产品编码已存在");
    const [created] = await db
      .insert(products)
      .values({ code, name: input.name, remark: input.remark, enabled: true })
      .returning();
    return created!;
  },

  async updateProduct(
    id: number,
    input: { name: string; remark: string; enabled: boolean },
  ) {
    const [updated] = await db
      .update(products)
      .set({ ...input, updated_at: new Date() })
      .where(and(eq(products.id, id), isNull(products.deleted_at)))
      .returning();
    if (!updated) throw new CatalogError("产品不存在");
    return updated;
  },

  async removeProduct(id: number) {
    const [updated] = await db
      .update(products)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(eq(products.id, id), isNull(products.deleted_at)))
      .returning();
    if (!updated) throw new CatalogError("产品不存在");
    return updated;
  },

  async removeProducts(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await db
      .update(products)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(inArray(products.id, ids), isNull(products.deleted_at)))
      .returning({ id: products.id });
    return rows.length;
  },

  async bindChannel(input: {
    product_id: number;
    channel_id: number;
    direction: Direction;
    strategy: RoutingStrategy;
    priority: number;
    weight: number;
    enabled: boolean;
  }) {
    const [product] = await db.select({ id: products.id }).from(products)
      .where(and(eq(products.id, input.product_id), isNull(products.deleted_at)));
    if (!product) throw new CatalogError("主通道不存在");
    const [channel] = await db.select({ id: channels.id }).from(channels)
      .where(and(
        eq(channels.id, input.channel_id), eq(channels.enabled, true), isNull(channels.deleted_at),
        exists(activeGatewayRoutes().where(and(
          eq(channel_gateways.channel_id, channels.id), activeGatewayConditions(input.direction),
        ))),
      ));
    if (!channel) throw new CatalogError("子通道没有该方向的可用网关");
    const [created] = await db
      .insert(product_channels)
      .values({
        product_id: input.product_id,
        channel_id: input.channel_id,
        strategy: input.strategy,
        priority: input.priority,
        weight: input.weight,
        enabled: input.enabled,
      })
      .onConflictDoUpdate({
        target: [product_channels.product_id, product_channels.channel_id],
        set: {
          strategy: input.strategy,
          priority: input.priority,
          weight: input.weight,
          enabled: input.enabled,
          deleted_at: null,
          updated_at: new Date(),
        },
      })
      .returning();
    return created!;
  },

  /** 解绑产品-通道（软删除 product_channels） */
  async unbindChannel(id: number) {
    const [updated] = await db
      .update(product_channels)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(
        and(eq(product_channels.id, id), isNull(product_channels.deleted_at)),
      )
      .returning();
    return updated;
  },

  async listChannels(
    filter: CatalogListFilter = {},
  ): Promise<ChannelRow[]> {
    const conditions = [
      filter.trash === "1" ? isNotNull(channels.deleted_at) : isNull(channels.deleted_at),
    ];
    if (filter.direction) conditions.push(exists(activeGatewayRoutes().where(and(
      eq(channel_gateways.channel_id, channels.id), activeGatewayConditions(filter.direction),
    ))));
    if (filter.q) conditions.push(containsText(filter.q, channels.name));
    if (filter.enabled !== undefined) {
      conditions.push(eq(channels.enabled, filter.enabled));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(channels.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(channels.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(channels.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(channels.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(channels.updated_at, to));
    }
    const rows = await db
      .select({
        id: channels.id,
        name: channels.name,
        remark: channels.remark,
        enabled: channels.enabled,
        created_at: channels.created_at,
        gateway_count: sql<number>`(
          select count(*) from ${channel_gateways} cg
          where cg.sub_channel_id = ${channels.id} and cg.deleted_at is null
        )`,
      })
      .from(channels)
      .where(and(...conditions))
      .orderBy(desc(channels.id));

    const channelIds = rows.map((row) => row.id);
    const bindings =
      channelIds.length === 0
        ? []
        : await db
            .select({
              id: channel_gateways.id,
              channel_id: channel_gateways.channel_id,
              gateway_id: channel_gateways.gateway_id,
              name: gateways.name,
              direction: gateways.direction,
              currency: gateways.currency,
              gateway_enabled: gateways.enabled,
              min_amount: channel_gateways.min_amount,
              max_amount: channel_gateways.max_amount,
              allowed_amount: channel_gateways.allowed_amount,
              priority: channel_gateways.priority,
              weight: channel_gateways.weight,
              enabled: channel_gateways.enabled,
            })
            .from(channel_gateways)
            .innerJoin(gateways, eq(gateways.id, channel_gateways.gateway_id))
            .where(
              and(
                inArray(channel_gateways.channel_id, channelIds),
                isNull(channel_gateways.deleted_at),
                isNull(gateways.deleted_at),
              ),
            )
            .orderBy(asc(channel_gateways.priority), asc(channel_gateways.id));

    const byChannel = new Map<number, ChannelGatewayBinding[]>();
    for (const binding of bindings) {
      const list = byChannel.get(binding.channel_id) ?? [];
      list.push(binding);
      byChannel.set(binding.channel_id, list);
    }

    return rows.map((row) => ({
      ...row,
      gateway_count: Number(row.gateway_count),
      gateways: byChannel.get(row.id) ?? [],
    }));
  },

  async createChannel(input: { name: string; remark: string }) {
    const [created] = await db
      .insert(channels)
      .values({ name: input.name, remark: input.remark, enabled: true })
      .returning();
    return created!;
  },

  async updateChannel(
    id: number,
    input: { name: string; remark: string; enabled: boolean },
  ) {
    const [updated] = await db
      .update(channels)
      .set({ ...input, updated_at: new Date() })
      .where(and(eq(channels.id, id), isNull(channels.deleted_at)))
      .returning();
    if (!updated) throw new CatalogError("通道不存在");
    return updated;
  },

  async removeChannel(id: number) {
    const [updated] = await db
      .update(channels)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(eq(channels.id, id), isNull(channels.deleted_at)))
      .returning();
    if (!updated) throw new CatalogError("通道不存在");
    return updated;
  },

  async removeChannels(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await db
      .update(channels)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(inArray(channels.id, ids), isNull(channels.deleted_at)))
      .returning({ id: channels.id });
    return rows.length;
  },

  async bindGateway(input: {
    channel_id: number;
    gateway_id: number;
    direction: Direction;
    min_amount: number;
    max_amount: number;
    allowed_amount: number[] | null;
    priority: number;
    weight: number;
    enabled: boolean;
  }) {
    const [channel] = await db.select({ id: channels.id }).from(channels)
      .where(and(eq(channels.id, input.channel_id), isNull(channels.deleted_at)));
    if (!channel) throw new CatalogError("子通道不存在");
    const [gateway] = await db.select({ id: gateways.id }).from(gateways).where(and(
      eq(gateways.id, input.gateway_id), eq(gateways.direction, input.direction),
      eq(gateways.enabled, true), isNull(gateways.deleted_at),
    ));
    if (!gateway) throw new CatalogError("网关方向不匹配或已停用");
    const [created] = await db
      .insert(channel_gateways)
      .values({
        channel_id: input.channel_id,
        gateway_id: input.gateway_id,
        min_amount: input.min_amount,
        max_amount: input.max_amount,
        allowed_amount: input.allowed_amount,
        priority: input.priority,
        weight: input.weight,
        enabled: input.enabled,
      })
      .onConflictDoUpdate({
        target: [channel_gateways.channel_id, channel_gateways.gateway_id],
        set: {
          min_amount: input.min_amount,
          max_amount: input.max_amount,
          allowed_amount: input.allowed_amount,
          priority: input.priority,
          weight: input.weight,
          enabled: input.enabled,
          deleted_at: null,
          updated_at: new Date(),
        },
      })
      .returning();
    return created!;
  },

  /** 解绑通道-网关（软删除 channel_gateways） */
  async unbindGateway(id: number) {
    const [updated] = await db
      .update(channel_gateways)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(
        and(eq(channel_gateways.id, id), isNull(channel_gateways.deleted_at)),
      )
      .returning();
    return updated;
  },

  async listInterfaces(
    filter: CatalogListFilter = {},
  ): Promise<InterfaceRow[]> {
    const conditions = [
      filter.trash === "1"
        ? isNotNull(payment_interfaces.deleted_at)
        : isNull(payment_interfaces.deleted_at),
    ];
    if (filter.q) conditions.push(containsText(filter.q, payment_interfaces.name, payment_interfaces.uri));
    if (filter.enabled !== undefined) {
      conditions.push(eq(payment_interfaces.enabled, filter.enabled));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(payment_interfaces.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(payment_interfaces.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(payment_interfaces.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(payment_interfaces.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(payment_interfaces.updated_at, to));
    }
    const rows = await db
      .select({
        id: payment_interfaces.id,
        uri: payment_interfaces.uri,
        name: payment_interfaces.name,
        description: payment_interfaces.description,
        builtin: payment_interfaces.builtin,
        enabled: payment_interfaces.enabled,
        created_at: payment_interfaces.created_at,
        gateway_count: sql<number>`(
          select count(*) from gateways g
          where g.adapter_uri = ${payment_interfaces.uri} and g.deleted_at is null
        )`,
      })
      .from(payment_interfaces)
      .where(and(...conditions))
      .orderBy(desc(payment_interfaces.id));
    return rows.map((row) => ({ ...row, gateway_count: Number(row.gateway_count) }));
  },

  async interfaceOptions() {
    return db
      .select({
        uri: payment_interfaces.uri,
        name: payment_interfaces.name,
      })
      .from(payment_interfaces)
      .where(
        and(
          isNull(payment_interfaces.deleted_at),
          eq(payment_interfaces.enabled, true),
        ),
      )
      .orderBy(asc(payment_interfaces.id));
  },

  async createInterface(input: {
    uri: string;
    name: string;
    description: string;
  }) {
    const uri = input.uri.trim();
    if (!/^[a-z][a-z0-9-]{1,63}$/.test(uri)) {
      throw new CatalogError("适配器 URI 需以小写字母开头，仅含小写字母/数字/-");
    }
    const [existing] = await db
      .select({ id: payment_interfaces.id })
      .from(payment_interfaces)
      .where(eq(payment_interfaces.uri, uri))
      .limit(1);
    if (existing) throw new CatalogError("适配器 URI 已存在");
    const [created] = await db
      .insert(payment_interfaces)
      .values({
        uri,
        name: input.name,
        description: input.description,
        builtin: false,
        enabled: true,
      })
      .returning();
    return created!;
  },

  async updateInterface(
    id: number,
    input: { name: string; description: string; enabled: boolean },
  ) {
    const [updated] = await db
      .update(payment_interfaces)
      .set({ ...input, updated_at: new Date() })
      .where(
        and(eq(payment_interfaces.id, id), isNull(payment_interfaces.deleted_at)),
      )
      .returning();
    if (!updated) throw new CatalogError("支付接口不存在");
    return updated;
  },

  async removeInterface(id: number) {
    const [row] = await db
      .select()
      .from(payment_interfaces)
      .where(
        and(eq(payment_interfaces.id, id), isNull(payment_interfaces.deleted_at)),
      )
      .limit(1);
    if (!row) throw new CatalogError("支付接口不存在");
    if (row.builtin) throw new CatalogError("内置适配器不可删除，可停用");
    await db
      .update(payment_interfaces)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(eq(payment_interfaces.id, id));
  },

  async removeInterfaces(
    ids: number[],
  ): Promise<{ deleted: number; skipped: number }> {
    if (ids.length === 0) return { deleted: 0, skipped: 0 };
    const rows = await db
      .update(payment_interfaces)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(
        and(
          inArray(payment_interfaces.id, ids),
          isNull(payment_interfaces.deleted_at),
          eq(payment_interfaces.builtin, false),
        ),
      )
      .returning({ id: payment_interfaces.id });
    return { deleted: rows.length, skipped: ids.length - rows.length };
  },
};
