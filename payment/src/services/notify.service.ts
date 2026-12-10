import { and, asc, eq, inArray, isNull, isNotNull, ne, or, sql } from "drizzle-orm";
import { db } from "#database";
import {
  LOG_RESULT,
  LOG_TYPE,
  NOTIFY_STATUS,
  merchant_apps,
  order_request_logs,
  orders,
  settings,
  type LogResult,
  type Order,
} from "#database/schema";
import { hmacSha256Hex } from "#library/signature";

/** 需要通知商户的订单状态（见 merchant-docking.md 4.1） */
const NOTIFIABLE_STATUS = ["paid", "closed"] as const;

/** 通知超时：5 秒（商户未及时响应视为失败并重试） */
const NOTIFY_TIMEOUT_MS = 5000;

const LOCK_NAME = "gateway:notify-retry";

/** 重试间隔（秒），下标为已尝试次数 */
const RETRY_INTERVALS_SECONDS = [15, 30, 60, 120, 300];

export interface NotifyAttemptResult {
  ok: boolean;
  skipped?: boolean;
  status: number | null;
  error?: string;
}

export interface NotifyRetryResult {
  acquired: boolean;
  processed: number;
  succeeded: number;
  failed: number;
}

/**
 * 商户通知：POST notify_url，HMAC-SHA256(app_key) 签名，失败由 notify-retry 命令重试。
 * 签名串：ORDER_NO\nSTATUS\nAMOUNT\nCURRENCY\nNOTIFY_TIME
 */
export const notifyService = {
  async notify(orderId: number): Promise<NotifyAttemptResult> {
    const [order] = await db
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), isNull(orders.deleted_at)))
      .limit(1);
    if (!order) return { ok: false, status: null, error: "order not found" };
    if (!notificationStatus(order) || order.notify_status === NOTIFY_STATUS.SUCCESS) {
      return { ok: false, skipped: true, status: null };
    }

    const app = await resolveApp(order);
    const url = order.notify_url ?? app?.notify_url ?? null;
    if (!app || !url) {
      await updateNotifyState(order, false);
      await recordNotifyLog({
        order,
        url: url ?? "",
        body: "",
        responseCode: null,
        responseBody: null,
        durationMs: 0,
        result: LOG_RESULT.FAILED,
        error: "no notify_url",
      });
      return { ok: false, status: null, error: "no notify_url" };
    }

    const status = notificationStatus(order)!;
    const notifyTime = (status === "paid" ? order.paid_at : order.failed_at)?.toISOString()
      ?? order.created_at.toISOString();
    const body = JSON.stringify({
      event: `order.${status}`,
      order_no: order.order_no,
      merchant_no: order.merchant_no,
      pay_status: status,
      amount: order.amount,
      fee_amount: order.fee_amount,
      settlement_amount: status === "closed" ? 0 : order.direction === "payin"
        ? order.amount - order.fee_amount : order.amount + order.fee_amount,
      settlement_status: status === "paid" ? "processing" : "pending",
      currency: order.currency,
      paid_at: order.paid_at?.toISOString() ?? null,
      notify_time: notifyTime,
    });

    const stringToSign = [
      order.order_no,
      status,
      String(order.amount),
      order.currency,
      notifyTime,
    ].join("\n");
    const signature = hmacSha256Hex(app.app_key, stringToSign);

    const startedAt = Date.now();
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-notify-id": `${order.order_no}:${status}`,
          "x-notify-signature": signature,
          "x-notify-timestamp": String(startedAt),
        },
        body,
        signal: AbortSignal.timeout(NOTIFY_TIMEOUT_MS),
      });
      const responseBody = await res.text().catch(() => "");
      const ok = res.ok;
      const error = ok ? null : `HTTP ${res.status}`;

      await updateNotifyState(order, ok);
      await recordNotifyLog({
        order,
        url,
        body,
        responseCode: res.status,
        responseBody,
        durationMs: Date.now() - startedAt,
        result: ok ? LOG_RESULT.SUCCESS : LOG_RESULT.FAILED,
        error,
      });

      return { ok, status: res.status, ...(error ? { error } : {}) };
    } catch (err) {
      const message = String(err);
      await updateNotifyState(order, false);
      await recordNotifyLog({
        order,
        url,
        body,
        responseCode: null,
        responseBody: null,
        durationMs: Date.now() - startedAt,
        result: LOG_RESULT.FAILED,
        error: message,
      });
      return { ok: false, status: null, error: message };
    }
  },

  /** 批量重试未成功的通知（crontab 触发，咨询锁防并发） */
  async retryPending(batchSize: number): Promise<NotifyRetryResult> {
    const acquired = await tryAcquireLock();
    if (!acquired) {
      return { acquired: false, processed: 0, succeeded: 0, failed: 0 };
    }

    try {
      const maxRetry = await getMaxNotifyRetry();
      const candidates = await db
        .select()
        .from(orders)
        .where(
          and(
            or(inArray(orders.pay_status, [...NOTIFIABLE_STATUS]),
              and(eq(orders.pay_status, "reversed"), isNotNull(orders.paid_at))),
            ne(orders.notify_status, NOTIFY_STATUS.SUCCESS),
            sql`${orders.notify_count} < ${maxRetry}`,
            isNull(orders.deleted_at),
          ),
        )
        .orderBy(asc(orders.id))
        .limit(batchSize);

      let processed = 0;
      let succeeded = 0;
      let failed = 0;

      for (const order of candidates) {
        if (!isRetryDue(order)) continue;
        processed += 1;
        const result = await notifyService.notify(order.id);
        if (result.ok) succeeded += 1;
        else failed += 1;
      }

      return { acquired: true, processed, succeeded, failed };
    } finally {
      await releaseLock();
    }
  },
};

function notificationStatus(order: Order) {
  if (order.pay_status === "closed") return "closed";
  if (order.pay_status === "paid" || (order.pay_status === "reversed" && order.paid_at)) return "paid";
}

/** 按重试间隔判断是否到期：15s / 30s / 60s / 120s / 300s */
function isRetryDue(order: Order): boolean {
  const index = Math.min(
    order.notify_count,
    RETRY_INTERVALS_SECONDS.length - 1,
  );
  const intervalMs = RETRY_INTERVALS_SECONDS[index]! * 1000;
  return Date.now() - order.updated_at.getTime() >= intervalMs;
}

/** 订单记录的下单应用优先；历史订单回退到商户首个启用应用 */
async function resolveApp(order: Order) {
  if (order.app_id) {
    const [app] = await db
      .select()
      .from(merchant_apps)
      .where(
        and(
          eq(merchant_apps.app_id, order.app_id),
          isNull(merchant_apps.deleted_at),
        ),
      )
      .limit(1);
    if (app) return app;
  }

  const [fallback] = await db
    .select()
    .from(merchant_apps)
    .where(
      and(
        eq(merchant_apps.merchant_id, order.merchant_id),
        eq(merchant_apps.enabled, true),
        isNull(merchant_apps.deleted_at),
      ),
    )
    .orderBy(asc(merchant_apps.id))
    .limit(1);
  return fallback;
}

async function updateNotifyState(order: Order, ok: boolean): Promise<void> {
  const maxRetry = await getMaxNotifyRetry();
  await db
    .update(orders)
    .set({
      notify_count: sql`${orders.notify_count} + 1`,
      notify_status: ok
        ? NOTIFY_STATUS.SUCCESS
        : sql`case when ${orders.notify_count} + 1 >= ${maxRetry} then ${NOTIFY_STATUS.FAILED} else ${NOTIFY_STATUS.PENDING} end`,
      updated_at: new Date(),
    })
    .where(and(eq(orders.id, order.id), ne(orders.notify_status, NOTIFY_STATUS.SUCCESS)));
}

async function getMaxNotifyRetry(): Promise<number> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.key, "notify_retry_max"), eq(settings.enabled, true)))
    .limit(1);
  const parsed = Number(row?.value ?? 5);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 5;
}

interface NotifyLogInput {
  order: Order;
  url: string;
  body: string;
  responseCode: number | null;
  responseBody: string | null;
  durationMs: number;
  result: LogResult;
  error: string | null;
}

async function recordNotifyLog(input: NotifyLogInput): Promise<void> {
  try {
    await db.insert(order_request_logs).values({
      order_id: input.order.id,
      order_no: input.order.order_no,
      log_type: LOG_TYPE.NOTIFY,
      request_url: input.url || "(none)",
      request_body: input.body,
      response_code: input.responseCode,
      response_body: input.responseBody,
      duration_ms: input.durationMs,
      result: input.result,
      error: input.error,
    });
  } catch (err) {
    console.error("[notify] 记录通知日志失败", err);
  }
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
