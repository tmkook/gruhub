import { and, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  DIRECTION,
  PAY_STATUS,
  SETTLEMENT_STATUS,
  merchant_wallet_ledgers,
  merchant_wallets,
  merchants,
  orders,
} from "#database/schema";

export class WalletError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WalletError";
  }
}

export interface WalletRow {
  id: number;
  merchant_id: number;
  merchant_name: string | null;
  currency: string;
  balance: number;
  version: number;
  enabled: boolean;
  updated_at: Date;
}

export type WalletAvailableRow = WalletRow & {
  unsettled_payin: number;
  unsettled_payout: number;
  available: number;
};

export interface LedgerRow {
  id: number;
  merchant_id: number;
  merchant_name: string | null;
  event_type: string;
  event_amount: number;
  balance_before: number;
  balance_after: number;
  remark: string;
  created_at: Date;
}

export interface LedgerListResult {  total: number;
  page: number;
  limit: number;
  totalPages: number;
  items: LedgerRow[];
}

export interface LedgerQuery {
  page: number;
  limit: number;
  merchant_id?: number;
  event_type?: string;
  created_from?: string;
  created_to?: string;
}

export const walletsService = {
  async list(filter: {
    merchant_id?: number;
    enabled?: boolean;
    currency?: string;
    id?: number;
    created_from?: string;
    created_to?: string;
    updated_from?: string;
    updated_to?: string;
    trash?: string;
  }): Promise<WalletRow[]> {
    const conditions = [
      filter.trash === "1"
        ? isNotNull(merchant_wallets.deleted_at)
        : isNull(merchant_wallets.deleted_at),
    ];
    if (filter.merchant_id !== undefined) {
      conditions.push(eq(merchant_wallets.merchant_id, filter.merchant_id));
    }
    if (filter.enabled !== undefined) {
      conditions.push(eq(merchant_wallets.enabled, filter.enabled));
    }
    if (filter.currency) {
      conditions.push(eq(merchant_wallets.currency, filter.currency));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(merchant_wallets.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(merchant_wallets.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(merchant_wallets.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(merchant_wallets.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(merchant_wallets.updated_at, to));
    }
    return db
      .select({
        id: merchant_wallets.id,
        merchant_id: merchant_wallets.merchant_id,
        merchant_name: merchants.full_name,
        currency: merchant_wallets.currency,
        balance: merchant_wallets.balance,
        version: merchant_wallets.version,
        enabled: merchant_wallets.enabled,
        updated_at: merchant_wallets.updated_at,
      })
      .from(merchant_wallets)
      .leftJoin(merchants, eq(merchants.id, merchant_wallets.merchant_id))
      .where(and(...conditions))
      .orderBy(desc(merchant_wallets.id));
  },

  /** 充值/调账：正数入账，负数扣减；写钱包流水 */
  async changeBalance(input: {
    merchant_id: number;
    currency: string;
    amount: number;
    event_type: "deposit" | "adjustment";
    remark: string;
  }) {
    if (!Number.isInteger(input.amount) || input.amount === 0) {
      throw new WalletError("金额必须是非零整数（分）");
    }
    const currency = input.currency.toUpperCase();
    return db.transaction(async (tx) => {
      await tx
        .insert(merchant_wallets)
        .values({
          merchant_id: input.merchant_id,
          currency,
          balance: 0,
          version: 0,
          enabled: true,
        })
        .onConflictDoNothing();

      const [wallet] = await tx
        .select()
        .from(merchant_wallets)
        .where(
          and(
            eq(merchant_wallets.merchant_id, input.merchant_id),
            eq(merchant_wallets.currency, currency),
          ),
        )
        .for("update")
        .limit(1);
      if (!wallet) throw new WalletError("钱包不存在");
      if (!wallet.enabled) throw new WalletError("钱包已停用");

      const [updated] = await tx
        .update(merchant_wallets)
        .set({
          balance: sql`${merchant_wallets.balance} + ${input.amount}`,
          version: sql`${merchant_wallets.version} + 1`,
          updated_at: new Date(),
        })
        .where(eq(merchant_wallets.id, wallet.id))
        .returning();
      if (!updated) throw new WalletError("钱包更新失败");

      await tx.insert(merchant_wallet_ledgers).values({
        merchant_id: input.merchant_id,
        merchant_wallet_id: wallet.id,
        event_type: input.event_type,
        event_amount: input.amount,
        balance_before: wallet.balance,
        balance_after: updated.balance,
        wallet_version: updated.version,
        remark: input.remark,
      });
      return updated;
    });
  },

  async setEnabled(id: number, enabled: boolean) {
    const [updated] = await db
      .update(merchant_wallets)
      .set({ enabled, updated_at: new Date() })
      .where(eq(merchant_wallets.id, id))
      .returning();
    if (!updated) throw new WalletError("钱包不存在");
    return updated;
  },

  async findById(id: number) {
    const [row] = await db
      .select()
      .from(merchant_wallets)
      .where(eq(merchant_wallets.id, id))
      .limit(1);
    return row;
  },

  async listLedgers(query: LedgerQuery): Promise<LedgerListResult> {
    const conditions = [isNull(merchant_wallet_ledgers.deleted_at)];
    if (query.merchant_id !== undefined) {
      conditions.push(eq(merchant_wallet_ledgers.merchant_id, query.merchant_id));
    }
    if (query.event_type) {
      conditions.push(eq(merchant_wallet_ledgers.event_type, query.event_type as never));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(merchant_wallet_ledgers.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(merchant_wallet_ledgers.created_at, to));
    }
    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db
        .select({ total: sql<number>`count(*)` })
        .from(merchant_wallet_ledgers)
        .where(where),
      db
        .select({
          id: merchant_wallet_ledgers.id,
          merchant_id: merchant_wallet_ledgers.merchant_id,
          merchant_name: merchants.full_name,
          event_type: merchant_wallet_ledgers.event_type,
          event_amount: merchant_wallet_ledgers.event_amount,
          balance_before: merchant_wallet_ledgers.balance_before,
          balance_after: merchant_wallet_ledgers.balance_after,
          remark: merchant_wallet_ledgers.remark,
          created_at: merchant_wallet_ledgers.created_at,
        })
        .from(merchant_wallet_ledgers)
        .leftJoin(merchants, eq(merchants.id, merchant_wallet_ledgers.merchant_id))
        .where(where)
        .orderBy(desc(merchant_wallet_ledgers.id))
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

  /** 商户可用额度 = 余额 + 未结算代收 − 未结算代付 */
  async availableBalances(merchantId: number) {
    const wallets = await db
      .select()
      .from(merchant_wallets)
      .where(eq(merchant_wallets.merchant_id, merchantId));

    const pending = await db
      .select({
        currency: orders.currency,
        direction: orders.direction,
        total: sql<number>`coalesce(sum(${orders.settlement_amount}), 0)`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.merchant_id, merchantId),
          eq(orders.pay_status, PAY_STATUS.PAID),
          eq(orders.settlement_status, SETTLEMENT_STATUS.PENDING),
          isNull(orders.deleted_at),
        ),
      )
      .groupBy(orders.currency, orders.direction);

    return wallets.map((wallet) => {
      const payin = pending.find(
        (row) =>
          row.currency === wallet.currency && row.direction === DIRECTION.PAYIN,
      );
      const payout = pending.find(
        (row) =>
          row.currency === wallet.currency &&
          row.direction === DIRECTION.PAYOUT,
      );
      const unsettledPayin = Number(payin?.total ?? 0);
      const unsettledPayout = Number(payout?.total ?? 0);
      return {
        ...wallet,
        merchant_name: null,
        unsettled_payin: unsettledPayin,
        unsettled_payout: unsettledPayout,
        available: wallet.balance + unsettledPayin - unsettledPayout,
      };
    });
  },
};

function dayStart(value: string): Date | undefined {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function dayEnd(value: string): Date | undefined {
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
