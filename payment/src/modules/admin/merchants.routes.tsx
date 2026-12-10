import { Hono, type Context } from "hono";
import {
  hasPermission,
  requirePermission,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { catalogService } from "../../services/catalog.service";
import {
  MerchantEmailTakenError,
  MerchantUsernameTakenError,
  merchantsService,
} from "../../services/merchants.service";
import { portalService } from "../../services/portal.service";
import { walletsService } from "../../services/wallets.service";
import { AppsPage } from "../../views/admin/apps";
import { BillsPage } from "../../views/admin/bills";
import { MerchantDetailPage } from "../../views/admin/merchant-detail";
import { MerchantsPage } from "../../views/admin/merchants";
import { StatsPage } from "../../views/admin/stats";
import { WalletsPage } from "../../views/admin/wallets";
import {
  appCreateSchema,
  appUpdateSchema,
  bindMerchantProductSchema,
  merchantProductRatesSchema,
  firstIssue,
  merchantCreateSchema,
  merchantUpdateSchema,
  walletChangeSchema,
} from "./admin.schema";
import {
  errorMessage,
  errorRedirect,
  formValues,
  noticeRedirect,
  parseBool,
  parseId,
  parseIds,
  parseIpList,
  parsePagination,
} from "./admin.utils";

export const merchantsRouter = new Hono<AuthContext>();

async function loadMerchantDetail(id: number) {
  const merchant = await merchantsService.findById(id);
  if (!merchant) return null;
  const [wallets, apps, products, payinOptions, payoutOptions] = await Promise.all([
    walletsService.availableBalances(id),
    merchantsService.listApps(id),
    merchantsService.listProducts(id),
    catalogService.listRoutableProducts(merchant.currency, "payin"),
    catalogService.listRoutableProducts(merchant.currency, "payout"),
  ]);
  return {
    merchant,
    wallets: wallets.map((wallet) => ({
      ...wallet,
      merchant_name: merchant.full_name,
    })),
    apps,
    products,
    productOptions: { payin: payinOptions, payout: payoutOptions },
  };
}

merchantsRouter.get(
  "/merchants",
  requirePermission("merchant.manage.view"),
  async (c) => {
    const filters = {
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
      enabled: c.req.query("enabled") || undefined,
    };
    const { page, limit } = parsePagination(c.req.query());
    const result = await portalService.listMerchants({
      page,
      limit,
      id: parseId(filters.id),
      created_from: filters.created_from,
      created_to: filters.created_to,
      updated_from: filters.updated_from,
      updated_to: filters.updated_to,
      trash: filters.trash,
      enabled: parseBool(filters.enabled),
    });

    return c.render(
      <MerchantsPage
        result={result}
        filters={filters}
        error={c.req.query("error")}
        canWrite={hasPermission(c, "merchant.manage.write")}
      />,
      { title: "商户管理", user: c.get("user") },
    );
  },
);

merchantsRouter.post(
  "/merchants",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const parsed = merchantCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/merchants", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      const merchant = await merchantsService.create(parsed.data);
      const data = await loadMerchantDetail(merchant.id);
      if (!data) {
        return c.redirect(
          noticeRedirect("/admin/merchants", "商户已创建"),
          303,
        );
      }
      const defaultApp = data.apps.find((app) => app.app_name === "default") ??
        data.apps[0];
      return c.render(
        <MerchantDetailPage
          {...data}
          secret={
            defaultApp
              ? { app_id: defaultApp.app_id, app_key: defaultApp.app_key }
              : null
          }
          canWrite={hasPermission(c, "merchant.manage.write")}
        />,
        { title: `商户 ${data.merchant.full_name}`, user: c.get("user") },
      );
    } catch (err) {
      if (err instanceof MerchantUsernameTakenError) {
        return c.redirect(errorRedirect("/admin/merchants", "登录名已存在"), 303);
      }
      if (err instanceof MerchantEmailTakenError) {
        return c.redirect(errorRedirect("/admin/merchants", "登录邮箱已存在"), 303);
      }
      return c.redirect(errorRedirect("/admin/merchants", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.get(
  "/merchants/:id",
  requirePermission("merchant.manage.view"),
  async (c) => {
    const data = await loadMerchantDetail(Number(c.req.param("id")));
    if (!data) return c.text("Not Found", 404);
    return c.render(
      <MerchantDetailPage
        {...data}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "merchant.manage.write")}
      />,
      { title: `商户 ${data.merchant.full_name}`, user: c.get("user") },
    );
  },
);

merchantsRouter.post(
  "/merchants/:id/update",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const id = Number(c.req.param("id"));
    const parsed = merchantUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect(`/admin/merchants/${id}`, firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await merchantsService.update(id, parsed.data);
      return c.redirect(
        noticeRedirect(`/admin/merchants/${id}`, "商户资料已更新"),
        303,
      );
    } catch (err) {
      return c.redirect(
        errorRedirect(`/admin/merchants/${id}`, errorMessage(err)),
        303,
      );
    }
  },
);

merchantsRouter.post(
  "/merchants/:id/toggle",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const body = await c.req.parseBody();
    await merchantsService.setEnabled(
      Number(c.req.param("id")),
      String(body.enabled) === "true",
    );
    return c.redirect("/admin/merchants", 303);
  },
);

merchantsRouter.post(
  "/merchants/:id/delete",
  requirePermission("merchant.manage.write"),
  async (c) => {
    await merchantsService.remove(Number(c.req.param("id")));
    return c.redirect("/admin/merchants", 303);
  },
);

merchantsRouter.post(
  "/merchants/bulk-delete",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const form = await c.req.formData();
    const ids = form
      .getAll("ids")
      .map((value) => Number(value))
      .filter((id) => Number.isInteger(id) && id > 0);
    await merchantsService.removeMany(ids);
    return c.redirect("/admin/merchants", 303);
  },
);

merchantsRouter.post(
  "/merchants/:id/recharge",
  requirePermission("merchant.manage.write"),
  async (c) => {
    return changeWallet(c, "deposit");
  },
);

merchantsRouter.post(
  "/merchants/:id/adjust",
  requirePermission("merchant.manage.write"),
  async (c) => {
    return changeWallet(c, "adjustment");
  },
);

async function changeWallet(
  c: Context<AuthContext>,
  eventType: "deposit" | "adjustment",
) {
  const id = Number(c.req.param("id"));
  const body = formValues(await c.req.parseBody());
  const parsed = walletChangeSchema.safeParse({
    amount: body.amount,
    remark: body.remark,
  });
  if (!parsed.success) {
    return c.redirect(
      errorRedirect(`/admin/merchants/${id}`, firstIssue(parsed.error)),
      303,
    );
  }
  try {
    await walletsService.changeBalance({
      merchant_id: id,
      currency: body.currency || "USD",
      amount: parsed.data.amount,
      event_type: eventType,
      remark: parsed.data.remark || (eventType === "deposit" ? "后台充值" : "人工调整"),
    });
    return c.redirect(
      noticeRedirect(`/admin/merchants/${id}`, "钱包余额已更新"),
      303,
    );
  } catch (err) {
    return c.redirect(
      errorRedirect(`/admin/merchants/${id}`, errorMessage(err)),
      303,
    );
  }
}

merchantsRouter.post(
  "/merchants/:id/apps",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const id = Number(c.req.param("id"));
    const parsed = appUpdateSchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) {
      return c.redirect(
        errorRedirect(`/admin/merchants/${id}`, firstIssue(parsed.error)),
        303,
      );
    }
    try {
      const app = await merchantsService.createApp({
        merchant_id: id,
        app_name: parsed.data.app_name,
        notify_url: parsed.data.notify_url,
        allowed_ips: parseIpList(parsed.data.allowed_ips),
        remark: parsed.data.remark,
      });
      const data = await loadMerchantDetail(id);
      if (!data) return c.text("Not Found", 404);
      return c.render(
        <MerchantDetailPage
          {...data}
          secret={{ app_id: app.app_id, app_key: app.app_key }}
          canWrite
        />,
        { title: `商户 ${data.merchant.full_name}`, user: c.get("user") },
      );
    } catch (err) {
      return c.redirect(
        errorRedirect(`/admin/merchants/${id}`, errorMessage(err)),
        303,
      );
    }
  },
);

merchantsRouter.post(
  "/merchants/:id/products",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const id = Number(c.req.param("id"));
    const parsed = bindMerchantProductSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect(`/admin/merchants/${id}`, firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await merchantsService.bindProduct({ merchant_id: id, ...parsed.data, enabled: true });
      return c.redirect(
        noticeRedirect(`/admin/merchants/${id}`, "主通道已授权"),
        303,
      );
    } catch (err) {
      return c.redirect(
        errorRedirect(`/admin/merchants/${id}`, errorMessage(err)),
        303,
      );
    }
  },
);

merchantsRouter.post(
  "/merchants/:id/products/:pid/rates",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const merchantId = parseId(c.req.param("id"));
    const bindingId = parseId(c.req.param("pid"));
    const target = `/admin/merchants/${merchantId ?? ""}`;
    const parsed = merchantProductRatesSchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) return c.redirect(errorRedirect(target, firstIssue(parsed.error)), 303);
    if (!merchantId || !bindingId || !(await merchantsService.updateProductRates(merchantId, bindingId, parsed.data))) {
      return c.redirect(errorRedirect(target, "授权不存在"), 303);
    }
    return c.redirect(noticeRedirect(target, "授权费率已更新"), 303);
  },
);

merchantsRouter.post(
  "/merchants/:id/products/:pid/delete",
  requirePermission("merchant.manage.write"),
  async (c) => {
    const id = Number(c.req.param("id"));
    const bindingId = parseId(c.req.param("pid"));
    if (!Number.isInteger(id) || !bindingId || !(await merchantsService.unbindProduct(id, bindingId))) {
      return c.redirect(errorRedirect(`/admin/merchants/${id}`, "授权不存在"), 303);
    }
    return c.redirect(
      noticeRedirect(`/admin/merchants/${id}`, "主通道已解绑"),
      303,
    );
  },
);

merchantsRouter.get(
  "/apps",
  requirePermission("merchant.app.view"),
  async (c) => {
    const filters = {
      merchant_id: c.req.query("merchant_id") || undefined,
      app_id: c.req.query("app_id") || undefined,
      enabled: c.req.query("enabled") || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
    };
    const [apps, merchants] = await Promise.all([
      merchantsService.listAllApps({
        merchant_id: parseId(filters.merchant_id),
        app_id: filters.app_id,
        enabled: parseBool(filters.enabled),
        id: parseId(filters.id),
        created_from: filters.created_from,
        created_to: filters.created_to,
        updated_from: filters.updated_from,
        updated_to: filters.updated_to,
        trash: filters.trash,
      }),
      merchantsService.options(),
    ]);
    return c.render(
      <AppsPage
        apps={apps}
        merchants={merchants}
        filters={filters}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "merchant.app.write")}
      />,
      { title: "商户应用", user: c.get("user") },
    );
  },
);

merchantsRouter.post(
  "/apps",
  requirePermission("merchant.app.write"),
  async (c) => {
    const parsed = appCreateSchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/apps", firstIssue(parsed.error)), 303);
    }
    try {
      const app = await merchantsService.createApp({
        merchant_id: parsed.data.merchant_id,
        app_name: parsed.data.app_name,
        notify_url: parsed.data.notify_url,
        allowed_ips: parseIpList(parsed.data.allowed_ips),
        remark: parsed.data.remark,
      });
      const [apps, merchants] = await Promise.all([
        merchantsService.listAllApps({}),
        merchantsService.options(),
      ]);
      return c.render(
        <AppsPage
          apps={apps}
          merchants={merchants}
          filters={{}}
          secret={{ app_id: app.app_id, app_key: app.app_key }}
          canWrite
        />,
        { title: "商户应用", user: c.get("user") },
      );
    } catch (err) {
      return c.redirect(errorRedirect("/admin/apps", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.post(
  "/apps/:id/update",
  requirePermission("merchant.app.write"),
  async (c) => {
    const parsed = appUpdateSchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/apps", firstIssue(parsed.error)), 303);
    }
    try {
      await merchantsService.updateApp(Number(c.req.param("id")), {
        app_name: parsed.data.app_name,
        notify_url: parsed.data.notify_url,
        allowed_ips: parseIpList(parsed.data.allowed_ips),
        remark: parsed.data.remark,
      });
      return c.redirect(noticeRedirect("/admin/apps", "应用已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/apps", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.post(
  "/apps/:id/reset",
  requirePermission("merchant.app.write"),
  async (c) => {
    try {
      const app = await merchantsService.resetAppKey(Number(c.req.param("id")));
      const [apps, merchants] = await Promise.all([
        merchantsService.listAllApps({}),
        merchantsService.options(),
      ]);
      return c.render(
        <AppsPage
          apps={apps}
          merchants={merchants}
          filters={{}}
          secret={{ app_id: app.app_id, app_key: app.app_key }}
          canWrite
        />,
        { title: "商户应用", user: c.get("user") },
      );
    } catch (err) {
      return c.redirect(errorRedirect("/admin/apps", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.post(
  "/apps/:id/toggle",
  requirePermission("merchant.app.write"),
  async (c) => {
    const body = await c.req.parseBody();
    try {
      await merchantsService.setAppEnabled(
        Number(c.req.param("id")),
        String(body.enabled) === "true",
      );
      return c.redirect("/admin/apps", 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/apps", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.post(
  "/apps/:id/delete",
  requirePermission("merchant.app.write"),
  async (c) => {
    try {
      await merchantsService.removeApp(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/apps", "应用已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/apps", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.post(
  "/apps/bulk-delete",
  requirePermission("merchant.app.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const deleted = await merchantsService.removeApps(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/apps",
        `已删除 ${deleted} 个应用，跳过 ${ids.length - deleted} 个`,
      ),
      303,
    );
  },
);

merchantsRouter.get(
  "/stats",
  requirePermission("merchant.stats.view"),
  async (c) => {
    const stats = await portalService.latestStats();
    return c.render(<StatsPage statDate={stats.stat_date} rows={stats.rows} />, {
      title: "商户统计",
      user: c.get("user"),
    });
  },
);

merchantsRouter.get(
  "/wallets",
  requirePermission("merchant.wallet.view"),
  async (c) => {
    const filters = {
      merchant_id: c.req.query("merchant_id") || undefined,
      enabled: c.req.query("enabled") || undefined,
      currency: c.req.query("currency") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
    };
    const [wallets, merchants] = await Promise.all([
      walletsService.list({
        merchant_id: parseId(filters.merchant_id),
        enabled: parseBool(filters.enabled),
        currency: filters.currency,
        updated_from: filters.updated_from,
        updated_to: filters.updated_to,
        trash: filters.trash,
      }),
      merchantsService.options(),
    ]);
    return c.render(
      <WalletsPage
        wallets={wallets}
        merchants={merchants}
        filters={filters}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "merchant.wallet.write")}
      />,
      { title: "商户钱包", user: c.get("user") },
    );
  },
);

merchantsRouter.post(
  "/wallets/:id/recharge",
  requirePermission("merchant.wallet.write"),
  async (c) => {
    return changeWalletById(c, "deposit");
  },
);

merchantsRouter.post(
  "/wallets/:id/adjust",
  requirePermission("merchant.wallet.write"),
  async (c) => {
    return changeWalletById(c, "adjustment");
  },
);

async function changeWalletById(
  c: Context<AuthContext>,
  eventType: "deposit" | "adjustment",
) {
  const wallet = await walletsService.findById(Number(c.req.param("id")));
  if (!wallet) {
    return c.redirect(errorRedirect("/admin/wallets", "钱包不存在"), 303);
  }
  const body = formValues(await c.req.parseBody());
  const parsed = walletChangeSchema.safeParse({
    amount: body.amount,
    remark: body.remark,
  });
  if (!parsed.success) {
    return c.redirect(
      errorRedirect("/admin/wallets", firstIssue(parsed.error)),
      303,
    );
  }
  try {
    await walletsService.changeBalance({
      merchant_id: wallet.id,
      currency: wallet.currency,
      amount: parsed.data.amount,
      event_type: eventType,
      remark: parsed.data.remark || (eventType === "deposit" ? "后台充值" : "人工调整"),
    });
    return c.redirect(noticeRedirect("/admin/wallets", "钱包余额已更新"), 303);
  } catch (err) {
    return c.redirect(errorRedirect("/admin/wallets", errorMessage(err)), 303);
  }
}

merchantsRouter.post(
  "/wallets/:id/toggle",
  requirePermission("merchant.wallet.write"),
  async (c) => {
    const body = await c.req.parseBody();
    try {
      await walletsService.setEnabled(
        Number(c.req.param("id")),
        String(body.enabled) === "true",
      );
      return c.redirect("/admin/wallets", 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/wallets", errorMessage(err)), 303);
    }
  },
);

merchantsRouter.get(
  "/bills",
  requirePermission("merchant.bill.view"),
  async (c) => {
    const filters = {
      merchant_id: c.req.query("merchant_id") || undefined,
      event_type: c.req.query("event_type") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
    };
    const { page, limit } = parsePagination(c.req.query());
    const [result, merchants] = await Promise.all([
      walletsService.listLedgers({
        page,
        limit,
        merchant_id: parseId(filters.merchant_id),
        event_type: filters.event_type,
        created_from: filters.created_from,
        created_to: filters.created_to,
      }),
      merchantsService.options(),
    ]);
    return c.render(
      <BillsPage
        result={result}
        merchants={merchants}
        filters={filters}
        error={c.req.query("error")}
      />,
      { title: "商户账单", user: c.get("user") },
    );
  },
);
