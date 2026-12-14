import { testOrdersRouter } from "../order/test";
import { Hono } from "hono";
import { defineMiddleware } from "hono/handler";
import { jsxRenderer } from "hono/jsx-renderer";
import { requireAuth, requireRole, type AuthContext } from "../../middlewares/auth";
import { analyticsService } from "../../modules/statistics/analytics";
import { merchantsService } from "../../modules/merchant";
import { portalService } from "../../modules/merchant/portal";
import { settingsService } from "../../modules/system/settings";
import { walletsService } from "../../modules/wallet";
import { MerchantAppsPage } from "../../views/merchant/apps";
import { BillsPage } from "../../views/shared/bills";
import { CallbacksPage } from "../../views/shared/callbacks";
import { OverviewPage } from "../../views/merchant/overview";
import { MerchantProductsPage } from "../../views/merchant/products";
import { MerchantStatsPage } from "../../views/merchant/stats";
import { SettlementsPage } from "../../views/shared/settlements";
import { WalletPage } from "../../views/merchant/wallet";
import { OrderDetailPage } from "../../views/admin/order-detail";
import { OrdersView } from "../../views/shared/orders";
import { MerchantLayout } from "../../views/layouts";
import { appUpdateSchema, firstIssue } from "../admin/schema";
import {
  errorMessage,
  errorRedirect,
  formValues,
  noticeRedirect,
  parseIpList,
  parseId,
  parseBool,
  parsePagination,
} from "../admin/utils";
import { loginRouter } from "../login";
import { profileRouter } from "../profile";
const merchantRouter = new Hono<AuthContext>();

merchantRouter.route("/", loginRouter("merchant"));
merchantRouter.use("*", requireAuth("/merchant/login"), requireRole("merchant"));
merchantRouter.use("*", requireMerchant());
merchantRouter.use(
  "*",
  jsxRenderer(({ children, title, user }, c) => {
    c.header("Cache-Control", "no-store");
    const url = new URL(c.req.url);
    return (
      <MerchantLayout title={title} user={user} path={url.pathname + url.search}>
        {children}
      </MerchantLayout>
    );
  }),
);

merchantRouter.get("/", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const [summary, wallets, recentOrders] = await Promise.all([
    analyticsService.summary(merchantId),
    walletsService.availableBalances(merchantId),
    portalService.merchantRecentOrders(merchantId, 8),
  ]);
  return c.render(<OverviewPage summary={summary} wallets={wallets} recentOrders={recentOrders} />, {
    title: "概览",
    user: c.get("user"),
  });
});

merchantRouter.route("/", profileRouter("merchant"));
merchantRouter.get("/apps", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const filters = { q: c.req.query("q")?.trim(), enabled: c.req.query("enabled") };
  const apps = await merchantsService.listApps(merchantId, {
    ...filters,
    enabled: parseBool(filters.enabled),
  });
  return c.render(
    <MerchantAppsPage
      filters={filters}
      apps={apps}
      error={c.req.query("error")}
      notice={c.req.query("notice")}
    />,
    { title: "应用管理", user: c.get("user") },
  );
});

merchantRouter.post("/apps", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const parsed = appUpdateSchema.safeParse(formValues(await c.req.parseBody()));
  if (!parsed.success) {
    return c.redirect(errorRedirect("/merchant/apps", firstIssue(parsed.error)), 303);
  }
  try {
    const app = await merchantsService.createApp({
      merchant_id: merchantId,
      app_name: parsed.data.app_name,
      notify_url: parsed.data.notify_url,
      allowed_ips: parseIpList(parsed.data.allowed_ips),
      remark: parsed.data.remark,
    });
    const apps = await merchantsService.listApps(merchantId);
    return c.render(
      <MerchantAppsPage apps={apps} secret={{ app_id: app.app_id, app_key: app.app_key }} />,
      { title: "应用管理", user: c.get("user") },
    );
  } catch (err) {
    return c.redirect(errorRedirect("/merchant/apps", errorMessage(err)), 303);
  }
});

merchantRouter.post("/apps/:id/update", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const app = await merchantsService.findApp(Number(c.req.param("id")), merchantId);
  if (!app) return c.text("Not Found", 404);
  const parsed = appUpdateSchema.safeParse(formValues(await c.req.parseBody()));
  if (!parsed.success) {
    return c.redirect(errorRedirect("/merchant/apps", firstIssue(parsed.error)), 303);
  }
  await merchantsService.updateApp(app.id, {
    app_name: parsed.data.app_name,
    notify_url: parsed.data.notify_url,
    allowed_ips: parseIpList(parsed.data.allowed_ips),
    remark: parsed.data.remark,
  });
  return c.redirect(noticeRedirect("/merchant/apps", "应用已更新"), 303);
});

merchantRouter.post("/apps/:id/reset", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const app = await merchantsService.findApp(Number(c.req.param("id")), merchantId);
  if (!app) return c.text("Not Found", 404);
  const updated = await merchantsService.resetAppKey(app.id);
  const apps = await merchantsService.listApps(merchantId);
  return c.render(
    <MerchantAppsPage apps={apps} secret={{ app_id: updated.app_id, app_key: updated.app_key }} />,
    { title: "应用管理", user: c.get("user") },
  );
});

merchantRouter.post("/apps/:id/toggle", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const app = await merchantsService.findApp(Number(c.req.param("id")), merchantId);
  if (!app) return c.text("Not Found", 404);
  const body = await c.req.parseBody();
  await merchantsService.setAppEnabled(app.id, String(body.enabled) === "true");
  return c.redirect("/merchant/apps", 303);
});

merchantRouter.get("/products", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const filters = {
    q: c.req.query("q")?.trim(),
    enabled: c.req.query("enabled"),
    direction: c.req.query("direction"),
  };
  const products = await merchantsService.listProducts(merchantId, {
    ...filters,
    enabled: parseBool(filters.enabled),
  });
  return c.render(<MerchantProductsPage filters={filters} products={products} />, {
    title: "主通道授权",
    user: c.get("user"),
  });
});

merchantRouter.get("/stats", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const [summary, series] = await Promise.all([
    analyticsService.summary(merchantId),
    analyticsService.dailySeries(30, merchantId),
  ]);
  return c.render(<MerchantStatsPage summary={summary} series={series} />, {
    title: "统计",
    user: c.get("user"),
  });
});

merchantRouter.get("/orders", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const query = c.req.query();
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

    created_from: query.created_from || undefined,
    created_to: query.created_to || undefined,
    updated_from: query.updated_from || undefined,
    updated_to: query.updated_to || undefined,
    trash: query.trash || undefined,
    pay_status: query.pay_status || undefined,
    direction: query.direction || undefined,
  };
  const { page, limit } = parsePagination(query);
  const [result, currencies] = await Promise.all([
    portalService.listOrders(
      {
        page,
        limit,
        ...filters,
        id: parseId(filters.id),
      },
      merchantId,
    ),
    settingsService.getSupportedCurrencies(),
  ]);

  const title =
    filters.direction === "payin" ? "代收订单" : filters.direction === "payout" ? "代付订单" : "订单";
  return c.render(
    <OrdersView
      result={result}
      basePath="/merchant/orders"
      breadcrumbs={[{ label: "首页", href: "/merchant" }, { label: "订单" }, { label: title }]}
      filters={filters}
      currencies={currencies}
      detailBase="/merchant/orders"
      rowActions={(order) => [{ label: "查看", href: `/merchant/orders/${order.id}` }]}
    />,
    { title, user: c.get("user") },
  );
});

merchantRouter.get("/orders/:id", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const detail = await portalService.orderDetail(Number(c.req.param("id")), merchantId);
  if (!detail) return c.text("Not Found", 404);
  return c.render(
    <OrderDetailPage
      order={detail.order}
      logs={detail.logs}
      error={c.req.query("error")}
      canOperate={false}
      merchantView
    />,
    { title: `订单 ${detail.order.order_no}`, user: c.get("user") },
  );
});

merchantRouter.get("/wallet", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const [wallets, ledgers] = await Promise.all([
    walletsService.availableBalances(merchantId),
    portalService.merchantLedgers(merchantId, 50),
  ]);
  return c.render(<WalletPage wallets={wallets} ledgers={ledgers} />, {
    title: "钱包",
    user: c.get("user"),
  });
});

merchantRouter.get("/bills", async (c) => {
  const query = c.req.query();
  const filters = {
    event_type: query.event_type?.trim() || undefined,
    merchant_no: query.merchant_no?.trim() || undefined,
    order_no: query.order_no?.trim() || undefined,
    created_from: query.created_from?.trim() || undefined,
    created_to: query.created_to?.trim() || undefined,
  };
  const result = await walletsService.listLedgers({
    ...parsePagination(query),
    ...filters,
    merchant_id: c.get("user").merchant_id as number,
  });
  return c.render(<BillsPage merchantView merchants={[]} result={result} filters={filters} />, {
    title: "账单",
    user: c.get("user"),
  });
});

merchantRouter.get("/settlements", async (c) => {
  const query = c.req.query();
  const filters = {
    settled_from: query.settled_from,
    settled_to: query.settled_to,
    settlement_status: query.settlement_status?.trim() || undefined,
    direction: query.direction?.trim() || undefined,
    currency: query.currency?.trim() || undefined,
    merchant_no: query.merchant_no?.trim() || undefined,
    order_no: query.order_no?.trim() || undefined,
    created_from: query.created_from?.trim() || undefined,
    created_to: query.created_to?.trim() || undefined,
  };
  const [result, currencies] = await Promise.all([
    portalService.listSettlements({
      ...parsePagination(query),
      ...filters,
      merchant_id: c.get("user").merchant_id as number,
    }),
    settingsService.getSupportedCurrencies(),
  ]);
  return c.render(
    <SettlementsPage
      merchantView
      merchants={[]}
      currencies={currencies}
      result={result}
      filters={filters}
    />,
    {
      title: "结算",
      user: c.get("user"),
    },
  );
});

merchantRouter.get("/callbacks", async (c) => {
  const query = c.req.query();
  const filters = {
    log_type: query.log_type?.trim() || undefined,
    result: query.result?.trim() || undefined,
    merchant_no: query.merchant_no?.trim() || undefined,
    order_no: query.order_no?.trim() || undefined,
    created_from: query.created_from?.trim() || undefined,
    created_to: query.created_to?.trim() || undefined,
  };
  const result = await portalService.listCallbackLogs({
    ...parsePagination(query),
    ...filters,
    merchant_id: c.get("user").merchant_id as number,
  });
  return c.render(<CallbacksPage merchantView result={result} filters={filters} />, {
    title: "回调通知",
    user: c.get("user"),
  });
});

/** 商户账号必须绑定 merchant_id */
function requireMerchant() {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const user = c.get("user");
    if (
      !user ||
      user.merchant_id == null ||
      !(await merchantsService.findById(user.merchant_id))?.enabled
    ) {
      return c.text("Forbidden", 403);
    }
    await next();
  });
}

merchantRouter.route("/", testOrdersRouter("merchant"));
export { merchantRouter };
