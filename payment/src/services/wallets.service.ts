import { and, inArray, ne, or, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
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

interface WalletRow {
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
  currency: string | null;
  order_no: string | null;
  merchant_no: string | null;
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
  order_no?: string;
  merchant_no?: string;
  page: number;
  limit: number;
  merchant_id?: number;
  event_type?: string;
  created_from?: string;
  created_to?: string;
}

export const walletsService = {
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

  async listLedgers(query: LedgerQuery): Promise<LedgerListResult> {
    const conditions = [isNull(merchant_ledgers.deleted_at)];
    if (query.merchant_id !== undefined) {
      conditions.push(eq(merchant_ledgers.merchant_id, query.merchant_id));
    }
    if (query.merchant_no) conditions.push(eq(orders.merchant_no, query.merchant_no));
    if (query.order_no) conditions.push(eq(orders.order_no, query.order_no));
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
        .leftJoin(orders, eq(orders.id, merchant_ledgers.order_id))
        .where(where),
      db
        .select({
          id: merchant_ledgers.id,
          currency: merchants.currency,
          order_no: orders.order_no,
          merchant_no: orders.merchant_no,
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
        .leftJoin(orders, eq(orders.id, merchant_ledgers.order_id))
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
