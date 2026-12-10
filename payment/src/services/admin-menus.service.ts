import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db } from "#database";
import { admin_menu_items } from "#database/schema";

export type AdminMenuItem = typeof admin_menu_items.$inferSelect;
type MenuInput = Pick<
  AdminMenuItem,
  "href" | "label" | "parent_id" | "sort_order" | "enabled"
>;

export class MenuError extends Error {}

export const adminMenusService = {
  list() {
    return db
      .select()
      .from(admin_menu_items)
      .where(isNull(admin_menu_items.deleted_at))
      .orderBy(asc(admin_menu_items.sort_order), asc(admin_menu_items.id));
  },

  async save(input: MenuInput, id?: number) {
    await db.transaction(async (tx) => {
      // Lock competing changes to parent links until the whole tree has been validated.
      await tx.execute(
        sql`lock table admin_menu_items in share row exclusive mode`,
      );
      const rows = await tx.select().from(admin_menu_items);
      const active = new Map(
        rows.filter((row) => !row.deleted_at).map((row) => [row.id, row]),
      );
      const existing = id === undefined ? undefined : active.get(id);
      if (id !== undefined && !existing) throw new MenuError("菜单不存在");

      for (let parent = input.parent_id; parent !== null;) {
        if (parent === id)
          throw new MenuError("不能选择自身或下级菜单作为父级");
        const ancestor = active.get(parent);
        if (!ancestor || ancestor.href)
          throw new MenuError("父级必须是有效分组");
        parent = ancestor.parent_id;
      }
      if (
        input.href &&
        id !== undefined &&
        rows.some((row) => !row.deleted_at && row.parent_id === id)
      )
        throw new MenuError("请先移走子菜单，再把分组改为页面");

      const sameRoute = input.href
        ? rows.find((row) => row.href === input.href && row.id !== id)
        : undefined;
      if (sameRoute && !sameRoute.deleted_at)
        throw new MenuError("页面已在菜单中，可编辑现有菜单调整位置");
      if (sameRoute)
        await tx
          .update(admin_menu_items)
          .set({ href: null })
          .where(eq(admin_menu_items.id, sameRoute.id));
      if (existing) {
        await tx
          .update(admin_menu_items)
          .set({ ...input, updated_at: new Date() })
          .where(eq(admin_menu_items.id, existing.id));
      } else {
        await tx.insert(admin_menu_items).values(input);
      }
    });
  },

  async remove(id: number) {
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`lock table admin_menu_items in share row exclusive mode`,
      );
      const [child] = await tx
        .select({ id: admin_menu_items.id })
        .from(admin_menu_items)
        .where(
          and(
            eq(admin_menu_items.parent_id, id),
            isNull(admin_menu_items.deleted_at),
          ),
        )
        .limit(1);
      if (child) throw new MenuError("请先移走或删除子菜单");
      await tx
        .update(admin_menu_items)
        .set({ deleted_at: new Date(), updated_at: new Date() })
        .where(
          and(eq(admin_menu_items.id, id), isNull(admin_menu_items.deleted_at)),
        );
    });
  },
};
