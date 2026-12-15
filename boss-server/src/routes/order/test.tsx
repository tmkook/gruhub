import { checkoutOptions, checkoutCredentials } from "../../modules/order/checkout";
import { ordersService } from "../../modules/order";
import { env } from "#env";
import { Hono } from "hono";
import { z } from "zod";
import { buildSignString, hmacSha256Hex } from "#library/signature";
import { requirePermission, type AuthContext } from "../../middlewares/auth";
import { errorHandler } from "../../middlewares/error-handler";
import { ManualOrderPage } from "../../views/shared/manual-order";
import { ordersRouter } from "./index";

export const testNotifyPath = "/test/notify";
const testNotifyUrl = new URL(testNotifyPath, env.APP_URL).href;
const apiPath = "/api/payin";
const signedApi = new Hono().onError(errorHandler).route("/api", ordersRouter);
const form = z.object({
  app_id: z.string().min(1).max(32),
  product_code: z.string().min(1).max(64),
  amount: z.coerce.number().int().min(1).max(2147483647),
  request_id: z.uuid(),
});

function failure(code: number, reason?: string) {
  if (code === 40203) return "该请求已提交，以下为原订单信息，请勿重复支付。";
  if (code === 40201) return "当前应用未获授权，请重新选择主通道。";
  if (code === 50001 && reason === "no_route") return "没有可用路由，请检查通道、网关及币种配置。";
  if (code === 50001) return "网关未返回有效支付结果，请按商户单号核实受理状态，避免重复建单。";
  if (code === 40010) return "参数校验失败，请检查返回结果中的字段说明。";
  return `建单失败（错误码 ${code}），请核对订单记录后再试。`;
}

export function testOrdersRouter(scope: "admin" | "merchant") {
  const router = new Hono<AuthContext>();
  if (scope === "admin") router.use("/test-orders", requirePermission("order.test.create"));
  router.on(["GET", "POST"], "/test-orders", async (c) => {
    const user = c.get("user");
    const merchantId = scope === "merchant" ? user.merchant_id : undefined;
    if (scope === "merchant" && !merchantId) return c.text("Forbidden", 403);
    const posted = c.req.method === "POST";
    const fields = posted ? await c.req.parseBody() : c.req.query();
    const appId = typeof fields.app_id === "string" ? fields.app_id : undefined;
    const options = await checkoutOptions(merchantId ?? undefined, appId);
    const render = (error?: string, response?: unknown, merchantNo?: string, payUrl?: string | null) =>
      c.render(<ManualOrderPage {...options} scope={scope} error={error} response={response}
        notifyUrl={testNotifyUrl} merchantNo={merchantNo} payUrl={payUrl}
        product={typeof fields.product_code === "string" ? fields.product_code : undefined}
        amount={posted && typeof fields.amount === "string" ? fields.amount : "100"} />,
        { title: "手动建单", user });
    if (!posted) return render();
    const parsed = form.safeParse(fields);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      if (field === "request_id") return render("表单已失效，请重新提交。");
      if (field === "amount") return render("金额必须是 1 至 2147483647 之间的整数，单位为分。");
      return render("请选择商户应用和已授权的主通道。");
    }
    const input = parsed.data;
    if (options.app?.app_id !== input.app_id) return render("应用已停用或无权使用，请重新选择。");
    if (!options.choices.some((p) => p.code === input.product_code)) return render("所选主通道未授权或已停用。");
    const app = await checkoutCredentials(merchantId ?? undefined, input.app_id);
    if (!app) return render("应用已不可用，请重新选择。");
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = {
      merchant_no: `TEST-${input.request_id}`,
      product_code: input.product_code,
      amount: input.amount,
      notify_url: testNotifyUrl,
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
    const result = await response.json() as { code: number; details?: { reason?: string } };
    const order = await ordersService.getByMerchantNo(options.app.merchant_id, body.merchant_no);
    const gateway = order && order.app_id === input.app_id
      ? { order_no: order.order_no, gateway_no: order.gateway_no, pay_url: order.pay_url, pay_status: order.pay_status }
      : null;
    return render(result.code ? failure(result.code, result.details?.reason) : undefined,
      { ...result, gateway }, body.merchant_no, result.code === 0 ? gateway?.pay_url : null);
  });
  return router;
}
