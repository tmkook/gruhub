import { logger } from "#library/logger";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { db } from "#database";
import { merchant_ledgers, merchants, orders } from "#database/schema";

export interface SettlementOptions {
  batchSize?: number;
  dryRun?: boolean;
}

export interface SettlementWalletResult {
  merchant_id: number;
  currency: string;
  orders: number;
  net_amount: number;
  balance_after?: number;
  failed?: boolean;
}

export interface SettlementResult {
  acquired: boolean;
  dryRun: boolean;
  processed_orders: number;
  failed_orders: number;
  wallets: SettlementWalletResult[];
}

const ready = and(
  eq(orders.pay_status, "paid"),
  eq(orders.settlement_status, "processing"),
  isNull(orders.deleted_at),
);

export const settlementService = {
  async retry(id: number) {
    const [updated] = await db.update(orders)
      .set({ settlement_status: "processing", updated_at: new Date() })
      .where(and(
        eq(orders.id, id), eq(orders.pay_status, "paid"), eq(orders.settlement_status, "failed"), isNull(orders.deleted_at),
      )).returning({ id: orders.id });
    return Boolean(updated);
  },
  async execute({ batchSize = 5000, dryRun = false }: SettlementOptions = {}): Promise<SettlementResult> {
    const candidates = await db.selectDistinct({ id: orders.merchant_id }).from(orders).where(ready);
    const result: SettlementResult = {
      acquired: true, dryRun, processed_orders: 0, failed_orders: 0, wallets: [],
    };
    const errors: unknown[] = [];
    for (const candidate of candidates) {
      try {
        const group = await db.transaction(async (tx) => {
          const [merchant] = await tx.select().from(merchants)
            .where(and(eq(merchants.id, candidate.id), isNull(merchants.deleted_at))).for("update", { skipLocked: true });
          if (!merchant) return;
          const batch = await tx.select().from(orders).where(and(ready, eq(orders.merchant_id, merchant.id)))
            .orderBy(asc(orders.id)).limit(batchSize).for("update");
          if (!batch.length) return;
          let balance = merchant.balance;
          const entries = batch.map((order) => {
            const change = order.direction === "payin" ? order.settlement_amount : -order.settlement_amount;
            const before = balance;
            balance += change;
            return {
              merchant_id: merchant.id, order_id: order.id, event_type: "settlement" as const,
              event_amount: change, balance_before: before, balance_after: balance, remark: order.order_no,
            };
          });
          const failed = balance < 0 || batch.some((order) => order.currency !== merchant.currency);
          if (!dryRun) {
            const now = new Date();
            if (!failed) {
              await tx.insert(merchant_ledgers).values(entries);
              await tx.update(merchants).set({ balance, updated_at: now }).where(eq(merchants.id, merchant.id));
            }
            await tx.update(orders).set({
              settlement_status: failed ? "failed" : "success",
              settlement_at: failed ? null : now,
              updated_at: now,
            }).where(inArray(orders.id, batch.map((order) => order.id)));
          }
          return {
            merchant_id: merchant.id, currency: merchant.currency, orders: batch.length,
            net_amount: balance - merchant.balance, failed,
            balance_after: failed ? merchant.balance : balance,
          };
        });
        if (!group) continue;
        result.wallets.push(group);
        result.processed_orders += group.orders;
        if (group.failed) result.failed_orders += group.orders;
      } catch (error) {
        logger.error({resource_id:candidate.id,error:error instanceof Error?error.name:"unknown"},"[settlement] 商户结算事务失败，订单保留待结算");
        errors.push(error);
      }
    }
    if (errors.length) throw new AggregateError(errors, "部分商户结算失败");
    return result;
  },
};
