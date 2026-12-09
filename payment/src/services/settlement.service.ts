import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#database";
import {
  merchant_wallet_ledgers,
  merchant_wallets,
  orders,
} from "#database/schema";

/** 结算互斥锁名（PostgreSQL 会话级咨询锁） */
const LOCK_NAME = "gateway:settlement";

const SETTLABLE_PAY_STATUS = ["paid", "refunded", "reversed"] as const;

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

/**
 * 批量结算：
 * 1. 获取咨询锁，避免多机重复执行
 * 2. FOR UPDATE SKIP LOCKED 抢占 pending 订单
 * 3. 按 merchant + currency 聚合 settlement_amount
 * 4. 更新钱包 + 写流水
 */
export const settlementService = {
  async execute(options: SettlementOptions = {}): Promise<SettlementResult> {
    const batchSize = options.batchSize ?? 5000;
    const dryRun = options.dryRun ?? false;

    const acquired = await tryAcquireLock();
    if (!acquired) {
      return {
        acquired: false,
        dryRun,
        processed_orders: 0,
        failed_orders: 0,
        wallets: [],
      };
    }

    try {
      return await db.transaction(async (tx) => {
        const pending = await tx
          .select({
            id: orders.id,
            merchant_id: orders.merchant_id,
            currency: orders.currency,
            direction: orders.direction,
            settlement_amount: orders.settlement_amount,
          })
          .from(orders)
          .where(
            and(
              eq(orders.settlement_status, "pending"),
              inArray(orders.pay_status, SETTLABLE_PAY_STATUS),
              isNull(orders.deleted_at),
            ),
          )
          .orderBy(asc(orders.id))
          .limit(batchSize)
          .for("update", { skipLocked: true });

        if (pending.length === 0) {
          return {
            acquired: true,
            dryRun,
            processed_orders: 0,
            failed_orders: 0,
            wallets: [],
          };
        }

        if (!dryRun) {
          await tx
            .update(orders)
            .set({
              settlement_status: "success",
              settlement_at: new Date(),
              updated_at: new Date(),
            })
            .where(
              inArray(
                orders.id,
                pending.map((order) => order.id),
              ),
            );
        }

        const groups = aggregate(pending);
        const wallets: SettlementWalletResult[] = [];
        let failedOrders = 0;

        for (const group of groups.values()) {
          if (dryRun) {
            wallets.push({
              merchant_id: group.merchant_id,
              currency: group.currency,
              orders: group.orders,
              net_amount: group.net_amount,
            });
            continue;
          }

          // 代付结算可能扣减余额；余额不足时该商户本批订单标记失败，不影响其他商户
          const [wallet] = await tx
            .select()
            .from(merchant_wallets)
            .where(
              and(
                eq(merchant_wallets.merchant_id, group.merchant_id),
                eq(merchant_wallets.currency, group.currency),
              ),
            )
            .for("update")
            .limit(1);

          const balanceBefore = wallet?.balance ?? 0;
          if (!wallet && group.net_amount < 0) {
            await markGroupFailed(tx, group.ids);
            failedOrders += group.ids.length;
            wallets.push({
              merchant_id: group.merchant_id,
              currency: group.currency,
              orders: group.orders,
              net_amount: group.net_amount,
              failed: true,
            });
            continue;
          }
          if (balanceBefore + group.net_amount < 0) {
            await markGroupFailed(tx, group.ids);
            failedOrders += group.ids.length;
            wallets.push({
              merchant_id: group.merchant_id,
              currency: group.currency,
              orders: group.orders,
              net_amount: group.net_amount,
              failed: true,
            });
            continue;
          }

          const [updatedWallet] = await tx
            .insert(merchant_wallets)
            .values({
              merchant_id: group.merchant_id,
              currency: group.currency,
              balance: group.net_amount,
              version: 1,
              enabled: true,
            })
            .onConflictDoUpdate({
              target: [merchant_wallets.merchant_id, merchant_wallets.currency],
              set: {
                balance: sql`${merchant_wallets.balance} + ${group.net_amount}`,
                version: sql`${merchant_wallets.version} + 1`,
                updated_at: new Date(),
              },
            })
            .returning();

          const balanceAfter = updatedWallet!.balance;
          const actualBefore = balanceAfter - group.net_amount;

          await tx.insert(merchant_wallet_ledgers).values({
            merchant_id: group.merchant_id,
            merchant_wallet_id: updatedWallet!.id,
            event_type: "settlement",
            event_amount: group.net_amount,
            balance_before: actualBefore,
            balance_after: balanceAfter,
            wallet_version: updatedWallet!.version,
            remark: `批量结算 ${group.orders} 笔`,
          });

          wallets.push({
            merchant_id: group.merchant_id,
            currency: group.currency,
            orders: group.orders,
            net_amount: group.net_amount,
            balance_after: balanceAfter,
          });
        }

        return {
          acquired: true,
          dryRun,
          processed_orders: pending.length,
          failed_orders: failedOrders,
          wallets,
        };
      });
    } finally {
      await releaseLock();
    }
  },
};

async function markGroupFailed(
  tx: Tx,
  ids: number[],
): Promise<void> {
  await tx
    .update(orders)
    .set({
      settlement_status: "failed",
      settlement_at: null,
      updated_at: new Date(),
    })
    .where(inArray(orders.id, ids));
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

type PendingOrder = {
  id: number;
  merchant_id: number;
  currency: string;
  direction: string;
  settlement_amount: number;
};

function aggregate(pending: PendingOrder[]) {
  const groups = new Map<
    string,
    {
      merchant_id: number;
      currency: string;
      orders: number;
      net_amount: number;
      ids: number[];
    }
  >();

  for (const order of pending) {
    const key = `${order.merchant_id}:${order.currency}`;
    const current =
      groups.get(key) ??
      {
        merchant_id: order.merchant_id,
        currency: order.currency,
        orders: 0,
        net_amount: 0,
        ids: [],
      };

    // 代收取正，代付取负；冲正/退款的 settlement_amount 已由订单层取反
    const sign = order.direction === "payin" ? 1 : -1;
    current.orders += 1;
    current.net_amount += sign * order.settlement_amount;
    current.ids.push(order.id);
    groups.set(key, current);
  }

  return groups;
}

async function tryAcquireLock(): Promise<boolean> {
  const rows = await db.execute<{ locked: boolean }>(
    sql`select pg_try_advisory_lock(hashtext(${LOCK_NAME})) as locked`,
  );
  return Boolean(rows[0]?.locked);
}

async function releaseLock(): Promise<void> {
  await db.execute(sql`select pg_advisory_unlock(hashtext(${LOCK_NAME}))`);
}
