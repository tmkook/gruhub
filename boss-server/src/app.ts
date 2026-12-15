import { Hono } from "hono";
import { env } from "#env";
import { isValidStyle } from "#library/preferences";
import { errorHandler, notFoundHandler } from "./middlewares/error-handler";
import { adminRouter } from "./routes/admin";
import { merchantRouter } from "./routes/merchant";
import { gatewayOrdersRouter } from "./routes/callback";
import { testNotifyPath } from "./routes/order/test";
import { ordersRouter } from "./routes/order";
import { requestId } from "hono/request-id";
import { accessLog } from "./middlewares/logger";

/** 纯 Hono 实例组装：不包含任务逻辑，也不启动服务 */
export const app = new Hono();

app.use(requestId(), accessLog);
app.onError(errorHandler);
app.notFound(notFoundHandler);

app.get("/healthz", (c) => c.json({ ok: true, env: env.NODE_ENV }));

app.on(["GET", "POST"], testNotifyPath, (c) => c.text("success"));

// 主题风格样式（src/styles/themes/*.css → public/static/themes/*.css）
app.get("/static/themes/:file", async (c) => {
  const style = c.req.param("file").replace(/\.css$/, "");
  if (!isValidStyle(style)) return c.notFound();
  const file = Bun.file(`./public/static/themes/${style}.css`);
  if (!(await file.exists())) {
    return c.text("/* css not built: run bun run css:build */", 404);
  }
  return new Response(file, {
    headers: {
      "content-type": "text/css; charset=utf-8",
      "cache-control": "no-cache, must-revalidate",
    },
  });
});

for (const [name, path] of Object.entries({
  "flatpickr.min.js": "flatpickr/dist/flatpickr.min.js",
  "flatpickr.min.css": "flatpickr/dist/flatpickr.min.css",
  "basecoat.min.js": "basecoat-css/dist/js/basecoat.min.js",
  "sidebar.min.js": "basecoat-css/dist/js/sidebar.min.js",
}))
  app.get(
    "/static/vendor/" + name,
    () =>
      new Response(Bun.file("./node_modules/" + path), {
        headers: {
          "cache-control": "no-cache, must-revalidate",
          "content-type": name.endsWith(".js")
            ? "text/javascript; charset=utf-8"
            : "text/css; charset=utf-8",
        },
      }),
  );

// 商户对接 API（/api/payin、/api/payout、/api/order，HMAC 签名）
app.route("/api", ordersRouter);

// 上游网关回调（/api/callback，验签由适配器实现）
app.route("/api", gatewayOrdersRouter);

// 管理后台 / 商户后台（JSX SSR）
app.route("/admin", adminRouter);
app.route("/merchant", merchantRouter);
