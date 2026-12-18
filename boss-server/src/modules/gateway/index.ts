import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "#database";
import { channels, gateways, orders } from "#database/schema";
import { DIRECTION } from "#database/schema";
import { adapterDefinition, getAdapter } from "../../adapters/registry";
interface GatewayInput {
  name: string;
  currency: string;
  direction: (typeof DIRECTION)[keyof typeof DIRECTION];
  pay_type: string;
  fee_rate: number;
  fee_fixed: number;
  allowed_ips?: string[];
  adapter_uri: string;
  adapter_config: Record<string, unknown>;
  icon_url?: string;
  remark?: string;
  enabled?: boolean;
}

function gatewayValues(input: GatewayInput) {
  const adapter = getAdapter(input.adapter_uri, input.pay_type, input.adapter_config);
  if (!adapterDefinition(adapter.uri)?.supports(input))
    throw new Error("适配器不支持该交易方向、币种或支付方式");
  return { ...input, adapter_config: adapter.config };
}

export const gatewayService = {
  async createGateway(input: GatewayInput) {
    const [created] = await db
      .insert(gateways)
      .values({ ...gatewayValues(input), enabled: input.enabled ?? true })
      .returning()
      .catch(() => { throw new Error("网关创建失败，请检查网关名称和配置"); });
    return created!;
  },

  async updateGateway(id: number, input: GatewayInput) {
    const where = and(eq(gateways.id, id), isNull(gateways.deleted_at));
    return db.transaction(async tx => {
      const [existing] = await tx.select().from(gateways).where(where).for("update");
      if (!existing) return;
      const fields = adapterDefinition(input.adapter_uri)?.credentialFields ?? [];
      const config = { ...input.adapter_config };
      const sameAdapter = existing.adapter_uri === input.adapter_uri;
      if (sameAdapter && fields.every(field => config[field] === "" || config[field] === undefined)) {
        for (const field of fields) config[field] = existing.adapter_config[field];
      }
      const values = gatewayValues({ ...input, adapter_config: config });
      if (!sameAdapter || fields.some(field => values.adapter_config[field] !== existing.adapter_config[field])) {
        const [active] = await tx.select({ id: orders.id }).from(orders).where(and(
          eq(orders.gateway_id, id), isNull(orders.deleted_at),
          inArray(orders.pay_status, ["pending", "processing", "expired", "paid"]),
        )).limit(1);
        if (active) throw new Error("仍有订单需要原网关处理回调，请新建网关切换适配器或凭证");
      }
      const [updated] = await tx.update(gateways)
        .set({ ...values, updated_at: new Date() })
        .where(where)
        .returning()
        .catch(() => { throw new Error("网关更新失败，请检查网关名称和配置"); });
      return updated;
    });
  },

  async balance(id: number) {
    const [row] = await db.select().from(gateways).where(and(eq(gateways.id, id), isNull(gateways.deleted_at)));
    if (!row) throw new Error("网关不存在");
    const adapter = adapterDefinition(row.adapter_uri);
    if (!adapter?.balance) throw new Error("该网关不支持余额查询");
    return adapter.balance(row.adapter_config);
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
};
