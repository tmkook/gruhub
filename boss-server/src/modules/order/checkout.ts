import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "#database";
import { merchant_apps, merchant_products, merchants, products } from "#database/schema";
export async function checkoutOptions(merchantId: number | undefined, appId?: string) {
  const apps = await db
    .select({
      app_id: merchant_apps.app_id,
      app_name: merchant_apps.app_name,
      merchant_id: merchants.id,
      merchant_name: merchants.short_name,
      currency: merchants.currency,
    })
    .from(merchant_apps)
    .innerJoin(merchants, eq(merchants.id, merchant_apps.merchant_id))
    .where(
      and(
        eq(merchant_apps.enabled, true),
        isNull(merchant_apps.deleted_at),
        eq(merchants.enabled, true),
        isNull(merchants.deleted_at),
        merchantId !== undefined ? eq(merchants.id, merchantId) : undefined,
      ),
    )
    .orderBy(asc(merchants.short_name), asc(merchant_apps.app_name));
  const app = apps.find((row) => row.app_id === appId) ?? apps[0];
  const choices = app
    ? await db
        .select({ code: products.code, label: products.name })
        .from(merchant_products)
        .innerJoin(products, eq(products.id, merchant_products.product_id))
        .where(
          and(
            eq(merchant_products.merchant_id, app.merchant_id),
            eq(merchant_products.direction, "payin"),
            eq(merchant_products.enabled, true),
            isNull(merchant_products.deleted_at),
            eq(products.enabled, true),
            isNull(products.deleted_at),
          ),
        )
        .orderBy(asc(products.code))
    : [];

  return { apps, app, choices };
}
export async function checkoutCredentials(merchantId: number | undefined, appId: string) {
  const [app] = await db
    .select({ key: merchant_apps.app_key, currency: merchants.currency })
    .from(merchant_apps)
    .innerJoin(merchants, eq(merchants.id, merchant_apps.merchant_id))
    .where(
      and(
        eq(merchant_apps.app_id, appId),
        eq(merchant_apps.enabled, true),
        isNull(merchant_apps.deleted_at),
        eq(merchants.enabled, true),
        isNull(merchants.deleted_at),
        merchantId !== undefined ? eq(merchants.id, merchantId) : undefined,
      ),
    );
  return app;
}
