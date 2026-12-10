import { isNull } from "drizzle-orm";
import { db } from "#database";
import { admin_menu_items } from "#database/schema";

export type MenuOverride = Pick<typeof admin_menu_items.$inferSelect, "href" | "label" | "sort_order" | "enabled">;

export const adminMenusService = {
  list() {
    return db.select({
      href: admin_menu_items.href,
      label: admin_menu_items.label,
      sort_order: admin_menu_items.sort_order,
      enabled: admin_menu_items.enabled,
    }).from(admin_menu_items).where(isNull(admin_menu_items.deleted_at));
  },

  async save(item: MenuOverride) {
    await db.insert(admin_menu_items).values(item).onConflictDoUpdate({
      target: admin_menu_items.href,
      set: { ...item, deleted_at: null, updated_at: new Date() },
    });
  },
};
