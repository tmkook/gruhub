import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "#database";
import { channels, gateways } from "#database/schema";
import { DIRECTION } from "#database/schema";
import { getAdapter } from "../../adapters/registry";
interface GatewayInput {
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

function validate(input: GatewayInput) {
  if (input.adapter_uri === "client-server" && (input.direction !== "payin" || input.currency !== "CNY"))
    throw new Error("核销服务仅支持 CNY 代收");
  try {
    getAdapter(input.adapter_uri, { ...input.adapter_config, gatewayPayType: input.pay_type });
  } catch {
    throw new Error("适配器、产品配置或支付方式无效");
  }
}

export const gatewayService = {
  async createGateway(input: GatewayInput) {
    validate(input);
    const [created] = await db
      .insert(gateways)
      .values({ ...input, enabled: input.enabled ?? true })
      .returning();
    return created!;
  },

  async updateGateway(id: number, input: GatewayInput) {
    validate(input);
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
};
