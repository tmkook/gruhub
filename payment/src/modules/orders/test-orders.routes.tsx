import { Hono } from "hono";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db } from "#database";
import {
  merchant_apps,
  merchant_products,
  merchants,
  products,
} from "#database/schema";
import { buildSignString, hmacSha256Hex } from "#library/signature";
import {
  requirePermission,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { errorHandler } from "../../middlewares/error-handler.middleware";
import { ErrorAlert, ListHeader, ListPanel } from "../../views/shared/ui";
import { openOrdersRouter } from "./open-orders.routes";

const apiPath = "/api/payin"
const signedApi = new Hono()
  .onError(errorHandler)
  .route("/api", openOrdersRouter);
const form = z.object({
  app_id: z.string().min(1).max(32),
  product_code: z.string().min(1).max(64),
  amount: z.coerce.number().int().min(1).max(2147483647),
});

export function testOrdersRouter(scope: "admin" | "merchant") {
  const router = new Hono<AuthContext>();
  const href = `/${scope}/test-orders`;
  if (scope === "admin")
    router.use("/test-orders", requirePermission("order.test.create"));

  router.get("/test-orders", async (c) => {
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
          scope === "merchant"
            ? eq(merchants.id, c.get("user").merchant_id!)
            : undefined,
        ),
      )
      .orderBy(asc(merchants.short_name), asc(merchant_apps.app_name));
    const app =
      apps.find((row) => row.app_id === c.req.query("app_id")) ?? apps[0];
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

    const error = c.req.query("error");
    return c.render(
      <>
        <ListHeader
          breadcrumbs={[
            { label: "首页", href: `/${scope}` },
            { label: "测试订单" },
          ]}
        />
        {error && <ErrorAlert message={error} />}
        <ListPanel>
          <div class="max-w-2xl space-y-5 p-4 sm:p-6">
            <h2 class="text-base font-semibold">创建测试代收订单</h2>
            <p class="text-sm text-muted-foreground">
              使用真实商户应用和已配置的支付通道创建订单。订单将提交真实网关并打开其收银台，后续按正常回调、通知与结算流程处理。请确认所选通道为可实际下单的环境。
            </p>
            {!app ? (
              <p class="text-sm text-muted-foreground">
                当前没有可用的商户应用。
              </p>
            ) : (
              <>
                <form
                  method="get"
                  action={href}
                  class="flex flex-wrap items-end gap-3"
                >
                  <label class="grid grow gap-1.5 text-sm">
                    商户 APP
                    <select
                      class="select h-9"
                      name="app_id"
                      onchange="this.form.requestSubmit()"
                    >
                      {apps.map((row) => (
                        <option
                          value={row.app_id}
                          selected={row.app_id === app.app_id}
                        >
                          {row.merchant_name} · {row.app_name} · {row.app_id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <noscript>
                    <button class="btn" data-variant="outline">
                      切换
                    </button>
                  </noscript>
                </form>
                <form method="post" action={href} class="space-y-4">
                  <input type="hidden" name="app_id" value={app.app_id} />
                  <div class="grid gap-4 sm:grid-cols-2">
                    <label class="grid gap-1.5 text-sm">
                      主通道编码
                      <select
                        name="product_code"
                        class="select h-9"
                        required
                        disabled={!choices.length}
                      >
                        {!choices.length && (
                          <option value="">暂无授权的代收主通道</option>
                        )}
                        {choices.map((row) => (
                          <option value={row.code}>
                            {row.code} · {row.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label class="grid gap-1.5 text-sm">
                      金额（分，100 分 = 1 {app.currency}）
                      <input
                        name="amount"
                        class="input h-9"
                        type="number"
                        min="1"
                        max="2147483647"
                        required
                      />
                    </label>
                  </div>
                  <button class="btn" type="submit" disabled={!choices.length}>
                    真实建单并打开收银台
                  </button>
                </form>
              </>
            )}
          </div>
        </ListPanel>
      </>,
      { title: "测试订单", user: c.get("user") },
    );
  });

  router.post("/test-orders", async (c) => {
    function fail(message: string, appId?: string) {
      const query = new URLSearchParams({ error: message });
      if (appId) query.set("app_id", appId);
      return c.redirect(href + "?" + query, 303);
    }
    const parsed = form.safeParse(await c.req.parseBody());
    if (!parsed.success) return fail("请选择应用、主通道并输入有效金额");
    const input = parsed.data;
    const [app] = await db
      .select({ key: merchant_apps.app_key, currency: merchants.currency })
      .from(merchant_apps)
      .innerJoin(merchants, eq(merchants.id, merchant_apps.merchant_id))
      .where(
        and(
          eq(merchant_apps.app_id, input.app_id),
          eq(merchant_apps.enabled, true),
          isNull(merchant_apps.deleted_at),
          eq(merchants.enabled, true),
          isNull(merchants.deleted_at),
          scope === "merchant"
            ? eq(merchants.id, c.get("user").merchant_id!)
            : undefined,
        ),
      );
    if (!app) return fail("APP 不可用");

    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = {
      merchant_no: `TEST-${crypto.randomUUID()}`,
      product_code: input.product_code,
      amount: input.amount,
      currency: app.currency,
    };
    const response = await signedApi.request(apiPath, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-app-id": input.app_id,
        "x-timestamp": timestamp,
        "x-signature": hmacSha256Hex(
          app.key,
          buildSignString("POST", apiPath, { ...body, timestamp }),
        ),
      },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as {
      code: number;
      message: string;
      data: { pay_url: string } | null;
    };
    if (result.code !== 0 || !result.data)
      return fail(result.message, input.app_id);
    return c.redirect(result.data.pay_url, 303);
  });
  return router;
}
