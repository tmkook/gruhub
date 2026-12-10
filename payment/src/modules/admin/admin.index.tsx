import { testOrdersRouter } from "../orders/test-orders.routes";
import { Hono } from "hono";
import { jsxRenderer } from "hono/jsx-renderer";
import QRCode from "qrcode";
import { auth } from "../../auth";
import {
  cookieHeadersFrom,
  copySetCookie,
  requireAuth,
  requireStaff,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { analyticsService } from "../../services/analytics.service";
import { healthService } from "../../services/health.service";
import { otpService } from "../../services/otp.service";
import { rbacService } from "../../services/rbac.service";
import { LoginPage, OtpLoginPage } from "../../views/auth/login";
import { DashboardPage } from "../../views/admin/dashboard";
import { ProfilePage } from "../../views/shared/profile";
import { PasswordPage } from "../../views/shared/password";
import { PreferencesPage } from "../../views/shared/preferences";
import { SecurityPage, type TotpSetup } from "../../views/shared/security";
import { adminMenusService } from "../../services/admin-menus.service";
import { AdminLayout } from "../../views/layouts";
import { passwordSchema, firstIssue } from "./admin.schema";
import { errorMessage, errorRedirect, formValues, noticeRedirect } from "./admin.utils";
import { catalogRouter } from "./catalog.routes";
import { dashboardRouter } from "./dashboard.routes";
import { merchantsRouter } from "./merchants.routes";
import { ordersAdminRouter } from "./orders.routes";
import { upstreamRouter } from "./upstream.routes";
import { systemRouter } from "./system.routes";

const adminRouter = new Hono<AuthContext>();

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

adminRouter.get("/login", (c) => {
  const disabled = c.req.query("error") === "disabled";
  return c.html(
    <LoginPage
      action="/admin/login"
      title="管理后台登录"
      error={disabled ? "该账号已停用，请联系管理员" : undefined}
    />,
  );
});

adminRouter.post("/login", async (c) => {
  const body = await c.req.parseBody();
  const email = String(body.email ?? "");
  const password = String(body.password ?? "");

  const signIn = await auth.api.signInEmail({
    body: { email, password },
    asResponse: true,
  });
  if (!signIn.ok) {
    return c.html(
      <LoginPage action="/admin/login" title="管理后台登录" error="邮箱或密码错误" />,
      401,
    );
  }

  const signInBody = (await signIn.json().catch(() => null)) as
    | { twoFactorRedirect?: boolean }
    | null;
  if (signInBody?.twoFactorRedirect && (await otpService.isEnabled())) {
    const response = await c.html(
      <OtpLoginPage action="/admin/login/otp" title="管理后台登录" />,
      200,
    );
    copySetCookie(signIn, response);
    return response;
  }

  const session = await auth.api.getSession({
    headers: cookieHeadersFrom(signIn),
  });
  if (
    !session ||
    session.user.enabled === false ||
    !(await rbacService.isStaffRole(session.user.role ?? ""))
  ) {
    return c.html(
      <LoginPage
        action="/admin/login"
        title="管理后台登录"
        error="该账号无管理后台权限或已停用"
      />,
      403,
    );
  }

  const response = c.redirect("/admin", 303);
  copySetCookie(signIn, response);
  return response;
});

adminRouter.post("/login/otp", async (c) => {
  const code = String(formValues(await c.req.parseBody()).code ?? "").trim();

  const verify = await auth.api.verifyTOTP({
    body: { code },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!verify.ok) {
    const response = await c.html(
      <OtpLoginPage
        action="/admin/login/otp"
        title="管理后台登录"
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
  if (
    !session ||
    session.user.enabled === false ||
    !(await rbacService.isStaffRole(session.user.role ?? ""))
  ) {
    return c.html(
      <LoginPage
        action="/admin/login"
        title="管理后台登录"
        error="该账号无管理后台权限或已停用"
      />,
      403,
    );
  }

  const response = c.redirect("/admin", 303);
  copySetCookie(verify, response);
  return response;
});

adminRouter.post("/logout", async (c) => {
  const signOut = await auth.api.signOut({
    headers: c.req.raw.headers,
    asResponse: true,
  });
  const response = c.redirect("/admin/login", 303);
  copySetCookie(signOut, response);
  return response;
});

adminRouter.use("*", requireAuth("/admin/login"), requireStaff());
adminRouter.use(
  "*",
  jsxRenderer(async ({ children, title, user }, c) => {
    c.header("Cache-Control", "no-store");
    const url = new URL(c.req.url);
    return (
      <AdminLayout
        title={title}
        user={user}
        permissions={c.get("permissions") ?? []}
        menus={await adminMenusService.list()}
        path={url.pathname + url.search}
      >
        {children}
      </AdminLayout>
    );
  }),
);

adminRouter.get("/", async (c) => {
  const [health, summary] = await Promise.all([
    healthService.snapshot(),
    analyticsService.summary(),
  ]);
  return c.render(
    <DashboardPage
      user={c.get("user")}
      health={health}
      summary={summary}
      now={new Date()}
    />,
    { title: "主页", user: c.get("user") },
  );
});

adminRouter.get("/profile", (c) =>
  c.render(
    <ProfilePage
      user={c.get("user")}
      updateAction="/admin/profile"
      error={c.req.query("error")}
      notice={c.req.query("notice")}
    />,
    { title: "个人资料", user: c.get("user") },
  ),
);

adminRouter.get("/profile/security", (c) => {
  const actions = totpActions("/admin");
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

adminRouter.post("/profile", async (c) => {
  const body = formValues(await c.req.parseBody());
  const name = String(body.name ?? "").trim();
  const image = String(body.image ?? "").trim();
  const bio = String(body.bio ?? "").trim();
  if (!name || name.length > 64) {
    return c.redirect(
      errorRedirect("/admin/profile", "昵称不能为空且不超过 64 字符"),
      303,
    );
  }
  if (bio.length > 255) {
    return c.redirect(errorRedirect("/admin/profile", "简介不超过 255 字符"), 303);
  }
  try {
    await auth.api.updateUser({
      body: { name, image, bio },
      headers: c.req.raw.headers,
    });
    return c.redirect(noticeRedirect("/admin/profile", "个人资料已更新"), 303);
  } catch (err) {
    return c.redirect(errorRedirect("/admin/profile", errorMessage(err)), 303);
  }
});

adminRouter.get("/profile/password", (c) =>
  c.render(
    <PasswordPage
      action="/admin/profile/password"
      error={c.req.query("error")}
      notice={c.req.query("notice")}
    />,
    { title: "修改密码", user: c.get("user") },
  ),
);

adminRouter.get("/profile/preferences", (c) =>
  c.render(<PreferencesPage />, { title: "偏好设置", user: c.get("user") }),
);

adminRouter.post("/profile/two-factor/enable", async (c) => {
  const password = String(formValues(await c.req.parseBody()).password ?? "");
  if (!password) {
    return c.redirect(errorRedirect("/admin/profile/security", "请输入当前密码"), 303);
  }
  try {
    const setup = await resolveTotpSetup(password, c.req.raw.headers);
    const actions = totpActions("/admin");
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
    return c.redirect(errorRedirect("/admin/profile/security", errorMessage(err)), 303);
  }
});

adminRouter.post("/profile/two-factor/verify", async (c) => {
  const code = String(formValues(await c.req.parseBody()).code ?? "").trim();
  const verify = await auth.api.verifyTOTP({
    body: { code },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!verify.ok) {
    return c.redirect(
      errorRedirect("/admin/profile/security", "验证码错误或已过期，请重新扫码绑定"),
      303,
    );
  }
  await otpService.syncUser(c.get("user").id);
  const response = c.redirect(noticeRedirect("/admin/profile/security", "两步验证已启用"), 303);
  copySetCookie(verify, response);
  return response;
});

adminRouter.post("/profile/two-factor/disable", async (c) => {
  const password = String(formValues(await c.req.parseBody()).password ?? "");
  if (!password) {
    return c.redirect(errorRedirect("/admin/profile/security", "请输入当前密码"), 303);
  }
  const disable = await auth.api.disableTwoFactor({
    body: { password },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!disable.ok) {
    return c.redirect(errorRedirect("/admin/profile/security", "当前密码错误"), 303);
  }
  const response = c.redirect(noticeRedirect("/admin/profile/security", "两步验证已关闭"), 303);
  copySetCookie(disable, response);
  return response;
});

adminRouter.post("/profile/password", async (c) => {
  const body: Record<string, string> = {};
  for (const [key, value] of Object.entries(await c.req.parseBody())) {
    if (typeof value === "string") body[key] = value;
  }
  const parsed = passwordSchema.safeParse(body);
  if (!parsed.success) {
    return c.redirect(
      errorRedirect("/admin/profile/password", firstIssue(parsed.error)),
      303,
    );
  }
  if (parsed.data.new_password !== parsed.data.confirm_password) {
    return c.redirect(
      errorRedirect("/admin/profile/password", "两次输入的新密码不一致"),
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
      errorRedirect("/admin/profile/password", "当前密码错误"),
      303,
    );
  }
  const response = c.redirect(
    noticeRedirect("/admin/profile/password", "密码已修改"),
    303,
  );
  copySetCookie(change, response);
  return response;
});

adminRouter.route("/", testOrdersRouter("admin"));
adminRouter.route("/", systemRouter);
adminRouter.route("/", upstreamRouter);
adminRouter.route("/", dashboardRouter);
adminRouter.route("/", merchantsRouter);
adminRouter.route("/", catalogRouter);
adminRouter.route("/", ordersAdminRouter);

export { adminRouter };
