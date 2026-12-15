import { Hono } from "hono";
import { auth } from "../auth";
import { copySetCookie, type AuthContext } from "../middlewares/auth";
import { otpService } from "../modules/system/otp";
import { ProfilePage } from "../views/shared/profile";
import { PasswordPage } from "../views/shared/password";
import { PreferencesPage } from "../views/shared/preferences";
import { SecurityPage, type TotpSetup } from "../views/shared/security";
import { passwordSchema, firstIssue } from "./admin/schema";
import { errorMessage, errorRedirect, formValues, noticeRedirect } from "./admin/utils";
import QRCode from "qrcode";
export function profileRouter(scope: "admin" | "merchant") {
  const prefix = "/" + scope;
  const router = new Hono<AuthContext>();
  const documents = ["merchant-docking.md", "merchant-guide.md"];
  if (scope === "admin") documents.push("manager-guide.md");
  for (const name of documents) {
    router.get("/profile/docs/" + name, async (c) => {
      const file = Bun.file(new URL("../../" + name, import.meta.url));
      if (!(await file.exists())) return c.notFound();
      return new Response(file, {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${name}"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    });
  }

  function totpActions(prefix: string) {
    return {
      enable: `${prefix}/profile/two-factor/enable`,
      disable: `${prefix}/profile/two-factor/disable`,
      verify: `${prefix}/profile/two-factor/verify`,
    };
  }

  /** 读取两步验证绑定初始化结果（totpURI + 备用码），生成二维码与密钥 */
  async function resolveTotpSetup(password: string, headers: Headers): Promise<TotpSetup> {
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

  router.get("/profile", (c) =>
    c.render(
      <ProfilePage
        user={c.get("user")}
        updateAction={prefix + "/profile"}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
      />,
      { title: "个人资料", user: c.get("user") },
    ),
  );

  router.get("/profile/security", (c) => {
    const actions = totpActions(prefix);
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

  router.post("/profile", async (c) => {
    const body = formValues(await c.req.parseBody());
    const name = String(body.name ?? "").trim();
    const image = String(body.image ?? "").trim();
    const bio = String(body.bio ?? "").trim();
    if (!name || name.length > 64) {
      return c.redirect(errorRedirect(prefix + "/profile", "昵称不能为空且不超过 64 字符"), 303);
    }
    if (bio.length > 255) {
      return c.redirect(errorRedirect(prefix + "/profile", "简介不超过 255 字符"), 303);
    }
    try {
      await auth.api.updateUser({
        body: { name, image, bio },
        headers: c.req.raw.headers,
      });
      return c.redirect(noticeRedirect(prefix + "/profile", "个人资料已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect(prefix + "/profile", errorMessage(err)), 303);
    }
  });

  router.get("/profile/password", (c) =>
    c.render(
      <PasswordPage
        action={prefix + "/profile/password"}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
      />,
      { title: "修改密码", user: c.get("user") },
    ),
  );

  router.get("/profile/preferences", (c) =>
    c.render(<PreferencesPage />, { title: "偏好设置", user: c.get("user") }),
  );

  router.post("/profile/two-factor/enable", async (c) => {
    const password = String(formValues(await c.req.parseBody()).password ?? "");
    if (!password) {
      return c.redirect(errorRedirect(prefix + "/profile/security", "请输入当前密码"), 303);
    }
    try {
      const setup = await resolveTotpSetup(password, c.req.raw.headers);
      const actions = totpActions(prefix);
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
      return c.redirect(errorRedirect(prefix + "/profile/security", errorMessage(err)), 303);
    }
  });

  router.post("/profile/two-factor/verify", async (c) => {
    const code = String(formValues(await c.req.parseBody()).code ?? "").trim();
    const verify = await auth.api.verifyTOTP({
      body: { code },
      headers: c.req.raw.headers,
      asResponse: true,
    });
    if (!verify.ok) {
      return c.redirect(
        errorRedirect(prefix + "/profile/security", "验证码错误或已过期，请重新扫码绑定"),
        303,
      );
    }
    await otpService.syncUser(c.get("user").id);
    const response = c.redirect(noticeRedirect(prefix + "/profile/security", "两步验证已启用"), 303);
    copySetCookie(verify, response);
    return response;
  });

  router.post("/profile/two-factor/disable", async (c) => {
    const password = String(formValues(await c.req.parseBody()).password ?? "");
    if (!password) {
      return c.redirect(errorRedirect(prefix + "/profile/security", "请输入当前密码"), 303);
    }
    const disable = await auth.api.disableTwoFactor({
      body: { password },
      headers: c.req.raw.headers,
      asResponse: true,
    });
    if (!disable.ok) {
      return c.redirect(errorRedirect(prefix + "/profile/security", "当前密码错误"), 303);
    }
    const response = c.redirect(noticeRedirect(prefix + "/profile/security", "两步验证已关闭"), 303);
    copySetCookie(disable, response);
    return response;
  });

  router.post("/profile/password", async (c) => {
    const parsed = passwordSchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) {
      return c.redirect(errorRedirect(prefix + "/profile/password", firstIssue(parsed.error)), 303);
    }
    if (parsed.data.new_password !== parsed.data.confirm_password) {
      return c.redirect(errorRedirect(prefix + "/profile/password", "两次输入的新密码不一致"), 303);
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
      return c.redirect(errorRedirect(prefix + "/profile/password", "当前密码错误"), 303);
    }
    const response = c.redirect(noticeRedirect(prefix + "/profile/password", "密码已修改"), 303);
    copySetCookie(change, response);
    return response;
  });

  return router;
}
