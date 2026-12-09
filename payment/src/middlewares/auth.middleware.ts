import { defineMiddleware } from "hono/handler";
import { auth } from "../auth";
import { rbacService } from "../services/rbac.service";

export type AuthUser = typeof auth.$Infer.Session.user;
export type AuthSession = typeof auth.$Infer.Session.session;

/** 已登录上下文：requireAuth 写入 */
export type AuthContext = {
  Variables: {
    user: AuthUser;
    session: AuthSession;
    permissions: string[];
  };
};

declare module "hono" {
  interface ContextRenderer {
    (
      content: string | Promise<string>,
      props?: { title?: string; user?: AuthUser | null },
    ): Response;
  }
}

/** 要求登录；未登录或账号停用跳转登录页 */
export function requireAuth(loginPath: string) {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.redirect(loginPath);
    if (session.user.enabled === false) {
      return c.redirect(`${loginPath}?error=disabled`);
    }

    const role = session.user.role ?? "";
    const permissions =
      role && role !== "merchant"
        ? await rbacService.loadPermissions(role)
        : [];

    c.set("user", session.user);
    c.set("session", session.session);
    c.set("permissions", permissions);
    await next();
  });
}

/** 要求角色（在 requireAuth 之后使用） */
export function requireRole(...roles: string[]) {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const user = c.get("user");
    if (!user || !roles.includes(user.role ?? "")) {
      return c.text("Forbidden", 403);
    }
    await next();
  });
}

/** 要求任一角色（管理端：非 merchant 的可用角色） */
export function requireStaff() {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const user = c.get("user");
    const role = user?.role ?? "";
    if (!user || !role || role === "merchant") {
      return c.text("Forbidden", 403);
    }
    await next();
  });
}

/** 要求权限点；admin 角色始终放行 */
export function requirePermission(code: string) {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const permissions = c.get("permissions") ?? [];
    if (permissions.includes("*") || permissions.includes(code)) {
      await next();
      return;
    }
    return c.text("Forbidden", 403);
  });
}

/** 要求任一权限点 */
export function requireAnyPermission(codes: string[]) {
  return defineMiddleware<AuthContext>(async (c, next) => {
    const permissions = c.get("permissions") ?? [];
    if (
      permissions.includes("*") ||
      codes.some((code) => permissions.includes(code))
    ) {
      await next();
      return;
    }
    return c.text("Forbidden", 403);
  });
}

/** 当前请求是否拥有权限点（admin 通配） */
export function hasPermission(
  c: { get: (key: "permissions") => string[] | undefined },
  code: string,
): boolean {
  const permissions = c.get("permissions") ?? [];
  return permissions.includes("*") || permissions.includes(code);
}

/** 读取响应中的全部 Set-Cookie（兼容 getSetCookie 与 get） */
function setCookiesOf(response: Response): string[] {
  if (typeof response.headers.getSetCookie === "function") {
    return response.headers.getSetCookie();
  }
  const value = response.headers.get("set-cookie");
  return value ? [value] : [];
}

/** 将 Better Auth 响应中的全部 Set-Cookie 复制到自定义响应 */
export function copySetCookie(from: Response, to: Response): void {
  for (const cookie of setCookiesOf(from)) {
    to.headers.append("set-cookie", cookie);
  }
}

/** 从 Better Auth 的 Set-Cookie 中提取请求用 Cookie 头，用于回读 session */
export function cookieHeadersFrom(response: Response): Headers {
  const pairs = setCookiesOf(response)
    .map((cookie) => cookie.split(";")[0] ?? "")
    .filter(Boolean);
  return new Headers(pairs.length > 0 ? { cookie: pairs.join("; ") } : {});
}
