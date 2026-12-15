import { logger } from "#library/logger";
import { acquireJobLock } from "#library/job-lock";
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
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

// Apply the retry window before LIMIT so newer due notifications cannot be starved.
const retryDue = sql`${orders.updated_at} <= now() - interval '1 second' *
  (array[15, 30, 60, 120, 300])[least(${orders.notify_count} + 1, 5)]`;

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
  async getLog(id: number) {
    const [log] = await db.select().from(order_request_logs).where(eq(order_request_logs.id, id));
    return log;
  },
  async notify(target: number | {
    orderNo: string;
    status: "paid" | "closed";
    operatorId: string;
  }): Promise<NotifyAttemptResult> {
    const manual = typeof target !== "number";
    const [order] = await db.select().from(orders).where(and(
      manual ? eq(orders.order_no, target.orderNo) : eq(orders.id, target),
      isNull(orders.deleted_at),
    )).limit(1);
    if (!order) return { ok: false, status: null, error: "未找到该平台订单" };
    const status = notificationStatus(order);
    if (manual) {
      if (status !== target.status)
        return { ok: false, skipped: true, status: null, error: "所选状态与订单不符，请核实订单。漏单需先冲正。" };
      logger.info({ operator_id: target.operatorId, order_id: order.id, status }, "人工回调");
    } else {
      if (order.notify_status === NOTIFY_STATUS.HOLD)
        return { ok: false, skipped: true, status: null, error: "请通过人工回调发送" };
      if (!status || order.notify_status === NOTIFY_STATUS.SUCCESS)
        return { ok: false, skipped: true, status: null, error: "当前订单无需自动通知" };
    }

    const app = await resolveApp(order);
    const url = order.notify_url ?? app?.notify_url ?? null;
    if (!app || !url || !/^https?:\/\//i.test(url)) {
      await updateNotifyState(order, false);
      await recordNotifyLog({
        order,
        url: url ?? "",
        body: "",
        responseCode: null,
        responseBody: null,
        durationMs: 0,
        result: LOG_RESULT.FAILED,
        error: "商户应用不可用或通知地址无效",
      });
      return { ok: false, status: null, error: "商户应用不可用或通知地址无效" };
    }

    const notifyTime =
      (status === "paid" ? order.paid_at : order.failed_at)?.toISOString() ??
      order.created_at.toISOString();
    const body = JSON.stringify({
      event: `order.${status}`,
      order_no: order.order_no,
      merchant_no: order.merchant_no,
      pay_status: status,
      amount: order.amount,
      fee_amount: order.fee_amount,
      settlement_amount:
        status === "closed"
          ? 0
          : order.direction === "payin"
            ? order.amount - order.fee_amount
            : order.amount + order.fee_amount,
      settlement_status: status === "paid" ? "processing" : "pending",
      currency: order.currency,
      extra: order.extra ?? null,
      paid_at: order.paid_at?.toISOString() ?? null,
      notify_time: notifyTime,
    });

    const stringToSign = [order.order_no, status, String(order.amount), order.currency, notifyTime].join(
      "\n",
    );
    const signature = hmacSha256Hex(app.app_key, stringToSign);

    const startedAt = Date.now();
    try {
      const res = await fetch(url, {
        method: "POST",
        redirect: "error",
        headers: {
          "content-type": "application/json",
          "x-notify-id": `${order.order_no}:${status}`,
          "x-notify-signature": signature,
          "x-notify-timestamp": String(Math.floor(startedAt / 1000)),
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
      const message = err instanceof Error && err.name === "TimeoutError" ? "商户响应超时" : "无法访问商户通知地址";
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
    const release = await acquireJobLock(LOCK_NAME);
    if (!release) {
      return { acquired: false, processed: 0, succeeded: 0, failed: 0 };
    }

    try {
      const maxRetry = await getMaxNotifyRetry();
      const candidates = await db
        .select()
        .from(orders)
        .where(
          and(
            inArray(orders.pay_status, [...NOTIFIABLE_STATUS]),
            // 仅重试待投递订单，冲正待人工回调、已成功及已耗尽次数的订单均跳过。
            eq(orders.notify_status, NOTIFY_STATUS.PENDING),
            sql`${orders.notify_count} < ${maxRetry}`,
            isNull(orders.deleted_at),
            retryDue,
          ),
        )
        .orderBy(asc(orders.id))
        .limit(batchSize);

      let processed = 0;
      let succeeded = 0;
      let failed = 0;

      for (const order of candidates) {
        processed += 1;
        const result = await notifyService.notify(order.id);
        if (result.ok) succeeded += 1;
        else failed += 1;
      }

      return { acquired: true, processed, succeeded, failed };
    } finally {
      await release();
    }
  },
};

function notificationStatus(order: Order) {
  if (order.pay_status === "closed") return "closed";
  if (order.pay_status === "paid") return "paid";
}

/** 仅允许原商户的下单应用签名 */
async function resolveApp(order: Order) {
  if (!order.app_id) return;
  const [app] = await db
    .select()
    .from(merchant_apps)
    .where(
      and(
        eq(merchant_apps.app_id, order.app_id),
        eq(merchant_apps.merchant_id, order.merchant_id),
        eq(merchant_apps.enabled, true),
        isNull(merchant_apps.deleted_at),
      ),
    );
  return app;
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
    .where(and(eq(orders.id, order.id), eq(orders.pay_status, order.pay_status), ne(orders.notify_status, NOTIFY_STATUS.SUCCESS)));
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
    logger.error({ error: err instanceof Error ? err.name : "unknown" }, "[notify] 记录通知日志失败");
  }
}
