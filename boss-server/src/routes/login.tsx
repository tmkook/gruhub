import { Hono, type Context } from "hono";
import { auth } from "../auth";
import { cookieHeadersFrom, copySetCookie, type AuthContext } from "../middlewares/auth";
import { otpService } from "../modules/system/otp";
import { rbacService } from "../modules/rbac";
import { LoginPage, OtpLoginPage } from "../views/auth/login";
import { formValues } from "./admin/utils";
import { merchantsService } from "../modules/merchant";
export function loginRouter(scope: "admin" | "merchant") {
  const prefix = "/" + scope;
  const router = new Hono<AuthContext>();
  const title = scope === "admin" ? "管理后台登录" : "商户后台登录";
  async function finishLogin(c: Context<AuthContext>, result: Response) {
    const session = await auth.api.getSession({ headers: cookieHeadersFrom(result) });
    const user = session?.user;
    const allowed =
      user &&
      user.enabled !== false &&
      (scope === "admin"
        ? await rbacService.isStaffRole(user.role ?? "")
        : user.role === "merchant" &&
          user.merchant_id != null &&
          (await merchantsService.findById(user.merchant_id))?.enabled);
    if (!allowed)
      return c.html(
        <LoginPage action={prefix + "/login"} title={title} error="账号已停用或无访问权限" />,
        403,
      );
    const response = c.redirect(prefix, 303);
    copySetCookie(result, response);
    return response;
  }
  router.get("/login", (c) => {
    const disabled = c.req.query("error") === "disabled";
    return c.html(
      <LoginPage
        action={prefix + "/login"}
        title={title}
        error={disabled ? "该账号已停用，请联系管理员" : undefined}
      />,
    );
  });

  router.post("/login", async (c) => {
    const body = await c.req.parseBody();
    const email = String(body.email ?? "");
    const password = String(body.password ?? "");

    const signIn = await auth.api.signInEmail({
      body: { email, password },
      asResponse: true,
    });
    if (!signIn.ok) {
      return c.html(<LoginPage action={prefix + "/login"} title={title} error="邮箱或密码错误" />, 401);
    }

    const signInBody = (await signIn.json().catch(() => null)) as { twoFactorRedirect?: boolean } | null;
    if (signInBody?.twoFactorRedirect && (await otpService.isEnabled())) {
      const response = await c.html(<OtpLoginPage action={prefix + "/login/otp"} title={title} />, 200);
      copySetCookie(signIn, response);
      return response;
    }

    return finishLogin(c, signIn);
  });

  router.post("/login/otp", async (c) => {
    const code = String(formValues(await c.req.parseBody()).code ?? "").trim();

    const verify = await auth.api.verifyTOTP({
      body: { code },
      headers: c.req.raw.headers,
      asResponse: true,
    });
    if (!verify.ok) {
      const response = await c.html(
        <OtpLoginPage action={prefix + "/login/otp"} title={title} error="验证码错误或已过期" />,
        401,
      );
      copySetCookie(verify, response);
      return response;
    }

    return finishLogin(c, verify);
  });

  router.post("/logout", async (c) => {
    const signOut = await auth.api.signOut({
      headers: c.req.raw.headers,
      asResponse: true,
    });
    const response = c.redirect(prefix + "/login", 303);
    copySetCookie(signOut, response);
    return response;
  });

  return router;
}
