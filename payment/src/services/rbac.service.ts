import { containsText } from "#library/list-search";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";import { db } from "#database";
import {
  permissions,
  role_permissions,
  roles,
  user,
} from "#database/schema";

export class RbacConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RbacConflictError";
  }
}

export interface RoleRow {
  id: number;
  code: string;
  name: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  created_at: Date;
  user_count: number;
}

export interface PermissionRow {
  id: number;
  code: string;
  name: string;
  group_name: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  created_at: Date;
}

export interface RbacListFilter {
  q?: string;
  enabled?: boolean;
  id?: number;
  created_from?: string;
  created_to?: string;
  updated_from?: string;
  updated_to?: string;
  trash?: string;
}

function dayStart(value: string): Date | undefined {
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}
function dayEnd(value: string): Date | undefined {
  const date = new Date(`${value}T23:59:59.999Z`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

export const rbacService = {
  /** 角色是否存在且可登录 */
  async isStaffRole(code: string): Promise<boolean> {
    if (code === "merchant") return false;
    const [row] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(
        and(
          eq(roles.code, code),
          eq(roles.enabled, true),
          isNull(roles.deleted_at),
        ),
      )
      .limit(1);
    return Boolean(row);
  },

  /** 当前角色拥有的权限码（admin 返回通配） */
  async loadPermissions(roleCode: string): Promise<string[]> {
    if (roleCode === "admin") return ["*"];
    const rows = await db
      .select({ code: permissions.code })
      .from(role_permissions)
      .innerJoin(roles, eq(roles.id, role_permissions.role_id))
      .innerJoin(
        permissions,
        eq(permissions.id, role_permissions.permission_id),
      )
      .where(
        and(
          eq(roles.code, roleCode),
          eq(roles.enabled, true),
          isNull(roles.deleted_at),
          eq(permissions.enabled, true),
          isNull(permissions.deleted_at),
        ),
      );
    return rows.map((row) => row.code);
  },

  async listRoles(filter: RbacListFilter = {}): Promise<RoleRow[]> {
    const conditions = [
      filter.trash === "1" ? isNotNull(roles.deleted_at) : isNull(roles.deleted_at),
    ];
    if (filter.q) conditions.push(containsText(filter.q, roles.name, roles.code));
    if (filter.enabled !== undefined) {
      conditions.push(eq(roles.enabled, filter.enabled));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(roles.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(roles.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(roles.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(roles.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(roles.updated_at, to));
    }
    const rows = await db
      .select({
        id: roles.id,
        code: roles.code,
        name: roles.name,
        description: roles.description,
        builtin: roles.builtin,
        enabled: roles.enabled,
        created_at: roles.created_at,
        user_count: sql<number>`count(${user.id})`,
      })
      .from(roles)
      .leftJoin(user, eq(user.role, roles.code))
      .where(and(...conditions))
      .groupBy(roles.id)
      .orderBy(asc(roles.id));
    return rows.map((row) => ({ ...row, user_count: Number(row.user_count) }));
  },

  async roleOptions() {
    return db
      .select({ id: roles.id, code: roles.code, name: roles.name })
      .from(roles)
      .where(and(isNull(roles.deleted_at), eq(roles.enabled, true)))
      .orderBy(asc(roles.id));
  },

  /** 角色权限矩阵：角色码 → 权限码集合 */
  async permissionMatrix(): Promise<Map<string, string[]>> {
    const rows = await db
      .select({
        role_code: roles.code,
        permission_code: permissions.code,
      })
      .from(role_permissions)
      .innerJoin(roles, eq(roles.id, role_permissions.role_id))
      .innerJoin(
        permissions,
        eq(permissions.id, role_permissions.permission_id),
      )
      .where(and(isNull(roles.deleted_at), isNull(permissions.deleted_at)));

    const matrix = new Map<string, string[]>();
    for (const row of rows) {
      const list = matrix.get(row.role_code) ?? [];
      list.push(row.permission_code);
      matrix.set(row.role_code, list);
    }
    return matrix;
  },

  async createRole(input: {
    code: string;
    name: string;
    description: string;
    permission_codes: string[];
  }) {
    const code = input.code.trim();
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(code)) {
      throw new RbacConflictError("角色编码需以小写字母开头，仅含小写字母/数字/_/-");
    }
    if (code === "merchant") {
      throw new RbacConflictError("merchant 为商户端保留角色");
    }
    const existing = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.code, code))
      .limit(1);
    if (existing.length > 0) throw new RbacConflictError("角色编码已存在");

    return db.transaction(async (tx) => {
      const [created] = await tx
        .insert(roles)
        .values({
          code,
          name: input.name,
          description: input.description,
          builtin: false,
          enabled: true,
        })
        .returning();
      await assignPermissions(tx, created!.id, input.permission_codes);
      return created!;
    });
  },

  async updateRole(
    id: number,
    input: { name: string; description: string; enabled: boolean },
  ) {
    const [updated] = await db
      .update(roles)
      .set({
        name: input.name,
        description: input.description,
        enabled: input.enabled,
        updated_at: new Date(),
      })
      .where(and(eq(roles.id, id), isNull(roles.deleted_at)))
      .returning();
    if (!updated) throw new RbacConflictError("角色不存在");
    return updated;
  },

  async setRolePermissions(roleId: number, permissionCodes: string[]) {
    const [role] = await db
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), isNull(roles.deleted_at)))
      .limit(1);
    if (!role) throw new RbacConflictError("角色不存在");
    if (role.code === "admin") {
      throw new RbacConflictError("admin 角色固定拥有全部权限");
    }
    await db.transaction(async (tx) => {
      await assignPermissions(tx, roleId, permissionCodes);
    });
  },

  async removeRole(id: number) {
    const [role] = await db
      .select()
      .from(roles)
      .where(and(eq(roles.id, id), isNull(roles.deleted_at)))
      .limit(1);
    if (!role) throw new RbacConflictError("角色不存在");
    if (role.builtin) throw new RbacConflictError("内置角色不可删除");
    const [used] = await db
      .select({ count: sql<number>`count(*)` })
      .from(user)
      .where(eq(user.role, role.code));
    if (Number(used?.count ?? 0) > 0) {
      throw new RbacConflictError("该角色仍有账号在使用，请先调整账号角色");
    }
    await db.transaction(async (tx) => {
      await tx
        .delete(role_permissions)
        .where(eq(role_permissions.role_id, id));
      await tx
        .update(roles)
        .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
        .where(eq(roles.id, id));
    });
  },

  /** 批量删除角色：内置/使用中的角色自动跳过 */
  async removeRoles(ids: number[]): Promise<{ deleted: number; skipped: number }> {
    let deleted = 0;
    let skipped = 0;
    for (const id of ids) {
      try {
        await this.removeRole(id);
        deleted += 1;
      } catch {
        skipped += 1;
      }
    }
    return { deleted, skipped };
  },

  async listPermissions(
    filter: RbacListFilter = {},
  ): Promise<PermissionRow[]> {
    const conditions = [
      filter.trash === "1" ? isNotNull(permissions.deleted_at) : isNull(permissions.deleted_at),
    ];
    if (filter.q) conditions.push(containsText(filter.q, permissions.name, permissions.code, permissions.group_name));
    if (filter.enabled !== undefined) {
      conditions.push(eq(permissions.enabled, filter.enabled));
    }
    if (filter.id !== undefined && !Number.isNaN(filter.id)) {
      conditions.push(eq(permissions.id, filter.id));
    }
    if (filter.created_from) {
      const from = dayStart(filter.created_from);
      if (from) conditions.push(gte(permissions.created_at, from));
    }
    if (filter.created_to) {
      const to = dayEnd(filter.created_to);
      if (to) conditions.push(lte(permissions.created_at, to));
    }
    if (filter.updated_from) {
      const from = dayStart(filter.updated_from);
      if (from) conditions.push(gte(permissions.updated_at, from));
    }
    if (filter.updated_to) {
      const to = dayEnd(filter.updated_to);
      if (to) conditions.push(lte(permissions.updated_at, to));
    }
    const rows = await db
      .select()
      .from(permissions)
      .where(and(...conditions))
      .orderBy(asc(permissions.group_name), asc(permissions.id));
    return rows;
  },

  async createPermission(input: {
    code: string;
    name: string;
    group_name: string;
    description: string;
  }) {
    const code = input.code.trim();
    if (!/^[a-z][a-z0-9_.-]{2,63}$/.test(code)) {
      throw new RbacConflictError("权限编码需以小写字母开头，仅含小写字母/数字/._-");
    }
    const existing = await db
      .select({ id: permissions.id })
      .from(permissions)
      .where(eq(permissions.code, code))
      .limit(1);
    if (existing.length > 0) throw new RbacConflictError("权限编码已存在");
    const [created] = await db
      .insert(permissions)
      .values({
        code,
        name: input.name,
        group_name: input.group_name,
        description: input.description,
        builtin: false,
        enabled: true,
      })
      .returning();
    return created!;
  },

  async updatePermission(
    id: number,
    input: {
      name: string;
      group_name: string;
      description: string;
      enabled: boolean;
    },
  ) {
    const [updated] = await db
      .update(permissions)
      .set({
        name: input.name,
        group_name: input.group_name,
        description: input.description,
        enabled: input.enabled,
        updated_at: new Date(),
      })
      .where(and(eq(permissions.id, id), isNull(permissions.deleted_at)))
      .returning();
    if (!updated) throw new RbacConflictError("权限不存在");
    return updated;
  },

  async removePermission(id: number) {
    const [permission] = await db
      .select()
      .from(permissions)
      .where(and(eq(permissions.id, id), isNull(permissions.deleted_at)))
      .limit(1);
    if (!permission) throw new RbacConflictError("权限不存在");
    if (permission.builtin) throw new RbacConflictError("内置权限不可删除，可停用");
    await db.transaction(async (tx) => {
      await tx
        .delete(role_permissions)
        .where(eq(role_permissions.permission_id, id));
      await tx
        .update(permissions)
        .set({ enabled: false, deleted_at: new Date(), updated_at: new Date() })
        .where(eq(permissions.id, id));
    });
  },

  /** 批量删除权限点：内置权限自动跳过 */
  async removePermissions(
    ids: number[],
  ): Promise<{ deleted: number; skipped: number }> {
    let deleted = 0;
    let skipped = 0;
    for (const id of ids) {
      try {
        await this.removePermission(id);
        deleted += 1;
      } catch {
        skipped += 1;
      }
    }
    return { deleted, skipped };
  },
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function assignPermissions(
  tx: Tx,
  roleId: number,
  permissionCodes: string[],
): Promise<void> {
  const codes = [...new Set(permissionCodes)];
  await tx
    .delete(role_permissions)
    .where(eq(role_permissions.role_id, roleId));
  if (codes.length === 0) return;

  const rows = await tx
    .select({ id: permissions.id })
    .from(permissions)
    .where(
      and(
        inArray(permissions.code, codes),
        isNull(permissions.deleted_at),
      ),
    );
  if (rows.length === 0) return;
  await tx
    .insert(role_permissions)
    .values(rows.map((row) => ({ role_id: roleId, permission_id: row.id })))
    .onConflictDoNothing();
}
