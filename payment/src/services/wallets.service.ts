import { and, inArray, ne, or, desc, eq, gte, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "#database";
import {
  DIRECTION,
  PAY_STATUS,
  SETTLEMENT_STATUS,
  merchant_ledgers,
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
        ? isNotNull(merchants.deleted_at)
        : isNull(merchants.deleted_at),
    ];
    if (filter.merchant_id !== undefined) {
      conditions.push(eq(merchants.id, filter.merchant_id));
    }
    if (filter.enabled !== undefined) {
      conditions.push(eq(merchants.enabled, filter.enabled));
    }
    if (filter.currency) {
      conditions.push(eq(merchants.currency, filter.currency));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(merchants.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(merchants.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(merchants.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(merchants.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(merchants.updated_at, to));
    }
    return db
      .select({
        id: merchants.id,
        merchant_id: merchants.id,
        merchant_name: merchants.full_name,
        currency: merchants.currency,
        balance: merchants.balance,
        enabled: merchants.enabled,
        updated_at: merchants.updated_at,
      })
      .from(merchants)
      .where(and(...conditions))
      .orderBy(desc(merchants.id));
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
      const [wallet] = await tx
        .select()
        .from(merchants)
        .where(
          and(
            eq(merchants.id, input.merchant_id),
            eq(merchants.currency, currency),
            isNull(merchants.deleted_at),
          ),
        )
        .for("update")
        .limit(1);
      if (!wallet) throw new WalletError("钱包不存在");
      if (!wallet.enabled) throw new WalletError("商户已停用");
      const { payin, payout } = await unsettledAmounts(tx, wallet.id, wallet.currency);
      if (input.amount < 0 && (wallet.balance + input.amount < 0 || wallet.balance + payin - payout + input.amount < 0)) {
        throw new WalletError("调账后的余额不足以支持当前代付占额");
      }

      const [updated] = await tx
        .update(merchants)
        .set({
          balance: sql`${merchants.balance} + ${input.amount}`,
          updated_at: new Date(),
        })
        .where(eq(merchants.id, wallet.id))
        .returning();
      if (!updated) throw new WalletError("钱包更新失败");

      await tx.insert(merchant_ledgers).values({
        merchant_id: input.merchant_id,
        event_type: input.event_type,
        event_amount: input.amount,
        balance_before: wallet.balance,
        balance_after: updated.balance,
        remark: input.remark,
      });
      return updated;
    });
  },

  async setEnabled(id: number, enabled: boolean) {
    const [updated] = await db
      .update(merchants)
      .set({ enabled, updated_at: new Date() })
      .where(eq(merchants.id, id))
      .returning();
    if (!updated) throw new WalletError("钱包不存在");
    return updated;
  },

  async findById(id: number) {
    const [row] = await db
      .select()
      .from(merchants)
      .where(eq(merchants.id, id))
      .limit(1);
    return row;
  },

  async listLedgers(query: LedgerQuery): Promise<LedgerListResult> {
    const conditions = [isNull(merchant_ledgers.deleted_at)];
    if (query.merchant_id !== undefined) {
      conditions.push(eq(merchant_ledgers.merchant_id, query.merchant_id));
    }
    if (query.event_type) {
      conditions.push(eq(merchant_ledgers.event_type, query.event_type as never));
    }
    if (query.created_from) {
      const from = dayStart(query.created_from);
      if (from) conditions.push(gte(merchant_ledgers.created_at, from));
    }
    if (query.created_to) {
      const to = dayEnd(query.created_to);
      if (to) conditions.push(lte(merchant_ledgers.created_at, to));
    }
    const where = and(...conditions);
    const offset = (query.page - 1) * query.limit;

    const [countRow, items] = await Promise.all([
      db
        .select({ total: sql<number>`count(*)` })
        .from(merchant_ledgers)
        .where(where),
      db
        .select({
          id: merchant_ledgers.id,
          merchant_id: merchant_ledgers.merchant_id,
          merchant_name: merchants.full_name,
          event_type: merchant_ledgers.event_type,
          event_amount: merchant_ledgers.event_amount,
          balance_before: merchant_ledgers.balance_before,
          balance_after: merchant_ledgers.balance_after,
          remark: merchant_ledgers.remark,
          created_at: merchant_ledgers.created_at,
        })
        .from(merchant_ledgers)
        .leftJoin(merchants, eq(merchants.id, merchant_ledgers.merchant_id))
        .where(where)
        .orderBy(desc(merchant_ledgers.id))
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
      .from(merchants)
      .where(and(eq(merchants.id, merchantId), isNull(merchants.deleted_at)));

    return Promise.all(wallets.map(async (wallet) => {
      const { payin, payout } = await unsettledAmounts(db, merchantId, wallet.currency);
      return {
        ...wallet,
        merchant_id: wallet.id,
        merchant_name: wallet.full_name,
        unsettled_payin: payin,
        unsettled_payout: payout,
        available: wallet.balance + payin - payout,
      };
    }));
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

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function unsettledAmounts(connection: typeof db | Tx, merchantId: number, currency: string) {
  const rows = await connection
    .select({
      direction: orders.direction,
      total: sql<number>`sum(${orders.settlement_amount})`,
    })
    .from(orders)
    .where(and(
      eq(orders.merchant_id, merchantId),
      eq(orders.currency, currency),
      isNull(orders.deleted_at),
      or(
        and(
          eq(orders.direction, DIRECTION.PAYIN),
          eq(orders.pay_status, PAY_STATUS.PAID),
          eq(orders.settlement_status, SETTLEMENT_STATUS.PROCESSING),
        ),
        and(
          eq(orders.direction, DIRECTION.PAYOUT),
          or(
            inArray(orders.pay_status, [PAY_STATUS.PENDING, PAY_STATUS.PROCESSING]),
            and(eq(orders.pay_status, PAY_STATUS.PAID), ne(orders.settlement_status, SETTLEMENT_STATUS.SUCCESS)),
          ),
        ),
      ),
    ))
    .groupBy(orders.direction);
  return {
    payin: Number(rows.find((row) => row.direction === DIRECTION.PAYIN)?.total ?? 0),
    payout: Number(rows.find((row) => row.direction === DIRECTION.PAYOUT)?.total ?? 0),
  };
}
