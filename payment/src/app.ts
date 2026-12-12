import { Hono } from "hono";
import { auth } from "./auth";
import { env } from "#env";
import { isValidStyle } from "#library/preferences";
import {
  errorHandler,
  notFoundHandler,
} from "./middlewares/error-handler.middleware";
import { adminRouter } from "./modules/admin/admin.index";
import { merchantRouter } from "./modules/merchant/merchant.index";
import {
  gatewayOrdersRouter,
  openOrdersRouter,
} from "./modules/orders/orders.index";

/** 纯 Hono 实例组装：不包含任务逻辑，也不启动服务 */
export const app = new Hono();

app.onError(errorHandler);
app.notFound(notFoundHandler);

app.get("/healthz", (c) => c.json({ ok: true, env: env.NODE_ENV }));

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

// Flatpickr（日期范围选择器）静态资源
app.get("/static/vendor/flatpickr.min.js", (c) =>
  new Response(Bun.file("./node_modules/flatpickr/dist/flatpickr.min.js"), {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-cache, must-revalidate",
    },
  }),
);
app.get("/static/vendor/flatpickr.min.css", (c) =>
  new Response(Bun.file("./node_modules/flatpickr/dist/flatpickr.min.css"), {
    headers: {
      "content-type": "text/css; charset=utf-8",
      "cache-control": "no-cache, must-revalidate",
    },
  }),
);

// Basecoat 运行时与 Sidebar 组件脚本（侧边栏移动端遮罩 / 开合 / 焦点管理）
app.get("/static/vendor/basecoat.min.js", (c) =>
  new Response(Bun.file("./node_modules/basecoat-css/dist/js/basecoat.min.js"), {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-cache, must-revalidate",
    },
  }),
);
app.get("/static/vendor/sidebar.min.js", (c) =>
  new Response(Bun.file("./node_modules/basecoat-css/dist/js/sidebar.min.js"), {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": "no-cache, must-revalidate",
    },
  }),
);

// 商户对接 API（/api/payin、/api/payout、/api/order，HMAC 签名）
app.route("/api", openOrdersRouter);

// 上游网关回调（/api/callback，验签由适配器实现）
app.route("/api", gatewayOrdersRouter);

// Better Auth（登录/注册/session）
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

// 管理后台 / 商户后台（JSX SSR）
app.route("/admin", adminRouter);
app.route("/merchant", merchantRouter);
