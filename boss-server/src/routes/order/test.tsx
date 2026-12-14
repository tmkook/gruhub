import { checkoutOptions, checkoutCredentials } from "../../modules/order/checkout";
import { Hono } from "hono";
import { z } from "zod";
import { buildSignString, hmacSha256Hex } from "#library/signature";
import { requirePermission, type AuthContext } from "../../middlewares/auth";
import { errorHandler } from "../../middlewares/error-handler";
import { ErrorAlert, ListHeader, ListPanel } from "../../views/shared/ui";
import { ordersRouter } from "./index";

const apiPath = "/api/payin";
const signedApi = new Hono().onError(errorHandler).route("/api", ordersRouter);
const form = z.object({
  app_id: z.string().min(1).max(32),
  product_code: z.string().min(1).max(64),
  amount: z.coerce.number().int().min(1).max(2147483647),
});

export function testOrdersRouter(scope: "admin" | "merchant") {
  const router = new Hono<AuthContext>();
  const href = `/${scope}/test-orders`;
  if (scope === "admin") router.use("/test-orders", requirePermission("order.test.create"));

  router.get("/test-orders", async (c) => {
    const { apps, app, choices } = await checkoutOptions(
      scope === "merchant" ? c.get("user").merchant_id! : undefined,
      c.req.query("app_id"),
    );
    const error = c.req.query("error");
    return c.render(
      <>
        <ListHeader breadcrumbs={[{ label: "首页", href: `/${scope}` }, { label: "测试订单" }]} />
        {error && <ErrorAlert message={error} />}
        <ListPanel>
          <div class="max-w-2xl space-y-5 p-4 sm:p-6">
            <h2 class="text-base font-semibold">创建测试代收订单</h2>
            <p class="text-sm text-muted-foreground">
              使用真实商户应用和已配置的支付通道创建订单。订单将提交真实网关并打开其收银台，后续按正常回调、通知与结算流程处理。请确认所选通道为可实际下单的环境。
            </p>
            {!app ? (
              <p class="text-sm text-muted-foreground">当前没有可用的商户应用。</p>
            ) : (
              <>
                <form method="get" action={href} class="flex flex-wrap items-end gap-3">
                  <label class="grid grow gap-1.5 text-sm">
                    商户 APP
                    <select class="select h-9" name="app_id" onchange="this.form.requestSubmit()">
                      {apps.map((row) => (
                        <option value={row.app_id} selected={row.app_id === app.app_id}>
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
                      <select name="product_code" class="select h-9" required disabled={!choices.length}>
                        {!choices.length && <option value="">暂无授权的代收主通道</option>}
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
    const app = await checkoutCredentials(
      scope === "merchant" ? c.get("user").merchant_id! : undefined,
      input.app_id,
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
        "x-signature": hmacSha256Hex(app.key, buildSignString("POST", apiPath, { ...body, timestamp })),
      },
      body: JSON.stringify(body),
    });
    const result = (await response.json()) as {
      code: number;
      message: string;
      data: { pay_url: string } | null;
    };
    if (result.code !== 0 || !result.data) return fail(result.message, input.app_id);
    return c.redirect(result.data.pay_url, 303);
  });
  return router;
}
