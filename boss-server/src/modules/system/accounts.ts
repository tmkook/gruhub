import { containsText } from "#library/list-search";
import { and, asc, desc, eq, inArray, ne, isNull } from "drizzle-orm";
import { db } from "#database";
import { user } from "#database/schema";
import { auth } from "../../auth";

export class AccountError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountError";
  }
}

export interface StaffAccountRow {
  id: string;
  name: string;
  email: string;
  role: string | null;
  enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

export const accountsService = {
  async list(filter: { q?: string; role?: string; enabled?: boolean }): Promise<StaffAccountRow[]> {
    const conditions = [ne(user.role, "merchant"), isNull(user.merchant_id)];
    if (filter.q) conditions.push(containsText(filter.q, user.email, user.name));
    if (filter.role) conditions.push(eq(user.role, filter.role));
    if (filter.enabled !== undefined) {
      conditions.push(eq(user.enabled, filter.enabled));
    }
    return db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        enabled: user.enabled,
        created_at: user.createdAt,
        updated_at: user.updatedAt,
      })
      .from(user)
      .where(and(...conditions))
      .orderBy(desc(user.createdAt), asc(user.email));
  },

  async create(input: {
    name: string;
    email: string;
    password: string;
    role: string;
  }) {
    const email = input.email.trim().toLowerCase();
    const [existing] = await db
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email))
      .limit(1);
    if (existing) throw new AccountError("邮箱已被使用");

    const created = await auth.api.signUpEmail({
      body: { email, password: input.password, name: input.name },
    });
    await db
      .update(user)
      .set({ role: input.role, merchant_id: null, enabled: true })
      .where(eq(user.id, created.user.id));
    return created.user;
  },

  async update(
    id: string,
    input: { name: string; role: string; enabled: boolean },
  ) {
    const [updated] = await db
      .update(user)
      .set({
        name: input.name,
        role: input.role,
        enabled: input.enabled,
        updatedAt: new Date(),
      })
      .where(and(eq(user.id, id), ne(user.role, "merchant")))
      .returning();
    if (!updated) throw new AccountError("账号不存在");

    if (!input.enabled) {
      const context = await auth.$context;
      await context.internalAdapter.deleteUserSessions(id);
    }
    return updated;
  },

  async setEnabled(id: string, enabled: boolean) {
    const [updated] = await db
      .update(user)
      .set({ enabled, updatedAt: new Date() })
      .where(and(eq(user.id, id), ne(user.role, "merchant")))
      .returning();
    if (!updated) throw new AccountError("账号不存在");
    if (!enabled) {
      const context = await auth.$context;
      await context.internalAdapter.deleteUserSessions(id);
    }
    return updated;
  },

  async resetPassword(id: string, newPassword: string) {
    const [target] = await db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, id), ne(user.role, "merchant")))
      .limit(1);
    if (!target) throw new AccountError("账号不存在");

    const context = await auth.$context;
    const passwordHash = await context.password.hash(newPassword);
    const account = await context.internalAdapter.findCredentialAccount(id);
    if (!account) {
      await context.internalAdapter.linkAccount({
        userId: id,
        providerId: "credential",
        accountId: id,
        password: passwordHash,
      });
    } else {
      await context.internalAdapter.updateAccount(account.id, {
        password: passwordHash,
      });
    }
    await context.internalAdapter.deleteUserSessions(id);
  },

  async remove(id: string, currentUserId: string) {
    if (id === currentUserId) throw new AccountError("不能删除当前登录账号");
    const [target] = await db
      .select({ id: user.id, email: user.email })
      .from(user)
      .where(and(eq(user.id, id), ne(user.role, "merchant")))
      .limit(1);
    if (!target) throw new AccountError("账号不存在");
    const context = await auth.$context;
    await context.internalAdapter.deleteUser(id);
  },

  /** 批量删除账号：跳过当前账号与商户账号 */
  async removeMany(ids: string[], currentUserId: string): Promise<number> {
    const targets = ids.filter((id) => id !== currentUserId);
    if (targets.length === 0) return 0;
    const rows = await db
      .delete(user)
      .where(
        and(
          inArray(user.id, targets),
          ne(user.role, "merchant"),
          isNull(user.merchant_id),
        ),
      )
      .returning({ id: user.id });
    return rows.length;
  },
};
