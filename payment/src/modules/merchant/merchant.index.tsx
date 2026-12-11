import { testOrdersRouter } from "../orders/test-orders.routes";
import { Hono } from "hono";
import { defineMiddleware } from "hono/handler";
import { jsxRenderer } from "hono/jsx-renderer";
import QRCode from "qrcode";
import { auth } from "../../auth";
import {
  cookieHeadersFrom,
  copySetCookie,
  requireAuth,
  requireRole,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { analyticsService } from "../../services/analytics.service";
import { merchantsService } from "../../services/merchants.service";
import { otpService } from "../../services/otp.service";
import { portalService } from "../../services/portal.service";
import { settingsService } from "../../services/settings.service";
import { walletsService } from "../../services/wallets.service";
import { LoginPage, OtpLoginPage } from "../../views/auth/login";
import { MerchantAppsPage } from "../../views/merchant/apps";
import { BillsPage } from "../../views/shared/bills";
import { CallbacksPage } from "../../views/shared/callbacks";
import { OverviewPage } from "../../views/merchant/overview";
import { MerchantProductsPage } from "../../views/merchant/products";
import { MerchantStatsPage } from "../../views/merchant/stats";
import { SettlementsPage } from "../../views/shared/settlements";
import { WalletPage } from "../../views/merchant/wallet";
import { OrderDetailPage } from "../../views/admin/order-detail";
import { ProfilePage } from "../../views/shared/profile";
import { PasswordPage } from "../../views/shared/password";
import { PreferencesPage } from "../../views/shared/preferences";
import { SecurityPage, type TotpSetup } from "../../views/shared/security";
import { OrdersView } from "../../views/shared/orders";
import { MerchantLayout } from "../../views/layouts";
import {
  appUpdateSchema,
  firstIssue,
  passwordSchema,
} from "../admin/admin.schema";
import {
  errorMessage,
  errorRedirect,
  formValues,
  noticeRedirect,
  parseIpList,
  parseId,
  parseBool,
  parsePagination,
} from "../admin/admin.utils";

const merchantRouter = new Hono<AuthContext>();

function totpActions(prefix: string) {
  return {
    enable: `${prefix}/profile/two-factor/enable`,
    disable: `${prefix}/profile/two-factor/disable`,
    verify: `${prefix}/profile/two-factor/verify`,
  };
}

/** 读取两步验证绑定初始化结果（totpURI + 备用码），生成二维码与密钥 */
async function resolveTotpSetup(
  password: string,
  headers: Headers,
): Promise<TotpSetup> {
  const result = await auth.api.enableTwoFactor({
    body: { password, method: "totp" },
    headers,
  });
  if (result.method !== "totp" || !result.totpURI) {
    throw new Error("两步验证初始化失败");
  }
  const secret = new URL(result.totpURI).searchParams.get("secret") ?? "";
  const qrDataUrl = await QRCode.toDataURL(result.totpURI, {
    width: 240,
    margin: 1,
  });
  return { qrDataUrl, secret, backupCodes: result.backupCodes };
}

merchantRouter.get("/login", (c) => {
  const disabled = c.req.query("error") === "disabled";
  return c.html(
    <LoginPage
      action="/merchant/login"
      title="商户后台登录"
      error={disabled ? "该商户已停用，请联系平台" : undefined}
    />,
  );
});

merchantRouter.post("/login", async (c) => {
  const body = await c.req.parseBody();
  const email = String(body.email ?? "");
  const password = String(body.password ?? "");

  const signIn = await auth.api.signInEmail({
    body: { email, password },
    asResponse: true,
  });
  if (!signIn.ok) {
    return c.html(
      <LoginPage action="/merchant/login" title="商户后台登录" error="邮箱或密码错误" />,
      401,
    );
  }

  const signInBody = (await signIn.json().catch(() => null)) as
    | { twoFactorRedirect?: boolean }
    | null;
  if (signInBody?.twoFactorRedirect && (await otpService.isEnabled())) {
    const response = await c.html(
      <OtpLoginPage action="/merchant/login/otp" title="商户后台登录" />,
      200,
    );
    copySetCookie(signIn, response);
    return response;
  }

  const session = await auth.api.getSession({
    headers: cookieHeadersFrom(signIn),
  });
  const merchantId = session?.user.merchant_id;
  const merchant =
    session && merchantId != null
      ? await merchantsService.findById(merchantId)
      : undefined;
  if (
    !session ||
    session.user.role !== "merchant" ||
    merchantId == null ||
    !merchant ||
    !merchant.enabled
  ) {
    return c.html(
      <LoginPage
        action="/merchant/login"
        title="商户后台登录"
        error="该账号无商户后台权限或商户已停用"
      />,
      403,
    );
  }

  const response = c.redirect("/merchant", 303);
  copySetCookie(signIn, response);
  return response;
});

merchantRouter.post("/login/otp", async (c) => {
  const code = String(formValues(await c.req.parseBody()).code ?? "").trim();

  const verify = await auth.api.verifyTOTP({
    body: { code },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!verify.ok) {
    const response = await c.html(
      <OtpLoginPage
        action="/merchant/login/otp"
        title="商户后台登录"
        error="验证码错误或已过期"
      />,
      401,
    );
    copySetCookie(verify, response);
    return response;
  }

  const session = await auth.api.getSession({
    headers: cookieHeadersFrom(verify),
  });
  const merchantId = session?.user.merchant_id;
  const merchant =
    session && merchantId != null
      ? await merchantsService.findById(merchantId)
      : undefined;
  if (
    !session ||
    session.user.role !== "merchant" ||
    merchantId == null ||
    !merchant ||
    !merchant.enabled
  ) {
    return c.html(
      <LoginPage
        action="/merchant/login"
        title="商户后台登录"
        error="该账号无商户后台权限或商户已停用"
      />,
      403,
    );
  }

  const response = c.redirect("/merchant", 303);
  copySetCookie(verify, response);
  return response;
});

merchantRouter.post("/logout", async (c) => {
  const signOut = await auth.api.signOut({
    headers: c.req.raw.headers,
    asResponse: true,
  });
  const response = c.redirect("/merchant/login", 303);
  copySetCookie(signOut, response);
  return response;
});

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
  return c.render(
    <OverviewPage summary={summary} wallets={wallets} recentOrders={recentOrders} />,
    { title: "概览", user: c.get("user") },
  );
});

merchantRouter.get("/profile", (c) =>
  c.render(
    <ProfilePage
      user={c.get("user")}
      updateAction="/merchant/profile"
      error={c.req.query("error")}
      notice={c.req.query("notice")}
    />,
    { title: "个人资料", user: c.get("user") },
  ),
);

merchantRouter.get("/profile/security", (c) => {
  const actions = totpActions("/merchant");
  return c.render(
    <SecurityPage
      totpEnabled={c.get("user").twoFactorEnabled === true}
      totpEnableAction={actions.enable}
      totpDisableAction={actions.disable}
      totpVerifyAction={actions.verify}
      error={c.req.query("error")}
      notice={c.req.query("notice")}
    />,
    { title: "安全设置", user: c.get("user") },
  );
});

merchantRouter.post("/profile", async (c) => {
  const body = formValues(await c.req.parseBody());
  const name = String(body.name ?? "").trim();
  const image = String(body.image ?? "").trim();
  const bio = String(body.bio ?? "").trim();
  if (!name || name.length > 64) {
    return c.redirect(
      errorRedirect("/merchant/profile", "昵称不能为空且不超过 64 字符"),
      303,
    );
  }
  if (bio.length > 255) {
    return c.redirect(
      errorRedirect("/merchant/profile", "简介不超过 255 字符"),
      303,
    );
  }
  try {
    await auth.api.updateUser({
      body: { name, image, bio },
      headers: c.req.raw.headers,
    });
    return c.redirect(noticeRedirect("/merchant/profile", "个人资料已更新"), 303);
  } catch (err) {
    return c.redirect(errorRedirect("/merchant/profile", errorMessage(err)), 303);
  }
});

merchantRouter.get("/profile/password", (c) =>
  c.render(
    <PasswordPage
      action="/merchant/profile/password"
      error={c.req.query("error")}
      notice={c.req.query("notice")}
    />,
    { title: "修改密码", user: c.get("user") },
  ),
);

merchantRouter.get("/profile/preferences", (c) =>
  c.render(<PreferencesPage />, { title: "偏好设置", user: c.get("user") }),
);

merchantRouter.post("/profile/two-factor/enable", async (c) => {
  const password = String(formValues(await c.req.parseBody()).password ?? "");
  if (!password) {
    return c.redirect(errorRedirect("/merchant/profile/security", "请输入当前密码"), 303);
  }
  try {
    const setup = await resolveTotpSetup(password, c.req.raw.headers);
    const actions = totpActions("/merchant");
    return c.render(
      <SecurityPage
        totpEnabled={false}
        totpEnableAction={actions.enable}
        totpDisableAction={actions.disable}
        totpVerifyAction={actions.verify}
        totpSetup={setup}
      />,
      { title: "安全设置", user: c.get("user") },
    );
  } catch (err) {
    return c.redirect(errorRedirect("/merchant/profile/security", errorMessage(err)), 303);
  }
});

merchantRouter.post("/profile/two-factor/verify", async (c) => {
  const code = String(formValues(await c.req.parseBody()).code ?? "").trim();
  const verify = await auth.api.verifyTOTP({
    body: { code },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!verify.ok) {
    return c.redirect(
      errorRedirect("/merchant/profile/security", "验证码错误或已过期，请重新扫码绑定"),
      303,
    );
  }
  await otpService.syncUser(c.get("user").id);
  const response = c.redirect(
    noticeRedirect("/merchant/profile/security", "两步验证已启用"),
    303,
  );
  copySetCookie(verify, response);
  return response;
});

merchantRouter.post("/profile/two-factor/disable", async (c) => {
  const password = String(formValues(await c.req.parseBody()).password ?? "");
  if (!password) {
    return c.redirect(errorRedirect("/merchant/profile/security", "请输入当前密码"), 303);
  }
  const disable = await auth.api.disableTwoFactor({
    body: { password },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!disable.ok) {
    return c.redirect(errorRedirect("/merchant/profile/security", "当前密码错误"), 303);
  }
  const response = c.redirect(
    noticeRedirect("/merchant/profile/security", "两步验证已关闭"),
    303,
  );
  copySetCookie(disable, response);
  return response;
});

merchantRouter.post("/profile/password", async (c) => {
  const parsed = passwordSchema.safeParse(formValues(await c.req.parseBody()));
  if (!parsed.success) {
    return c.redirect(
      errorRedirect("/merchant/profile/password", firstIssue(parsed.error)),
      303,
    );
  }
  if (parsed.data.new_password !== parsed.data.confirm_password) {
    return c.redirect(
      errorRedirect("/merchant/profile/password", "两次输入的新密码不一致"),
      303,
    );
  }
  const change = await auth.api.changePassword({
    body: {
      currentPassword: parsed.data.current_password,
      newPassword: parsed.data.new_password,
      revokeOtherSessions: true,
    },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!change.ok) {
    return c.redirect(
      errorRedirect("/merchant/profile/password", "当前密码错误"),
      303,
    );
  }
  const response = c.redirect(
    noticeRedirect("/merchant/profile/password", "密码已修改"),
    303,
  );
  copySetCookie(change, response);
  return response;
});

merchantRouter.get("/apps", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const filters = { q: c.req.query("q")?.trim(), enabled: c.req.query("enabled"), };
  const apps = await merchantsService.listApps(merchantId, { ...filters, enabled: parseBool(filters.enabled) });
  return c.render(
    <MerchantAppsPage filters={filters}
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
    return c.redirect(
      errorRedirect("/merchant/apps", firstIssue(parsed.error)),
      303,
    );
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
      <MerchantAppsPage
        apps={apps}
        secret={{ app_id: app.app_id, app_key: app.app_key }}
      />,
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
    return c.redirect(
      errorRedirect("/merchant/apps", firstIssue(parsed.error)),
      303,
    );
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
    <MerchantAppsPage
      apps={apps}
      secret={{ app_id: updated.app_id, app_key: updated.app_key }}
    />,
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
  const filters = { q: c.req.query("q")?.trim(), enabled: c.req.query("enabled"), direction: c.req.query("direction"), };
  const products = await merchantsService.listProducts(merchantId, { ...filters, enabled: parseBool(filters.enabled) });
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
    filters.direction === "payin"
      ? "代收订单"
      : filters.direction === "payout"
        ? "代付订单"
        : "订单";
  return c.render(
    <OrdersView
      result={result}
      basePath="/merchant/orders"
      breadcrumbs={[
        { label: "首页", href: "/merchant" },
        { label: "订单" },
        { label: title },
      ]}
      filters={filters}
      currencies={currencies}
      detailBase="/merchant/orders"
      rowActions={(order) => [
        { label: "查看", href: `/merchant/orders/${order.id}` },
      ]}
    />,
    { title, user: c.get("user") },
  );
});

merchantRouter.get("/orders/:id", async (c) => {
  const merchantId = c.get("user").merchant_id as number;
  const detail = await portalService.orderDetail(
    Number(c.req.param("id")),
    merchantId,
  );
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
    title: "账单", user: c.get("user"),
  });
});

merchantRouter.get("/settlements", async (c) => {
  const query = c.req.query();
  const filters = {
      settled_from: query.settled_from, settled_to: query.settled_to,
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
    title: "结算", user: c.get("user"),
  });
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
    title: "回调通知", user: c.get("user"),
  });
});

/** 商户账号必须绑定 merchant_id */
function requireMerchant() {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const user = c.get("user");
    if (!user || user.merchant_id == null) {
      return c.text("Forbidden", 403);
    }
    await next();
  });
}

merchantRouter.route("/", testOrdersRouter("merchant"));
export { merchantRouter };
