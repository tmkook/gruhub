import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { db } from "#database";
import { agent_pay_codes, orders, PAY_STATUS } from "#database/schema";
import { ordersService } from "../modules/orders/orders.service";

const POLL_INTERVAL_MS = 20_000;
const BATCH_LIMIT = 50;

let polling = false;
let timer: ReturnType<typeof setInterval> | null = null;

/**
 * 定时轮询已绑定正式订单的未支付码池记录（周期 20 秒，符合 client-overview.md §6）。
 * - 未绑定预订单（order_id IS NULL）不主动查单
 * - 查单命中终态时由 ordersService.queryOrder 推进订单状态、扣减核销客户余额并触发商户通知
 */
export async function pollBoundUpstreamOrders(): Promise<number> {
  if (polling) return 0;
  polling = true;
  let checked = 0;
  try {
    const rows = await db
      .select({ orderId: orders.id })
      .from(agent_pay_codes)
      .innerJoin(orders, eq(orders.id, agent_pay_codes.order_id))
      .where(
        and(
          isNotNull(agent_pay_codes.order_id),
          eq(agent_pay_codes.pay_status, 0),
          isNull(agent_pay_codes.deleted_at),
          eq(orders.pay_status, PAY_STATUS.PROCESSING),
          isNull(orders.deleted_at),
        ),
      )
      .orderBy(asc(agent_pay_codes.id))
      .limit(BATCH_LIMIT);

    for (const { orderId } of rows) {
      try {
        await ordersService.queryOrder(orderId);
        checked += 1;
      } catch (err) {
        console.error(`[upstream-poll] 查单失败 order=${orderId}`, err);
      }
    }
    return checked;
  } finally {
    polling = false;
  }
}

export function startUpstreamOrderPolling(): void {
  if (timer) return;
  timer = setInterval(() => {
    void pollBoundUpstreamOrders().catch((err) => {
      console.error("[upstream-poll] 轮询异常", err);
    });
  }, POLL_INTERVAL_MS);
  timer.unref?.();
}
