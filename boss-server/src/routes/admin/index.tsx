import { testOrdersRouter } from "../order/test";
import { Hono } from "hono";
import { jsxRenderer } from "hono/jsx-renderer";
import { requireAuth, requireStaff, type AuthContext } from "../../middlewares/auth";
import { analyticsService } from "../../modules/statistics/analytics";
import { healthService } from "../../modules/system/health";
import { DashboardPage } from "../../views/admin/dashboard";
import { adminMenusService } from "../../modules/system/menus";
import { AdminLayout } from "../../views/layouts";
import { catalogRouter } from "./catalog";
import { dashboardRouter } from "./dashboard";
import { merchantsRouter } from "./merchants";
import { ordersAdminRouter } from "./orders";
import { verificationRouter } from "./verification";
import { systemRouter } from "./system";
import { loginRouter } from "../login";
import { profileRouter } from "../profile";
const adminRouter = new Hono<AuthContext>();

adminRouter.route("/", loginRouter("admin"));
adminRouter.use("*", requireAuth("/admin/login"), requireStaff());
adminRouter.use(
  "*",
  jsxRenderer(async ({ children, title, user }, c) => {
    c.header("Cache-Control", "no-store");
    const url = new URL(c.req.url);
    return (
      <AdminLayout
        title={title}
        user={user}
        permissions={c.get("permissions") ?? []}
        menus={await adminMenusService.list()}
        path={url.pathname + url.search}
      >
        {children}
      </AdminLayout>
    );
  }),
);

adminRouter.get("/", async (c) => {
  const [health, summary] = await Promise.all([healthService.snapshot(), analyticsService.summary()]);
  return c.render(
    <DashboardPage user={c.get("user")} health={health} summary={summary} now={new Date()} />,
    { title: "主页", user: c.get("user") },
  );
});

adminRouter.route("/", profileRouter("admin"));
adminRouter.route("/", testOrdersRouter("admin"));
adminRouter.route("/", systemRouter);
adminRouter.route("/", verificationRouter);
adminRouter.route("/", dashboardRouter);
adminRouter.route("/", merchantsRouter);
adminRouter.route("/", catalogRouter);
adminRouter.route("/", ordersAdminRouter);

export { adminRouter };
