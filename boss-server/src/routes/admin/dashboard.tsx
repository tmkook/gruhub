import { Hono } from "hono";
import { dayStart, formatStatDate, yesterdayStatDate } from "#library/timezone";
import { hasPermission, requirePermission, type AuthContext } from "../../middlewares/auth";
import { analyticsService, dailyStats } from "../../modules/statistics/analytics";
import { merchantsService } from "../../modules/merchant";
import { gatewayService } from "../../modules/gateway";
import { settingsService } from "../../modules/system/settings";
import { DashboardPage } from "../../views/admin/dashboards";
import { StatsPage } from "../../views/admin/stats";
import { parseId, parsePagination } from "./utils";

export const dashboardRouter = new Hono<AuthContext>();

const boards = [
  ["system", "系统看板", "dashboard.system.view"],
  ["merchants", "商户看板", "dashboard.merchant.view"],
  ["gateways", "网关看板", "dashboard.gateway.view"],
] as const;

for (const [board, title, permission] of boards) {
  dashboardRouter.get("/dashboard/" + board, requirePermission(permission), async (c) => {
    const query = c.req.query();
    const [currencies, options] = await Promise.all([
      settingsService.getSupportedCurrencies(),
      board === "gateways" ? gatewayService.listGatewayOptions() :
        board === "merchants" ? merchantsService.options() : [],
    ]);
    const currency = query.currency && currencies.includes(query.currency)
      ? query.currency : currencies.includes("CNY") ? "CNY" : currencies[0] ?? "CNY";
    const days = query.days === "30" ? 30 : 7;
    const id = board === "system" ? undefined : parseId(query.id);
    const result = await analyticsService.board({ board, days, currency, id });
    return c.render(
      <DashboardPage {...result} metric={query.metric} board={board} title={title} days={days} currency={currency}
        currencies={currencies} options={options} id={id} />,
      { title, user: c.get("user") },
    );
  });
}

function dateInput(text?: string) {
  return text?.replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3");
}

function statDate(normalized?: string) {
  if (!normalized) return undefined;
  const date = dayStart(normalized);
  const n = Number(normalized.replaceAll("-", ""));
  return date && formatStatDate(date) === n ? n : undefined;
}

for (const gateway of [false, true]) {
  const path = gateway ? "/stats/gateways" : "/stats";
  const title = gateway ? "网关统计" : "商户统计";
  const permission = gateway ? "dashboard.gateway.view" : "merchant.stats.view";
  dashboardRouter.get(path, requirePermission(permission), async (c) => {
    const query = c.req.query();
    const fromText = dateInput(query.from || query.date);
    const toText = dateInput(query.to || query.date);
    const from = statDate(fromText);
    const to = statDate(toText);
    if ((fromText && !from) || (toText && !to) || (from && to && from > to))
      return c.text("请选择有效的统计日期范围", 400);
    const key = gateway ? "gateway_id" : "merchant_id";
    const yesterday = yesterdayStatDate();
    const filters = { from: fromText, to: toText, [key]: query[key],
      currency: query.currency, direction: gateway ? undefined : query.direction };
    const [result, currencies, options] = await Promise.all([
      dailyStats({
        gateway, from, to: Math.min(to ?? yesterday, yesterday),
        id: parseId(query[key]), currency: query.currency, direction: filters.direction,
        ...parsePagination(query),
      }),
      settingsService.getSupportedCurrencies(),
      gateway ? gatewayService.listGatewayOptions() : merchantsService.options(),
    ]);
    return c.render(
      <StatsPage cutoff={yesterday} canViewBoard={hasPermission(c, gateway ? "dashboard.gateway.view" : "dashboard.merchant.view")}
        gateway={gateway} title={title} filters={filters} result={result}
        currencies={currencies} options={options} />,
      { title, user: c.get("user") },
    );
  });
}
