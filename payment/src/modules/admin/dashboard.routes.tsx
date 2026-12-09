import { Hono } from "hono";
import {
  requirePermission,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { analyticsService } from "../../services/analytics.service";
import {
  GatewaysDashboardPage,
  MerchantsDashboardPage,
  SystemDashboardPage,
} from "../../views/admin/dashboards";

export const dashboardRouter = new Hono<AuthContext>();

dashboardRouter.get(
  "/dashboard/gateways",
  requirePermission("dashboard.gateway.view"),
  async (c) => {
    const [summary, rows] = await Promise.all([
      analyticsService.summary(),
      analyticsService.byGateway(),
    ]);
    return c.render(
      <GatewaysDashboardPage summary={summary} rows={rows} />,
      { title: "网关看板", user: c.get("user") },
    );
  },
);

dashboardRouter.get(
  "/dashboard/merchants",
  requirePermission("dashboard.merchant.view"),
  async (c) => {
    const [summary, rows] = await Promise.all([
      analyticsService.summary(),
      analyticsService.byMerchant(),
    ]);
    return c.render(
      <MerchantsDashboardPage summary={summary} rows={rows} />,
      { title: "商户看板", user: c.get("user") },
    );
  },
);

dashboardRouter.get(
  "/dashboard/system",
  requirePermission("dashboard.system.view"),
  async (c) => {
    const [summary, byDirection] = await Promise.all([
      analyticsService.summary(),
      analyticsService.byDirection(),
    ]);
    return c.render(
      <SystemDashboardPage summary={summary} byDirection={byDirection} />,
      { title: "系统统计", user: c.get("user") },
    );
  },
);
