import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "#database";
import { formatStatDate, yesterdayStatDate } from "#library/timezone";
import { agent_pay_codes, orders, PAY_STATUS } from "#database/schema";
import { ordersService } from "../modules/orders/orders.service";
import { expiryService } from "./expiry.service";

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
    const today = formatStatDate(new Date());
    const yesterday = yesterdayStatDate();
    // 跨天自动将今日支付结转至昨日支付并清零今日支付
    await db.execute(sql`
      update clients
      set yesterday_amount = case when stat_date = ${yesterday} then today_amount else 0 end,
          today_amount = 0,
          stat_date = ${today}
      where stat_date is distinct from ${today}
    `);
    await db.execute(sql`
      update client_device_accounts
      set today_amount = 0,
          today_date = ${today}
      where today_date is distinct from ${today}
    `);

    // 停用已过期的码池记录；未绑定预订单同步标记为确认过期未付 (pay_status = 2)
    await db.execute(sql`
      update agent_pay_codes
      set enabled = false,
          pay_status = case when order_id is null and pay_status = 0 then 2 else pay_status end,
          updated_at = now()
      where enabled
        and deleted_at is null
        and pay_expires <= now()
    `);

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

    // 在常驻进程内执行超时关单，确保需要 WSS 设备代理查单的网关（如抖音）可正常核实并关闭
    try {
      await expiryService.expireOverdue(100);
    } catch (err) {
      console.error("[upstream-poll] 超时关单异常", err);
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
