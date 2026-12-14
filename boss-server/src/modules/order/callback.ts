import { logger } from "#library/logger";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import {
  DIRECTION,
  LOG_RESULT,
  LOG_TYPE,
  PAY_STATUS,
  gateways,
  order_request_logs,
  orders,
} from "#database/schema";
import type { LogResult, Order } from "#database/schema";
import { routingService } from "../routing";
import type { QueryResult } from "../../adapters/types";
import { CallbackOrderNotFoundError, CallbackPayloadError } from "./errors";
import { findOrder } from "./lookup";
import { applyResult } from "./transition";

/** 回调可驱动的目标状态 */
const CALLBACK_TARGET_STATUS = new Set<string>([
  PAY_STATUS.PAID,
  PAY_STATUS.FAILED,
  PAY_STATUS.RETURNED,
]);

export async function handleCallback(
  raw: string,
  headers: Record<string, string>,
  meta: { url: string },
): Promise<{ order: Order; duplicate: boolean }> {
  const startedAt = Date.now();
  const orderNo = readCallbackOrderNo(raw);

  const [order] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.gateway_request_no, orderNo), isNull(orders.deleted_at)))
    .limit(1);
  if (!order) throw new CallbackOrderNotFoundError(orderNo);
  if (order.gateway_id === null) {
    throw new CallbackPayloadError(`order ${orderNo} has no gateway`);
  }

  const [gateway] = await db.select().from(gateways).where(eq(gateways.id, order.gateway_id)).limit(1);
  if (!gateway) {
    throw new CallbackPayloadError(`gateway ${order.gateway_id} not found`);
  }

  try {
    const event = await routingService.parseCallback(gateway, raw, headers);
    if (event.orderNo !== order.gateway_request_no) {
      throw new CallbackPayloadError("回调与当前网关请求不匹配");
    }
    if (
      (event.amount !== undefined && event.amount !== order.amount) ||
      (event.gatewayNo && order.gateway_no && event.gatewayNo !== order.gateway_no)
    ) {
      throw new CallbackPayloadError("回调金额或网关订单号不匹配");
    }

    if (
      !CALLBACK_TARGET_STATUS.has(event.status) ||
      (event.status === PAY_STATUS.RETURNED && order.direction !== DIRECTION.PAYOUT) ||
      order.pay_status === event.status ||
      (order.pay_status !== PAY_STATUS.PROCESSING && order.pay_status !== PAY_STATUS.EXPIRED)
    ) {
      await recordCallbackLog(order, meta.url, raw, startedAt, LOG_RESULT.DUPLICATE, null);
      return { order, duplicate: true };
    }

    let result: QueryResult;
    if (event.status === "paid") {
      result = await routingService.queryGateway(gateway, event.orderNo);
      if (
        result.status !== "paid" ||
        result.gatewayNo !== event.gatewayNo ||
        result.amount !== order.amount
      )
        throw new CallbackPayloadError("核销查单未确认交易");
    } else if (event.status === "failed" || event.status === "returned") {
      result = { ...event, status: event.status };
    } else throw new CallbackPayloadError("回调状态不允许");
    const updated = await applyResult(order, result);
    const settled = updated ?? (await findOrder(order.id));
    const duplicate = !updated;
    await recordCallbackLog(
      order,
      meta.url,
      raw,
      startedAt,
      duplicate ? LOG_RESULT.DUPLICATE : LOG_RESULT.SUCCESS,
      null,
    );

    return { order: settled, duplicate };
  } catch (err) {
    await recordCallbackLog(
      order,
      meta.url,
      raw,
      startedAt,
      LOG_RESULT.FAILED,
      err instanceof Error ? err.name : "unknown",
      400,
    );
    throw err;
  }
}
function readCallbackOrderNo(raw: string): string {
  try {
    const body: unknown = JSON.parse(raw);
    if (body && typeof body === "object") {
      const orderNo = (body as { order_no?: unknown }).order_no;
      if (typeof orderNo === "string" && orderNo !== "") return orderNo;
    }
  } catch {
    // 非 JSON 报文按缺少 order_no 处理
  }
  throw new CallbackPayloadError("callback body must contain order_no");
}
/** 回调日志：append-only，写失败不影响回调主流程 */
async function recordCallbackLog(
  order: Order,
  url: string,
  raw: string,
  startedAt: number,
  result: LogResult,
  error: string | null,
  responseCode = 200,
): Promise<void> {
  try {
    await db.insert(order_request_logs).values({
      order_id: order.id,
      order_no: order.order_no,
      log_type: LOG_TYPE.CALLBACK,
      request_url: url,
      request_body: JSON.stringify(JSON.parse(raw), [
        "order_no",
        "trade_no",
        "amount",
        "status",
        "ptcode",
      ]),
      response_code: responseCode,
      response_body:
        result === LOG_RESULT.FAILED
          ? JSON.stringify({ code: 40001, message: error ?? "callback failed" })
          : JSON.stringify({ code: 0, message: "ok" }),
      duration_ms: Date.now() - startedAt,
      result,
      error,
    });
  } catch (err) {
    logger.error({ error: err instanceof Error ? err.name : "unknown" }, "[callback] 记录回调日志失败");
  }
}
