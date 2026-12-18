import type { Order } from "#database/schema";
import { Hono, type Context } from "hono";
import {
  hasPermission,
  requireAnyPermission,
  requirePermission,
  type AuthContext,
} from "../../middlewares/auth";
import { merchantsService } from "../../modules/merchant";
import { gatewayService } from "../../modules/gateway";
import { settlementService } from "../../modules/settlement";
import { notifyService } from "../../modules/notify";
import { portalService } from "../../modules/merchant/portal";
import { settingsService } from "../../modules/system/settings";
import { OrderStateError, ordersService } from "../../modules/order";
import { CallbacksPage } from "../../views/shared/callbacks";
import { OrderDetailPage } from "../../views/admin/order-detail";
import { SettlementsPage } from "../../views/shared/settlements";
import { OrdersView } from "../../views/shared/orders";
import type { RowActionItem } from "../../views/shared/ui";
import {
  errorMessage,
  errorRedirect,
  noticeRedirect,
  parseId,
  parsePagination,
} from "./utils";

export const ordersAdminRouter = new Hono<AuthContext>();

ordersAdminRouter.get(
  "/orders",
  requireAnyPermission(["order.payin.view", "order.payout.view"]),
  async (c) => {
    const query = c.req.query();
    let direction = query.direction || undefined;
    const canPayin = hasPermission(c, "order.payin.view");
    const canPayout = hasPermission(c, "order.payout.view");
    if (direction === "payin" && !canPayin) return c.text("Forbidden", 403);
    if (direction === "payout" && !canPayout) return c.text("Forbidden", 403);
    if (!direction) {
      if (!canPayin) direction = "payout";
      else if (!canPayout) direction = "payin";
    }

    const filters = {
      id: query.id || undefined,
      paid_from: query.paid_from,
      paid_to: query.paid_to,
      amount: query.amount?.trim() || undefined,
      order_no: query.order_no?.trim() || undefined,
      merchant_no: query.merchant_no?.trim() || undefined,
      app_id: query.app_id?.trim() || undefined,
      product_code: query.product_code?.trim() || undefined,
      currency: query.currency?.trim() || undefined,
      settlement_status: query.settlement_status?.trim() || undefined,
      notify_status: query.notify_status?.trim() || undefined,
      merchant_id: query.merchant_id?.trim() || undefined,
      channel_id: query.channel_id?.trim() || undefined,
      gateway_id: query.gateway_id?.trim() || undefined,
      gateway_no: query.gateway_no?.trim() || undefined,
      created_from: query.created_from || undefined,
      created_to: query.created_to || undefined,
      updated_from: query.updated_from || undefined,
      updated_to: query.updated_to || undefined,
      trash: query.trash || undefined,
      pay_status: query.pay_status || undefined,
      direction,
    };
    const { page, limit } = parsePagination(query);
    const [result, currencies, merchants, channels, gateways] = await Promise.all([
      portalService.listOrders({
        page,
        limit,
        ...filters,
        id: parseId(filters.id),
        merchant_id: parseId(filters.merchant_id),
        channel_id: parseId(filters.channel_id),
        gateway_id: parseId(filters.gateway_id),
      }),
      settingsService.getSupportedCurrencies(),
      merchantsService.options(),
      gatewayService.listChannelOptions(),
      gatewayService.listGatewayOptions(),
    ]);
    const title =
      direction === "payin" ? "代收订单" : direction === "payout" ? "代付订单" : "订单";

    return c.render(
      <OrdersView
        result={result}
        basePath="/admin/orders"
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "订单" },
          { label: title },
        ]}
        filters={filters}
        currencies={currencies}
        merchants={merchants}
        channels={channels}
        gateways={gateways}
        showMerchant
        detailBase="/admin/orders"
        rowActions={(order) => adminOrderActions(c, order)}
      />,
      { title, user: c.get("user") },
    );
  },
);

ordersAdminRouter.get(
  "/orders/:id",
  requireAnyPermission(["order.payin.view", "order.payout.view"]),
  async (c) => {
    const detail = await portalService.orderDetail(Number(c.req.param("id")));
    if (!detail) return c.text("Not Found", 404);
    const code =
      detail.order.direction === "payin" ? "order.payin.view" : "order.payout.view";
    if (!hasPermission(c, code)) return c.text("Forbidden", 403);
    return c.render(
      <OrderDetailPage
        order={detail.order}
        canClose={ordersService.canClose(detail.order)}
        canConfirmPayin={ordersService.canConfirmPayin(detail.order)}
        notice={c.req.query("notice")}
        logs={detail.logs}
        error={c.req.query("error")}
        canOperate={hasPermission(
          c,
          detail.order.direction === "payin"
            ? "order.payin.operate"
            : "order.payout.operate",
        )}
      />,
      { title: `订单 ${detail.order.order_no}`, user: c.get("user") },
    );
  },
);

ordersAdminRouter.post("/orders/:id/sync", requirePermission("order.payin.operate"), async (c) => {
  const id = Number(c.req.param("id"));
  const path = `/admin/orders/${id}`;
  try {
    const updated = await ordersService.syncPayment(id, c.get("user").id);
    return c.redirect(noticeRedirect(path, updated ? "网关订单状态已同步" : "本次查单未改变订单状态"), 303);
  } catch {
    return c.redirect(errorRedirect(path, "网关查单未确认，请核对上游状态和金额"), 303);
  }
});

ordersAdminRouter.post(
  "/orders/:id/reverse",
  requireAnyPermission(["order.payin.operate", "order.payout.operate"]),
  async (c) => {
    return operateOrder(c, "reverse");
  },
);

ordersAdminRouter.post(
  "/orders/:id/close",
  requireAnyPermission(["order.payin.operate", "order.payout.operate"]),
  async (c) => {
    return operateOrder(c, "close");
  },
);

ordersAdminRouter.post(
  "/orders/:id/retry",
  requireAnyPermission(["order.payin.operate", "order.payout.operate"]),
  async (c) => {
    return operateOrder(c, "retry");
  },
);

async function operateOrder(
  c: Context<AuthContext>,
  action: "reverse" | "close" | "retry",
) {
  const id = Number(c.req.param("id"));
  const detail = await portalService.orderDetail(id);
  if (!detail) return c.text("Not Found", 404);
  const code =
    detail.order.direction === "payin"
      ? "order.payin.operate"
      : "order.payout.operate";
  if (!hasPermission(c, code)) return c.text("Forbidden", 403);
  try {
    if (action === "reverse") {
      const body = await c.req.parseBody();
      const field = (key: string) => typeof body[key] === "string" ? body[key].trim() : "";
      await ordersService.reverse(id, {
        operatorId: c.get("user").id,
        expectedSettlement: field("expected_settlement"),
        orderNo: field("order_no"),
        expectedStatus: field("expected_status"),
        amount: field("amount"),
        tradeNo: field("trade_no"),
        reason: field("reason"),
      });
    } else if (action === "close") await ordersService.close(id);
    else await ordersService.retryReturned(id);
    return c.redirect(
      noticeRedirect(
        `/admin/orders/${id}`,
        action === "reverse"
          ? detail.order.pay_status === "paid"
            ? "已冲正并撤销支付，请核对结算流水。"
            : "已冲正补记支付，待人工回调。请核对商户后发送。"
          : action === "close"
            ? "订单关闭流程已处理"
            : "订单已重新提交网关",
      ),
      303,
    );
  } catch (err) {
    if (err instanceof OrderStateError) {
      return c.redirect(
        errorRedirect(`/admin/orders/${id}`, err.message),
        303,
      );
    }
    return c.redirect(errorRedirect(`/admin/orders/${id}`, errorMessage(err)), 303);
  }
}

ordersAdminRouter.get(
  "/settlements",
  requirePermission("order.settlement.view"),
  async (c) => {
    const query = c.req.query();
    const filters = {
      settled_from: query.settled_from, settled_to: query.settled_to,
      merchant_no: c.req.query("merchant_no")?.trim() || undefined,
      order_no: c.req.query("order_no")?.trim() || undefined,
      merchant_id: query.merchant_id || undefined,
      settlement_status: query.settlement_status || undefined,
      direction: query.direction || undefined,
      currency: query.currency || undefined,
      created_from: query.created_from || undefined,
      created_to: query.created_to || undefined,
    };
    const { page, limit } = parsePagination(query);
    const [result, merchants, currencies] = await Promise.all([
      portalService.listSettlements({
        page,
        limit,
        merchant_id: parseId(filters.merchant_id),
        merchant_no: filters.merchant_no,
        order_no: filters.order_no,
        settlement_status: filters.settlement_status,
        settled_from: filters.settled_from, settled_to: filters.settled_to,
        direction: filters.direction,
        currency: filters.currency,
        created_from: filters.created_from,
        created_to: filters.created_to,
      }),
      merchantsService.options(),
      settingsService.getSupportedCurrencies(),
    ]);
    return c.render(
      <SettlementsPage
        canRetry={hasPermission(c, "order.settlement.operate")}
        result={result}
        merchants={merchants}
        currencies={currencies}
        filters={filters}
        error={c.req.query("error")}
      />,
      { title: "结算管理", user: c.get("user") },
    );
  },
);

ordersAdminRouter.post(
  "/settlements/:id/retry",
  requirePermission("order.settlement.operate"),
  async (c) => {
    const id = parseId(c.req.param("id"));
    if (!id || !(await settlementService.retry(id))) {
      return c.redirect(errorRedirect("/admin/settlements", "该订单当前不能重试结算"), 303);
    }
    return c.redirect(noticeRedirect("/admin/settlements", "已重新排队结算"), 303);
  },
);

ordersAdminRouter.get(
  "/callbacks",
  requirePermission("order.callback.view"),
  async (c) => {
    const query = c.req.query();
    const filters = {
      log_type: query.log_type || undefined,
      result: query.result || undefined,
      merchant_no: query.merchant_no?.trim() || undefined,
      order_no: query.order_no || undefined,
      created_from: query.created_from || undefined,
      created_to: query.created_to || undefined,
    };
    const { page, limit } = parsePagination(query);
    const result = await portalService.listCallbackLogs({
      page,
      limit,
      log_type: filters.log_type,
      result: filters.result,
      merchant_no: filters.merchant_no,
      order_no: filters.order_no,
      created_from: filters.created_from,
      created_to: filters.created_to,
    });
    return c.render(
      <CallbacksPage
        result={result}
        filters={filters}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canRetry={hasPermission(c, "order.callback.operate")}
      />,
      { title: "回调管理", user: c.get("user") },
    );
  },
);

ordersAdminRouter.post(
  "/callbacks/manual",
  requirePermission("order.callback.view"),
  requirePermission("order.callback.operate"),
  async (c) => {
    const fields = await c.req.parseBody();
    const orderNo = typeof fields.order_no === "string" ? fields.order_no.trim() : "";
    const status = fields.status;
    const path = "/admin/callbacks";
    if (!orderNo || orderNo.length > 64 || (status !== "paid" && status !== "closed"))
      return c.redirect(errorRedirect(path, "请填写平台订单号并选择有效的回调状态"), 303);
    const result = await notifyService.notify({ orderNo, status, operatorId: c.get("user").id });
    const href = path + "?" + new URLSearchParams({ order_no: orderNo, log_type: "notify" });
    return c.redirect(result.ok
      ? noticeRedirect(href, `商户已接收回调（HTTP ${result.status}）`)
      : errorRedirect(href, result.error ?? "发送失败，请查看通知日志"), 303);
  },
);

ordersAdminRouter.post(
  "/callbacks/:id/retry",
  requirePermission("order.callback.operate"),
  async (c) => {
    const log=await notifyService.getLog(Number(c.req.param("id")));
    if (!log) {
      return c.redirect(errorRedirect("/admin/callbacks", "日志不存在"), 303);
    }
    if (log.log_type !== "notify") {
      return c.redirect(
        errorRedirect("/admin/callbacks", "仅商户通知支持重试"),
        303,
      );
    }
    const result = await notifyService.notify(log.order_id);
    return c.redirect(
      result.ok
        ? noticeRedirect("/admin/callbacks", "通知重试成功")
        : errorRedirect("/admin/callbacks", result.error ?? "通知重试失败"),
      303,
    );
  },
);

function adminOrderActions(
  c: { get: (key: "permissions") => string[] | undefined },
  order: Order & { canSyncPayment?: boolean },
): RowActionItem[] {
  const items: RowActionItem[] = [];
  const operateCode =
    order.direction === "payin" ? "order.payin.operate" : "order.payout.operate";
  if (hasPermission(c, operateCode)) {
    if (order.canSyncPayment && ["processing", "expired", "paid"].includes(order.pay_status)) {
      items.push({
        label: "查单同步",
        action: `/admin/orders/${order.id}/sync`,
        confirm: "确认查询网关并同步支付或撤单状态？",
      });
    }
    if (order.pay_status === "paid" || ordersService.canConfirmPayin(order)) {
      items.push({
        label: "冲正",
        href: `/admin/orders/${order.id}#correction`,
      });
    }
    if (ordersService.canClose(order)) {
      items.push({
        label: "关闭",
        action: `/admin/orders/${order.id}/close`,
        confirm: "确认在平台关闭订单并通知商户？",
      });
    }
    if (order.pay_status === "returned") {
      items.push({
        label: "重试",
        action: `/admin/orders/${order.id}/retry`,
        confirm: "确定重新路由并提交该退单订单？",
      });
    }
  }
  items.push({
    label: "查看",
    href: `/admin/orders/${order.id}`,
    divider: items.length > 0,
  });
  return items;
}
