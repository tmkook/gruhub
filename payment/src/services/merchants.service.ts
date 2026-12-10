import { containsText } from "#library/list-search";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  merchant_apps,
  merchant_products,
  merchants,
  products,
  user,
} from "#database/schema";
import type { LegalEntityType } from "#database/schema";
import { generateAppId, generateAppKey } from "#library/random-ids";
import { auth } from "../auth";
import { catalogService } from "./catalog.service";

export interface CreateMerchantInput {
  username: string;
  password: string;
  full_name: string;
  short_name: string;
  legal_name: string;
  legal_phone: string;
  legal_email: string;
  legal_idcard: string;
  legal_address: string;
  legal_entity_type: LegalEntityType;
  currency: string;
  legal_license?: string;
  legal_idcard_photo?: string;
  legal_license_photo?: string;
}

export class MerchantUsernameTakenError extends Error {
  constructor(username: string) {
    super(`Merchant username ${username} already exists`);
    this.name = "MerchantUsernameTakenError";
  }
}

export class MerchantEmailTakenError extends Error {
  constructor(email: string) {
    super(`Merchant email ${email} already exists`);
    this.name = "MerchantEmailTakenError";
  }
}

export class MerchantNotFoundError extends Error {
  constructor(id: number) {
    super(`Merchant ${id} not found`);
    this.name = "MerchantNotFoundError";
  }
}

export interface AppRow {
  id: number;
  merchant_id: number;
  merchant_name: string | null;
  app_id: string;
  app_name: string;
  notify_url: string | null;
  allowed_ips: string[] | null;
  remark: string | null;
  enabled: boolean;
  created_at: Date;
}

export const merchantsService = {
  /**
   * 新建商户：创建登录账号（邮箱 = 法人邮箱）+ 默认应用。
   * 商户后台登录使用 Better Auth 账号，与 merchants 记录通过 merchant_id 绑定。
   */
  async create(input: CreateMerchantInput) {
    const email = input.legal_email.trim().toLowerCase();
    const [sameName] = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(eq(merchants.username, input.username))
      .limit(1);
    if (sameName) throw new MerchantUsernameTakenError(input.username);

    const [sameEmail] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email))
      .limit(1);
    if (sameEmail) throw new MerchantEmailTakenError(email);

    const createdUser = await auth.api.signUpEmail({
      body: { email, password: input.password, name: input.full_name },
    });
    const authContext = await auth.$context;
    const passwordHash = await authContext.password.hash(input.password);

    try {
      return await db.transaction(async (tx) => {
        const [created] = await tx
          .insert(merchants)
          .values({
            ...input,
            password: passwordHash,
            legal_email: email,
            contract_agreed: true,
            enabled: true,
          })
          .returning();
        const merchant = created!;

        await tx.insert(merchant_apps).values({
          merchant_id: merchant.id,
          app_id: generateAppId(),
          app_key: generateAppKey(),
          app_name: "default",
          enabled: true,
        });

        await tx
          .update(user)
          .set({
            role: "merchant",
            merchant_id: merchant.id,
            enabled: true,
          })
          .where(eq(user.id, createdUser.user.id));

        return merchant;
      });
    } catch (err) {
      try {
        const context = await auth.$context;
        await context.internalAdapter.deleteUser(createdUser.user.id);
      } catch {
        // 清理失败不掩盖原始错误
      }
      const code =
        (err as { code?: string })?.code ??
        (err as { cause?: { code?: string } })?.cause?.code;
      if (code === "23505") throw new MerchantUsernameTakenError(input.username);
      throw err;
    }
  },

  async update(
    id: number,
    input: {
      full_name: string;
      short_name: string;
      legal_name: string;
      legal_phone: string;
      legal_email: string;
      legal_idcard: string;
      legal_address: string;
      legal_entity_type: LegalEntityType;
      legal_license?: string;
      legal_idcard_photo?: string;
      legal_license_photo?: string;
    },
  ) {
    const [updated] = await db
      .update(merchants)
      .set({ ...input, updated_at: new Date() })
      .where(and(eq(merchants.id, id), isNull(merchants.deleted_at)))
      .returning();
    if (!updated) throw new MerchantNotFoundError(id);
    return updated;
  },

  async setEnabled(id: number, enabled: boolean) {
    const [updated] = await db
      .update(merchants)
      .set({ enabled, updated_at: new Date() })
      .where(eq(merchants.id, id))
      .returning();
    return updated;
  },

  /** 软删除：停用并打删除标记 */
  async remove(id: number) {
    const [updated] = await db
      .update(merchants)
      .set({
        enabled: false,
        deleted_at: new Date(),
        updated_at: new Date(),
      })
      .where(and(eq(merchants.id, id), isNull(merchants.deleted_at)))
      .returning();
    return updated;
  },

  /** 批量软删除 */
  async removeMany(ids: number[]) {
    if (ids.length === 0) return;
    await db
      .update(merchants)
      .set({
        enabled: false,
        deleted_at: new Date(),
        updated_at: new Date(),
      })
      .where(and(inArray(merchants.id, ids), isNull(merchants.deleted_at)));
  },

  async findById(id: number) {
    const [row] = await db
      .select()
      .from(merchants)
      .where(and(eq(merchants.id, id), isNull(merchants.deleted_at)))
      .limit(1);
    return row;
  },

  async options() {
    return db
      .select({ id: merchants.id, name: merchants.full_name })
      .from(merchants)
      .where(isNull(merchants.deleted_at))
      .orderBy(desc(merchants.id));
  },

  async listApps(merchantId: number, filter: { q?: string; enabled?: boolean; } = {}) {
    return db
      .select()
      .from(merchant_apps)
      .where(
        and(
          eq(merchant_apps.merchant_id, merchantId),
          filter.q ? containsText(filter.q, merchant_apps.app_name, merchant_apps.app_id) : undefined,
          filter.enabled === undefined ? undefined : eq(merchant_apps.enabled, filter.enabled),
          isNull(merchant_apps.deleted_at),
        ),
      )
      .orderBy(desc(merchant_apps.id));
  },

  /** 管理后台：全部商户应用 */
  async listAllApps(filter: {
    q?: string;
    merchant_id?: number;
    app_id?: string;
    enabled?: boolean;
    id?: number;
    created_from?: string;
    created_to?: string;
    updated_from?: string;
    updated_to?: string;
    trash?: string;
  }): Promise<AppRow[]> {
    const conditions = [
      filter.trash === "1"
        ? isNotNull(merchant_apps.deleted_at)
        : isNull(merchant_apps.deleted_at),
    ];
    if (filter.q) conditions.push(containsText(filter.q, merchant_apps.app_name, merchant_apps.app_id));
    if (filter.merchant_id !== undefined) {
      conditions.push(eq(merchant_apps.merchant_id, filter.merchant_id));
    }
    if (filter.app_id) {
      conditions.push(sql`${merchant_apps.app_id} = ${filter.app_id}`);
    }
    if (filter.enabled !== undefined) {
      conditions.push(eq(merchant_apps.enabled, filter.enabled));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(merchant_apps.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(merchant_apps.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(merchant_apps.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(merchant_apps.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(merchant_apps.updated_at, to));
    }
    return db
      .select({
        id: merchant_apps.id,
        merchant_id: merchant_apps.merchant_id,
        merchant_name: merchants.full_name,
        app_id: merchant_apps.app_id,
        app_name: merchant_apps.app_name,
        notify_url: merchant_apps.notify_url,
        allowed_ips: merchant_apps.allowed_ips,
        remark: merchant_apps.remark,
        enabled: merchant_apps.enabled,
        created_at: merchant_apps.created_at,
      })
      .from(merchant_apps)
      .leftJoin(merchants, eq(merchants.id, merchant_apps.merchant_id))
      .where(and(...conditions))
      .orderBy(desc(merchant_apps.id));
  },

  /** 创建应用：返回明文 app_key（仅此一次） */
  async createApp(input: {
    merchant_id: number;
    app_name: string;
    notify_url: string;
    allowed_ips: string[];
    remark?: string;
  }) {
    const [merchant] = await db
      .select({ id: merchants.id })
      .from(merchants)
      .where(and(eq(merchants.id, input.merchant_id), isNull(merchants.deleted_at)))
      .limit(1);
    if (!merchant) throw new MerchantNotFoundError(input.merchant_id);

    const [created] = await db
      .insert(merchant_apps)
      .values({
        merchant_id: input.merchant_id,
        app_id: generateAppId(),
        app_key: generateAppKey(),
        app_name: input.app_name,
        notify_url: input.notify_url || null,
        allowed_ips: input.allowed_ips,
        remark: input.remark ?? null,
        enabled: true,
      })
      .returning()
      .catch((err) => {
        if (isUniqueViolation(err)) {
          throw new Error("应用名称已存在");
        }
        throw err;
      });
    return created!;
  },

  async findApp(id: number, merchantId: number) {
    const [row] = await db
      .select()
      .from(merchant_apps)
      .where(
        and(
          eq(merchant_apps.id, id),
          eq(merchant_apps.merchant_id, merchantId),
          isNull(merchant_apps.deleted_at),
        ),
      )
      .limit(1);
    return row;
  },

  async updateApp(
    id: number,
    input: {
      app_name: string;
      notify_url: string;
      allowed_ips: string[];
      remark?: string;
    },
  ) {    const [updated] = await db
      .update(merchant_apps)
      .set({
        app_name: input.app_name,
        notify_url: input.notify_url || null,
        allowed_ips: input.allowed_ips,
        remark: input.remark ?? null,
        updated_at: new Date(),
      })
      .where(
        and(eq(merchant_apps.id, id), isNull(merchant_apps.deleted_at)),
      )
      .returning();
    if (!updated) throw new Error("应用不存在");
    return updated;
  },

  /** 重置密钥：返回新明文 app_key（仅此一次） */
  async resetAppKey(id: number) {
    const [updated] = await db
      .update(merchant_apps)
      .set({ app_key: generateAppKey(), updated_at: new Date() })
      .where(
        and(eq(merchant_apps.id, id), isNull(merchant_apps.deleted_at)),
      )
      .returning();
    if (!updated) throw new Error("应用不存在");
    return updated;
  },

  async setAppEnabled(id: number, enabled: boolean) {
    const [updated] = await db
      .update(merchant_apps)
      .set({ enabled, updated_at: new Date() })
      .where(
        and(eq(merchant_apps.id, id), isNull(merchant_apps.deleted_at)),
      )
      .returning();
    if (!updated) throw new Error("应用不存在");
    return updated;
  },

  async removeApp(id: number) {
    const [updated] = await db
      .update(merchant_apps)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(
        and(eq(merchant_apps.id, id), isNull(merchant_apps.deleted_at)),
      )
      .returning();
    if (!updated) throw new Error("应用不存在");
    return updated;
  },

  async removeApps(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await db
      .update(merchant_apps)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(
        and(inArray(merchant_apps.id, ids), isNull(merchant_apps.deleted_at)),
      )
      .returning({ id: merchant_apps.id });
    return rows.length;
  },

  /** 商户产品授权与费率（绑定/更新） */
  async bindProduct(input: {
    merchant_id: number;
    product_id: number;
    direction: "payin" | "payout";
    fee_rate: number;
    fee_fixed: number;
    enabled: boolean;
  }) {
    const merchant = await this.findById(input.merchant_id);
    if (!merchant || merchant.deleted_at) throw new MerchantNotFoundError(input.merchant_id);
    const [product] = await catalogService.listRoutableProducts(merchant.currency, input.direction, input.product_id);
    if (!product) throw new Error("主通道没有该方向和商户结算币种的可用网关");
    const [created] = await db
      .insert(merchant_products)
      .values({
        merchant_id: input.merchant_id,
        product_id: input.product_id,
        direction: input.direction,
        fee_rate: input.fee_rate,
        fee_fixed: input.fee_fixed,
        enabled: input.enabled,
      })
      .onConflictDoUpdate({
        target: [
          merchant_products.merchant_id,
          merchant_products.product_id,
          merchant_products.direction,
        ],
        set: {
          fee_rate: input.fee_rate,
          fee_fixed: input.fee_fixed,
          enabled: input.enabled,
          deleted_at: null,
          updated_at: new Date(),
        },
      })
      .returning();
    return created!;
  },

  async updateProductRates(merchantId: number, id: number, rates: { fee_rate: number; fee_fixed: number }) {
    const [binding] = await db.update(merchant_products)
      .set({ ...rates, updated_at: new Date() })
      .where(and(eq(merchant_products.merchant_id, merchantId), eq(merchant_products.id, id), isNull(merchant_products.deleted_at)))
      .returning({ id: merchant_products.id });
    return Boolean(binding);
  },

  async unbindProduct(merchantId: number, id: number) {
    const [binding] = await db.update(merchant_products)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(eq(merchant_products.merchant_id, merchantId), eq(merchant_products.id, id), isNull(merchant_products.deleted_at)))
      .returning({ id: merchant_products.id });
    return Boolean(binding);
  },

  async listProducts(merchantId: number, filter: { q?: string; enabled?: boolean; direction?: string; } = {}) {
    return db
      .select({
        id: merchant_products.id,
        product_id: merchant_products.product_id,
        code: products.code,
        name: products.name,
        direction: merchant_products.direction,
        fee_rate: merchant_products.fee_rate,
        fee_fixed: merchant_products.fee_fixed,
        enabled: merchant_products.enabled,
      })
      .from(merchant_products)
      .leftJoin(products, eq(products.id, merchant_products.product_id))
      .where(
        and(
          eq(merchant_products.merchant_id, merchantId),
          filter.q ? containsText(filter.q, products.name, products.code) : undefined,
          filter.enabled === undefined ? undefined : eq(merchant_products.enabled, filter.enabled),
          filter.direction ? eq(merchant_products.direction, filter.direction) : undefined,
          isNull(merchant_products.deleted_at),
        ),
      )
      .orderBy(merchant_products.direction, desc(merchant_products.id));
  },
};

function isUniqueViolation(err: unknown): boolean {
  const direct = (err as { code?: string })?.code;
  const cause = (err as { cause?: { code?: string } })?.cause?.code;
  return direct === "23505" || cause === "23505";
}

function dayStart(value: string): Date | undefined {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
function dayEnd(value: string): Date | undefined {
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
