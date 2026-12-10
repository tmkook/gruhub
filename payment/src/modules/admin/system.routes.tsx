import { z } from "zod";
import { adminMenusService, MenuError } from "../../services/admin-menus.service";
import { MenusPage } from "../../views/admin/menus";
import { ADMIN_MENU_ROUTES } from "../../views/layouts";
import { Hono } from "hono";
import {
  hasPermission,
  requirePermission,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { accountsService } from "../../services/accounts.service";
import { otpService } from "../../services/otp.service";
import { rbacService } from "../../services/rbac.service";
import { settingsService } from "../../services/settings.service";
import { AccountsPage } from "../../views/admin/accounts";
import { PermissionsPage } from "../../views/admin/permissions";
import { RolesPage } from "../../views/admin/roles";
import { SettingsPage } from "../../views/admin/settings";
import {
  accountCreateSchema,
  accountUpdateSchema,
  firstIssue,
  permissionCreateSchema,
  permissionUpdateSchema,
  roleCreateSchema,
  roleUpdateSchema,
  settingCreateSchema,
  settingUpdateSchema,
} from "./admin.schema";
import {
  errorMessage,
  errorRedirect,
  formValues,
  noticeRedirect,
  parseBool,
  parseId,
  parseIds,
} from "./admin.utils";

export const systemRouter = new Hono<AuthContext>();

systemRouter.get(
  "/users",
  requirePermission("system.account.view"),
  async (c) => {
    const filters = {
      q: c.req.query("q")?.trim() || undefined,
      role: c.req.query("role") || undefined,
      enabled: c.req.query("enabled") || undefined,
    };
    const [accounts, roles] = await Promise.all([
      accountsService.list({
        q: filters.q,
        role: filters.role,
        enabled: parseBool(filters.enabled),
      }),
      rbacService.roleOptions(),
    ]);
    return c.render(
      <AccountsPage
        accounts={accounts}
        roles={roles}
        currentUserId={c.get("user").id}
        filters={filters}
        error={c.req.query("error")}
        canWrite={hasPermission(c, "system.account.write")}
      />,
      { title: "账号管理", user: c.get("user") },
    );
  },
);

systemRouter.post("/users", requirePermission("system.account.write"), async (c) => {
  const parsed = accountCreateSchema.safeParse(
    formValues(await c.req.parseBody()),
  );
  if (!parsed.success) {
    return c.redirect(errorRedirect("/admin/users", firstIssue(parsed.error)), 303);
  }
  try {
    if (!(await rbacService.isStaffRole(parsed.data.role))) {
      throw new Error("角色不存在或不可用于管理后台");
    }
    await accountsService.create(parsed.data);
    return c.redirect(noticeRedirect("/admin/users", "账号已创建"), 303);
  } catch (err) {
    return c.redirect(errorRedirect("/admin/users", errorMessage(err)), 303);
  }
});

systemRouter.post(
  "/users/:id/update",
  requirePermission("system.account.write"),
  async (c) => {
    const id = c.req.param("id");
    const parsed = accountUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/users", firstIssue(parsed.error)), 303);
    }
    try {
      if (!(await rbacService.isStaffRole(parsed.data.role))) {
        throw new Error("角色不存在或不可用于管理后台");
      }
      await accountsService.update(id, parsed.data);
      return c.redirect(noticeRedirect("/admin/users", "账号已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/users", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/users/:id/password",
  requirePermission("system.account.write"),
  async (c) => {
    const body = formValues(await c.req.parseBody());
    const password = body.password ?? "";
    if (password.length < 8) {
      return c.redirect(errorRedirect("/admin/users", "密码至少 8 位"), 303);
    }
    try {
      await accountsService.resetPassword(c.req.param("id"), password);
      return c.redirect(noticeRedirect("/admin/users", "密码已重置"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/users", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/users/:id/toggle",
  requirePermission("system.account.write"),
  async (c) => {
    const body = await c.req.parseBody();
    try {
      await accountsService.setEnabled(
        c.req.param("id"),
        String(body.enabled) === "true",
      );
      return c.redirect("/admin/users", 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/users", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/users/:id/delete",
  requirePermission("system.account.write"),
  async (c) => {
    try {
      await accountsService.remove(c.req.param("id"), c.get("user").id);
      return c.redirect(noticeRedirect("/admin/users", "账号已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/users", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/users/bulk-delete",
  requirePermission("system.account.write"),
  async (c) => {
    const ids = (await c.req.formData())
      .getAll("ids")
      .map((value) => String(value))
      .filter(Boolean);
    const deleted = await accountsService.removeMany(ids, c.get("user").id);
    return c.redirect(
      noticeRedirect(
        "/admin/users",
        `已删除 ${deleted} 个账号，跳过 ${ids.length - deleted} 个`,
      ),
      303,
    );
  },
);

systemRouter.get(
  "/roles",
  requirePermission("system.role.view"),
  async (c) => {
    const filters = {
      q: c.req.query("q")?.trim() || undefined,
      enabled: c.req.query("enabled") || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
    };
    const [roles, permissions, matrix] = await Promise.all([
      rbacService.listRoles({
        q: filters.q,
        enabled: parseBool(filters.enabled),
        id: parseId(filters.id),
        created_from: filters.created_from,
        created_to: filters.created_to,
        updated_from: filters.updated_from,
        updated_to: filters.updated_to,
        trash: filters.trash,
      }),
      rbacService.listPermissions(),
      rbacService.permissionMatrix(),
    ]);
    return c.render(
      <RolesPage
        roles={roles}
        permissions={permissions}
        matrix={matrix}
        filters={filters}
        error={c.req.query("error")}
        canWrite={hasPermission(c, "system.role.write")}
      />,
      { title: "角色管理", user: c.get("user") },
    );
  },
);

systemRouter.post("/roles", requirePermission("system.role.write"), async (c) => {
  const parsed = roleCreateSchema.safeParse(formValues(await c.req.parseBody()));
  if (!parsed.success) {
    return c.redirect(errorRedirect("/admin/roles", firstIssue(parsed.error)), 303);
  }
  const form = await c.req.formData();
  const permissionCodes = form
    .getAll("permission_codes")
    .map((value) => String(value));
  try {
    await rbacService.createRole({
      ...parsed.data,
      permission_codes: permissionCodes,
    });
    return c.redirect(noticeRedirect("/admin/roles", "角色已创建"), 303);
  } catch (err) {
    return c.redirect(errorRedirect("/admin/roles", errorMessage(err)), 303);
  }
});

systemRouter.post(
  "/roles/:id/update",
  requirePermission("system.role.write"),
  async (c) => {
    const parsed = roleUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/roles", firstIssue(parsed.error)), 303);
    }
    try {
      await rbacService.updateRole(Number(c.req.param("id")), parsed.data);
      return c.redirect(noticeRedirect("/admin/roles", "角色已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/roles", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/roles/:id/permissions",
  requirePermission("system.role.write"),
  async (c) => {
    const form = await c.req.formData();
    const codes = form.getAll("permission_codes").map((value) => String(value));
    try {
      await rbacService.setRolePermissions(Number(c.req.param("id")), codes);
      return c.redirect(noticeRedirect("/admin/roles", "权限已保存"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/roles", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/roles/:id/delete",
  requirePermission("system.role.write"),
  async (c) => {
    try {
      await rbacService.removeRole(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/roles", "角色已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/roles", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/roles/bulk-delete",
  requirePermission("system.role.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const result = await rbacService.removeRoles(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/roles",
        `已删除 ${result.deleted} 个角色，跳过 ${result.skipped} 个`,
      ),
      303,
    );
  },
);

systemRouter.get(
  "/permissions",
  requirePermission("system.permission.view"),
  async (c) => {
    const filters = {
      q: c.req.query("q")?.trim() || undefined,
      enabled: c.req.query("enabled") || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
    };
    const permissions = await rbacService.listPermissions({
      q: filters.q,
      enabled: parseBool(filters.enabled),
      id: parseId(filters.id),
      created_from: filters.created_from,
      created_to: filters.created_to,
      updated_from: filters.updated_from,
      updated_to: filters.updated_to,
      trash: filters.trash,
    });
    return c.render(
      <PermissionsPage
        permissions={permissions}
        filters={filters}
        error={c.req.query("error")}
        canWrite={hasPermission(c, "system.permission.write")}
      />,
      { title: "权限管理", user: c.get("user") },
    );
  },
);

systemRouter.post(
  "/permissions",
  requirePermission("system.permission.write"),
  async (c) => {
    const parsed = permissionCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/permissions", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await rbacService.createPermission(parsed.data);
      return c.redirect(noticeRedirect("/admin/permissions", "权限已创建"), 303);
    } catch (err) {
      return c.redirect(
        errorRedirect("/admin/permissions", errorMessage(err)),
        303,
      );
    }
  },
);

systemRouter.post(
  "/permissions/:id/update",
  requirePermission("system.permission.write"),
  async (c) => {
    const parsed = permissionUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/permissions", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await rbacService.updatePermission(Number(c.req.param("id")), parsed.data);
      return c.redirect(noticeRedirect("/admin/permissions", "权限已更新"), 303);
    } catch (err) {
      return c.redirect(
        errorRedirect("/admin/permissions", errorMessage(err)),
        303,
      );
    }
  },
);

systemRouter.post(
  "/permissions/:id/delete",
  requirePermission("system.permission.write"),
  async (c) => {
    try {
      await rbacService.removePermission(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/permissions", "权限已删除"), 303);
    } catch (err) {
      return c.redirect(
        errorRedirect("/admin/permissions", errorMessage(err)),
        303,
      );
    }
  },
);

systemRouter.post(
  "/permissions/bulk-delete",
  requirePermission("system.permission.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const result = await rbacService.removePermissions(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/permissions",
        `已删除 ${result.deleted} 个权限，跳过 ${result.skipped} 个`,
      ),
      303,
    );
  },
);

systemRouter.get(
  "/settings",
  requirePermission("system.settings.view"),
  async (c) => {
    const filters = {
      q: c.req.query("q")?.trim() || undefined, enabled: c.req.query("enabled") || undefined };
    const settings = await settingsService.list({
      q: filters.q,
      enabled: parseBool(filters.enabled),
    });
    return c.render(
      <SettingsPage
        settings={settings}
        filters={filters}
        error={c.req.query("error")}
        canWrite={hasPermission(c, "system.settings.write")}
      />,
      { title: "配置管理", user: c.get("user") },
    );
  },
);

systemRouter.post(
  "/settings",
  requirePermission("system.settings.write"),
  async (c) => {
    const parsed = settingCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/settings", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await settingsService.create({ ...parsed.data, enabled: true });
      return c.redirect(noticeRedirect("/admin/settings", "配置已创建"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/settings", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/settings/:id/update",
  requirePermission("system.settings.write"),
  async (c) => {
    const parsed = settingUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/settings", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await settingsService.update(Number(c.req.param("id")), parsed.data);
      return c.redirect(noticeRedirect("/admin/settings", "配置已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/settings", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/settings/:id/toggle",
  requirePermission("system.settings.write"),
  async (c) => {
    const body = await c.req.parseBody();
    const enabled = String(body.enabled) === "true";
    try {
      const updated = await settingsService.setEnabled(
        Number(c.req.param("id")),
        enabled,
      );
      if (updated.key === "otp_enabled") {
        await otpService.syncAll(enabled);
      }
      return c.redirect("/admin/settings", 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/settings", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/settings/:id/delete",
  requirePermission("system.settings.write"),
  async (c) => {
    try {
      await settingsService.remove(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/settings", "配置已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/settings", errorMessage(err)), 303);
    }
  },
);

systemRouter.post(
  "/settings/bulk-delete",
  requirePermission("system.settings.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const deleted = await settingsService.removeMany(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/settings",
        `已删除 ${deleted} 条配置，跳过 ${ids.length - deleted} 条`,
      ),
      303,
    );
  },
);

const menuId = z.coerce.number().int().min(1).max(2147483647);
const menuSchema = z.object({
  id: z.literal("").transform(() => undefined).or(menuId).optional(),
  parent_id: z.literal("").transform(() => null).or(menuId),
  href: z.string().max(128).transform((value) => value || null),
  label: z.string().trim().min(1).max(64),
  sort_order: z.coerce.number().int().min(0).max(9999),
  enabled: z.enum(["true", "false"]).transform((value) => value === "true"),
});

systemRouter.get("/menus", requirePermission("system.menu.view"), async (c) =>
  c.render(<MenusPage
    menus={await adminMenusService.list()}
    edit={parseId(c.req.query("edit"))}
    canWrite={hasPermission(c, "system.menu.write")}
    error={c.req.query("error")}
    notice={c.req.query("notice")}
  />, { title: "菜单管理", user: c.get("user") }),
);

systemRouter.post("/menus", requirePermission("system.menu.write"), async (c) => {
  const parsed = menuSchema.safeParse(formValues(await c.req.parseBody()));
  if (!parsed.success) return c.redirect(errorRedirect("/admin/menus", firstIssue(parsed.error)), 303);
  const { id, ...menu } = parsed.data;
  if (menu.href && !ADMIN_MENU_ROUTES.some((item) => item.href === menu.href))
    return c.redirect(errorRedirect("/admin/menus", "请选择有效的后台页面"), 303);
  try {
    await adminMenusService.save(menu, id);
    return c.redirect(noticeRedirect("/admin/menus", "菜单已保存"), 303);
  } catch (error) {
    if (!(error instanceof MenuError)) throw error;
    return c.redirect(errorRedirect(id ? `/admin/menus?edit=${id}` : "/admin/menus", error.message), 303);
  }
});

systemRouter.post("/menus/:id/delete", requirePermission("system.menu.write"), async (c) => {
  const id = menuId.safeParse(c.req.param("id"));
  if (!id.success) return c.redirect(errorRedirect("/admin/menus", "菜单无效"), 303);
  try {
    await adminMenusService.remove(id.data);
    return c.redirect(noticeRedirect("/admin/menus", "菜单已删除"), 303);
  } catch (error) {
    if (!(error instanceof MenuError)) throw error;
    return c.redirect(errorRedirect("/admin/menus", error.message), 303);
  }
});
