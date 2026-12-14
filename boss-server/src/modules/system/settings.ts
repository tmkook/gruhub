import { containsText } from "#library/list-search";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "#database";
import { settings } from "#database/schema";

export class SettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsError";
  }
}

export type SettingRow = typeof settings.$inferSelect;

export const DEFAULT_SUPPORTED_CURRENCIES = [
  "CNY",
  "USD",
  "HKD",
  "EUR",
  "GBP",
  "JPY",
  "SGD",
] as const;

export function parseCurrencyList(raw?: string | null): string[] {
  if (!raw) return [...DEFAULT_SUPPORTED_CURRENCIES];
  const list = Array.from(
    new Set(
      raw
        .split(/[,，\s]+/)
        .map((item) => item.trim().toUpperCase())
        .filter((item) => /^[A-Z]{3}$/.test(item)),
    ),
  );
  return list.length > 0 ? list : [...DEFAULT_SUPPORTED_CURRENCIES];
}

export const settingsService = {
  /** 读取支持的币种列表（配置项 supported_currencies） */
  async getSupportedCurrencies(): Promise<string[]> {
    const [row] = await db
      .select({ value: settings.value })
      .from(settings)
      .where(
        and(
          eq(settings.key, "supported_currencies"),
          eq(settings.enabled, true),
          isNull(settings.deleted_at),
        ),
      )
      .limit(1);
    return parseCurrencyList(row?.value);
  },

  /** 读取整数配置；缺失/非法时返回兜底值 */
  async getNumber(key: string, fallback: number): Promise<number> {
    const [row] = await db
      .select({ value: settings.value })
      .from(settings)
      .where(
        and(
          eq(settings.key, key),
          eq(settings.enabled, true),
          isNull(settings.deleted_at),
        ),
      )
      .limit(1);
    const parsed = Number(row?.value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
  },

  async list(filter: { q?: string; enabled?: boolean } = {}): Promise<SettingRow[]> {
    const conditions = [isNull(settings.deleted_at)];
    if (filter.q) conditions.push(containsText(filter.q, settings.key, settings.name));
    if (filter.enabled !== undefined) {
      conditions.push(eq(settings.enabled, filter.enabled));
    }
    return db
      .select()
      .from(settings)
      .where(and(...conditions))
      .orderBy(asc(settings.id));
  },

  async create(input: {
    key: string;
    name: string;
    value: string;
    remark: string;
    enabled: boolean;
  }) {
    const key = input.key.trim();
    const [existing] = await db
      .select({ id: settings.id })
      .from(settings)
      .where(eq(settings.key, key))
      .limit(1);
    if (existing) throw new SettingsError("配置键已存在");
    const [created] = await db
      .insert(settings)
      .values({ ...input, key })
      .returning();
    return created!;
  },

  async update(
    id: number,
    input: { name: string; value: string; remark: string; enabled: boolean },
  ) {
    const [updated] = await db
      .update(settings)
      .set({ ...input, updated_at: new Date() })
      .where(and(eq(settings.id, id), isNull(settings.deleted_at)))
      .returning();
    if (!updated) throw new SettingsError("配置不存在");
    return updated;
  },

  async setEnabled(id: number, enabled: boolean) {
    const [updated] = await db
      .update(settings)
      .set({ enabled, updated_at: new Date() })
      .where(and(eq(settings.id, id), isNull(settings.deleted_at)))
      .returning();
    if (!updated) throw new SettingsError("配置不存在");
    return updated;
  },

  async remove(id: number) {
    const [updated] = await db
      .update(settings)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(eq(settings.id, id), isNull(settings.deleted_at)))
      .returning();
    if (!updated) throw new SettingsError("配置不存在");
    return updated;
  },

  async removeMany(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0;
    const rows = await db
      .update(settings)
      .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
      .where(and(inArray(settings.id, ids), isNull(settings.deleted_at)))
      .returning({ id: settings.id });
    return rows.length;
  },
};
