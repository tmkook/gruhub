import { isIpAllowed } from "#library/ip-allowlist";
import { IpNotAllowedError } from "#library/errors";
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
import { adapterDefinition } from "../../adapters/registry";
import type { AdapterDefinition, QueryResult } from "../../adapters/types";
import { CallbackOrderNotFoundError, CallbackPayloadError } from "./errors";
import { findOrder } from "./lookup";
import { applyResult, reverse } from "./transition";

/** 回调可驱动的目标状态 */
const CALLBACK_TARGET_STATUS = new Set<string>([
  PAY_STATUS.PAID,
  PAY_STATUS.FAILED,
  PAY_STATUS.RETURNED,
  PAY_STATUS.REVERSED,
]);

export async function handleCallback(
  raw: string,
  headers: Record<string, string>,
  meta: { url: string; adapter: AdapterDefinition; ip: string },
): Promise<{ order: Order; duplicate: boolean }> {
  const startedAt = Date.now();
  const { adapter, url } = meta;
  let inspected;
  try {
    inspected = adapter.callback.inspect(raw);
  } catch {
    throw new CallbackPayloadError("回调报文格式错误");
  }
  const { orderNo, log } = inspected;
  if (typeof orderNo !== "string" || !orderNo) throw new CallbackPayloadError("缺少网关请求号");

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

  if (gateway.adapter_uri !== adapter.uri) throw new CallbackPayloadError("网关回调入口不匹配");
  if (gateway.allowed_ips?.length && (!meta.ip || !isIpAllowed(meta.ip, gateway.allowed_ips)))
    throw new IpNotAllowedError();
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
      (order.pay_status !== PAY_STATUS.PROCESSING && order.pay_status !== PAY_STATUS.EXPIRED &&
        !(event.status === "reversed" && order.pay_status === "paid" && order.direction === "payin"))
    ) {
      await recordCallbackLog(order, url, log, startedAt, LOG_RESULT.DUPLICATE, null, adapter);
      return { order, duplicate: true };
    }

    let result: QueryResult;
    if (event.status === "paid" || event.status === "reversed") {
      result = await routingService.queryGateway(gateway, event.orderNo);
      if (
        result.status !== event.status ||
        result.gatewayNo !== event.gatewayNo ||
        result.amount !== order.amount
      )
        throw new CallbackPayloadError("网关查单未确认交易");
    } else if (event.status === "failed" || event.status === "returned") {
      result = { ...event, status: event.status };
    } else throw new CallbackPayloadError("回调状态不允许");
    const updated = await applyVerified(order, result, adapter.uri);
    const settled = updated ?? (await findOrder(order.id));
    const duplicate = !updated;
    await recordCallbackLog(
      order,
      url,
      log,
      startedAt,
      duplicate ? LOG_RESULT.DUPLICATE : LOG_RESULT.SUCCESS,
      null,
      adapter,
    );

    return { order: settled, duplicate };
  } catch (err) {
    await recordCallbackLog(
      order,
      url,
      log,
      startedAt,
      LOG_RESULT.FAILED,
      err instanceof Error ? err.name : "unknown",
      adapter,
      400,
    );
    throw err;
  }
}

async function applyVerified(order: Order, result: QueryResult, operatorId: string) {
  if (result.status === "reversed" && order.pay_status === "paid") {
    return reverse(order.id, {
      operatorId, orderNo: order.order_no, expectedStatus: order.pay_status,
      expectedSettlement: order.settlement_status, amount: String(order.amount),
      tradeNo: order.gateway_no ?? "", reason: "网关查单确认撤单",
    });
  }
  const updated = await applyResult(order, result);
  if (!updated && result.status === "reversed" && (await findOrder(order.id)).pay_status === "paid")
    throw new CallbackPayloadError("支付状态已变化，请重新核验撤单");
  return updated;
}

export async function syncPayment(id: number, operatorId: string) {
  const order = await findOrder(id);
  if (!order.gateway_id) throw new CallbackPayloadError("订单未关联网关");
  const [gateway] = await db.select().from(gateways).where(eq(gateways.id, order.gateway_id));
  if (!gateway) throw new CallbackPayloadError("网关不存在");
  if (order.direction !== "payin" || !order.gateway_request_no || !adapterDefinition(gateway.adapter_uri)?.manualSync)
    throw new CallbackPayloadError("不支持主动同步该订单");
  const result = await routingService.queryGateway(gateway, order.gateway_request_no);
  if (result.amount !== order.amount || (result.gatewayNo && order.gateway_no && result.gatewayNo !== order.gateway_no))
    throw new CallbackPayloadError("网关查单金额或交易号不匹配");
  if (result.status !== "paid" && result.status !== "reversed") return;
  return applyVerified(order, result, operatorId);
}

/** 回调日志：append-only，写失败不影响回调主流程 */
async function recordCallbackLog(
  order: Order,
  url: string,
  log: Record<string, unknown>,
  startedAt: number,
  result: LogResult,
  error: string | null,
  adapter: AdapterDefinition,
  responseCode = 200,
): Promise<void> {
  try {
    const ack = adapter.callback.acknowledge(result === LOG_RESULT.DUPLICATE);
    await db.insert(order_request_logs).values({
      order_id: order.id,
      order_no: order.order_no,
      log_type: LOG_TYPE.CALLBACK,
      request_url: url,
      request_body: JSON.stringify(log),
      response_code: responseCode,
      response_body:
        result === LOG_RESULT.FAILED
          ? JSON.stringify({ code: 40001, message: error ?? "callback failed" })
          : typeof ack === "string" ? ack : JSON.stringify(ack),
      duration_ms: Date.now() - startedAt,
      result,
      error,
    });
  } catch (err) {
    logger.error({ error: err instanceof Error ? err.name : "unknown" }, "[callback] 记录回调日志失败");
  }
}
