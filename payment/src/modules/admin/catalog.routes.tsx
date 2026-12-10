import { Hono } from "hono";
import {
  hasPermission,
  requirePermission,
  type AuthContext,
} from "../../middlewares/auth.middleware";
import { catalogService } from "../../services/catalog.service";
import { portalService } from "../../services/portal.service";
import { routingService } from "../../services/routing.service";
import { ChannelsPage } from "../../views/admin/channels";
import { GatewaysPage } from "../../views/admin/gateways";
import { InterfacesPage } from "../../views/admin/interfaces";
import { ProductsPage } from "../../views/admin/products";
import {
  bindChannelSchema,
  bindGatewaySchema,
  channelCreateSchema,
  channelUpdateSchema,
  firstIssue,
  gatewayAdapterSchema,
  gatewayCreateSchema,
  gatewayUpdateSchema,
  interfaceCreateSchema,
  interfaceUpdateSchema,
  productCreateSchema,
  productUpdateSchema,
} from "./admin.schema";
import {
  errorMessage,
  errorRedirect,
  formValues,
  noticeRedirect,
  parseBool,
  parseId,
  parseIds,
  parseJsonObject,
  parsePagination,
} from "./admin.utils";

export const catalogRouter = new Hono<AuthContext>();

catalogRouter.get(
  "/products",
  requirePermission("product.manage.view"),
  async (c) => {
    const filters = {
      direction: c.req.query("direction"),
      q: c.req.query("q")?.trim() || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
      enabled: c.req.query("enabled") || undefined,
    };
    const [products, channels] = await Promise.all([
      catalogService.listProducts({
        q: filters.q,
        direction: filters.direction === "payin" || filters.direction === "payout" ? filters.direction : undefined,
        id: parseId(filters.id),
        created_from: filters.created_from,
        created_to: filters.created_to,
        updated_from: filters.updated_from,
        updated_to: filters.updated_to,
        trash: filters.trash,
        enabled: parseBool(filters.enabled),
      }),
      catalogService.listChannels({ enabled: true }),
    ]);
    return c.render(
      <ProductsPage
        products={products}
        channels={channels}
        filters={filters}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "product.manage.write")}
      />,
      { title: "主通道管理", user: c.get("user") },
    );
  },
);

catalogRouter.post(
  "/products",
  requirePermission("product.manage.write"),
  async (c) => {
    const parsed = productCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/products", firstIssue(parsed.error)), 303);
    }
    try {
      await catalogService.createProduct(parsed.data);
      return c.redirect(noticeRedirect("/admin/products", "产品已创建"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/products", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/products/:id/update",
  requirePermission("product.manage.write"),
  async (c) => {
    const parsed = productUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/products", firstIssue(parsed.error)), 303);
    }
    try {
      await catalogService.updateProduct(Number(c.req.param("id")), parsed.data);
      return c.redirect(noticeRedirect("/admin/products", "产品已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/products", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/products/:id/delete",
  requirePermission("product.manage.write"),
  async (c) => {
    try {
      await catalogService.removeProduct(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/products", "产品已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/products", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/products/bulk-delete",
  requirePermission("product.manage.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const deleted = await catalogService.removeProducts(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/products",
        `已删除 ${deleted} 个产品，跳过 ${ids.length - deleted} 个`,
      ),
      303,
    );
  },
);

catalogRouter.post(
  "/products/:id/channels",
  requirePermission("product.manage.write"),
  async (c) => {
    const id = Number(c.req.param("id"));
    const parsed = bindChannelSchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/products", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await catalogService.bindChannel({ product_id: id, ...parsed.data });
      return c.redirect(noticeRedirect("/admin/products", "子通道关联已保存"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/products", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/products/channels/:id/delete",
  requirePermission("product.manage.write"),
  async (c) => {
    try {
      await catalogService.unbindChannel(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/products", "通道已解绑"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/products", errorMessage(err)), 303);
    }
  },
);

catalogRouter.get(
  "/channels",
  requirePermission("channel.manage.view"),
  async (c) => {
    const filters = {
      direction: c.req.query("direction"),
      q: c.req.query("q")?.trim() || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
      enabled: c.req.query("enabled") || undefined,
    };
    const [channels, gateways] = await Promise.all([
      catalogService.listChannels({
        q: filters.q,
        direction: filters.direction === "payin" || filters.direction === "payout" ? filters.direction : undefined,
        id: parseId(filters.id),
        created_from: filters.created_from,
        created_to: filters.created_to,
        updated_from: filters.updated_from,
        updated_to: filters.updated_to,
        trash: filters.trash,
        enabled: parseBool(filters.enabled),
      }),
      routingService.listGatewayOptions(),
    ]);
    return c.render(
      <ChannelsPage
        channels={channels}
        gateways={gateways}
        filters={filters}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "channel.manage.write")}
      />,
      { title: "子通道管理", user: c.get("user") },
    );
  },
);

catalogRouter.post(
  "/channels",
  requirePermission("channel.manage.write"),
  async (c) => {
    const parsed = channelCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/channels", firstIssue(parsed.error)), 303);
    }
    try {
      await catalogService.createChannel(parsed.data);
      return c.redirect(noticeRedirect("/admin/channels", "通道已创建"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/channels", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/channels/:id/update",
  requirePermission("channel.manage.write"),
  async (c) => {
    const parsed = channelUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/channels", firstIssue(parsed.error)), 303);
    }
    try {
      await catalogService.updateChannel(Number(c.req.param("id")), parsed.data);
      return c.redirect(noticeRedirect("/admin/channels", "通道已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/channels", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/channels/:id/delete",
  requirePermission("channel.manage.write"),
  async (c) => {
    try {
      await catalogService.removeChannel(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/channels", "通道已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/channels", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/channels/bulk-delete",
  requirePermission("channel.manage.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const deleted = await catalogService.removeChannels(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/channels",
        `已删除 ${deleted} 个通道，跳过 ${ids.length - deleted} 个`,
      ),
      303,
    );
  },
);

catalogRouter.post(
  "/channels/:id/gateways",
  requirePermission("channel.manage.write"),
  async (c) => {
    const id = Number(c.req.param("id"));
    const parsed = bindGatewaySchema.safeParse(formValues(await c.req.parseBody()));
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/channels", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      const { allowed_amount: rawAllowed, ...rest } = parsed.data;
      const allowedAmount = rawAllowed.trim() ? rawAllowed.trim().split(/[\s,，]+/).map(Number) : [];
      if (allowedAmount.some((amount) => !Number.isInteger(amount) || amount <= 0 || amount > 2_147_483_647)) {
        return c.redirect(errorRedirect("/admin/channels", "指定金额必须为有效的正整数（分）"), 303);
      }
      if (allowedAmount.length === 0 && rest.max_amount > 0 && rest.min_amount > rest.max_amount) {
        return c.redirect(errorRedirect("/admin/channels", "最小金额不能超过最大金额"), 303);
      }
      await catalogService.bindGateway({
        channel_id: id,
        ...rest,
        allowed_amount: allowedAmount.length ? [...new Set(allowedAmount)] : null,
      });
      return c.redirect(noticeRedirect("/admin/channels", "网关关联已保存"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/channels", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/channels/gateways/:id/delete",
  requirePermission("channel.manage.write"),
  async (c) => {
    try {
      await catalogService.unbindGateway(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/channels", "网关已解绑"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/channels", errorMessage(err)), 303);
    }
  },
);

catalogRouter.get(
  "/gateways",
  requirePermission("gateway.manage.view"),
  async (c) => {
    const filters = {
      q: c.req.query("q")?.trim() || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
      enabled: c.req.query("enabled") || undefined,
      direction: c.req.query("direction") || undefined,
    };
    const { page, limit } = parsePagination(c.req.query());
    const [result, interfaces] = await Promise.all([
      portalService.listGateways({
        q: filters.q,
        page,
        limit,
        id: parseId(filters.id),
        created_from: filters.created_from,
        created_to: filters.created_to,
        updated_from: filters.updated_from,
        updated_to: filters.updated_to,
        trash: filters.trash,
        enabled: parseBool(filters.enabled),
        direction: filters.direction,
      }),
      catalogService.interfaceOptions(),
    ]);
    return c.render(
      <GatewaysPage
        result={result}
        filters={filters}
        interfaces={interfaces}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "gateway.manage.write")}
      />,
      { title: "网关管理", user: c.get("user") },
    );
  },
);

catalogRouter.post(
  "/gateways",
  requirePermission("gateway.manage.write"),
  async (c) => {
    const parsed = gatewayCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/gateways", firstIssue(parsed.error)), 303);
    }
    const adapterConfig = parseJsonObject(parsed.data.adapter_config);
    if (!adapterConfig) {
      return c.redirect(errorRedirect("/admin/gateways", "adapter_config 必须是 JSON 对象"), 303);
    }
    try {
      const { adapter_config: _ignored, ...rest } = parsed.data;
      await routingService.createGateway({ ...rest, adapter_config: adapterConfig });
      return c.redirect(noticeRedirect("/admin/gateways", "网关已创建"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/gateways", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/gateways/:id/update",
  requirePermission("gateway.manage.write"),
  async (c) => {
    const parsed = gatewayUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/gateways", firstIssue(parsed.error)), 303);
    }
    try {
      const { adapter_config: _ignored, ...rest } = parsed.data;
      const existing = await portalService.listGateways({
        page: 1,
        limit: 1,
        id: Number(c.req.param("id")),
      });
      const gateway = existing.items[0];
      if (!gateway) throw new Error("网关不存在");
      await routingService.updateGateway(gateway.id, {
        ...rest,
        adapter_config: gateway.adapter_config,
      });
      return c.redirect(noticeRedirect("/admin/gateways", "网关已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/gateways", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/gateways/:id/adapter",
  requirePermission("gateway.manage.write"),
  async (c) => {
    const parsed = gatewayAdapterSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(errorRedirect("/admin/gateways", firstIssue(parsed.error)), 303);
    }
    const adapterConfig = parseJsonObject(parsed.data.adapter_config);
    if (!adapterConfig) {
      return c.redirect(errorRedirect("/admin/gateways", "adapter_config 必须是 JSON 对象"), 303);
    }
    try {
      await updateGatewayAdapter(
        Number(c.req.param("id")),
        parsed.data.adapter_uri,
        adapterConfig,
      );
      return c.redirect(noticeRedirect("/admin/gateways", "适配器配置已保存"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/gateways", errorMessage(err)), 303);
    }
  },
);

async function updateGatewayAdapter(
  id: number,
  adapterUri: string,
  adapterConfig: Record<string, unknown>,
) {
  const existing = await portalService.listGateways({ page: 1, limit: 1, id });
  const gateway = existing.items[0];
  if (!gateway) throw new Error("网关不存在");
  await routingService.updateGateway(id, {
    name: gateway.name,
    currency: gateway.currency,
    direction: gateway.direction as "payin" | "payout",
    pay_type: gateway.pay_type,
    fee_rate: gateway.fee_rate,
    fee_fixed: gateway.fee_fixed,
    adapter_uri: adapterUri,
    adapter_config: adapterConfig,
  });
}

catalogRouter.post(
  "/gateways/:id/toggle",
  requirePermission("gateway.manage.write"),
  async (c) => {
    const body = await c.req.parseBody();
    await routingService.setGatewayEnabled(
      Number(c.req.param("id")),
      String(body.enabled) === "true",
    );
    return c.redirect("/admin/gateways", 303);
  },
);

catalogRouter.post(
  "/gateways/:id/delete",
  requirePermission("gateway.manage.write"),
  async (c) => {
    await routingService.removeGateway(Number(c.req.param("id")));
    return c.redirect("/admin/gateways", 303);
  },
);

catalogRouter.post(
  "/gateways/bulk-delete",
  requirePermission("gateway.manage.write"),
  async (c) => {
    const form = await c.req.formData();
    const ids = form
      .getAll("ids")
      .map((value) => Number(value))
      .filter((id) => Number.isInteger(id) && id > 0);
    await routingService.removeGateways(ids);
    return c.redirect("/admin/gateways", 303);
  },
);

catalogRouter.get(
  "/interfaces",
  requirePermission("interface.manage.view"),
  async (c) => {
    const filters = {
      q: c.req.query("q")?.trim() || undefined,
      id: c.req.query("id") || undefined,
      created_from: c.req.query("created_from") || undefined,
      created_to: c.req.query("created_to") || undefined,
      updated_from: c.req.query("updated_from") || undefined,
      updated_to: c.req.query("updated_to") || undefined,
      trash: c.req.query("trash") || undefined,
      enabled: c.req.query("enabled") || undefined,
    };
    const interfaces = await catalogService.listInterfaces({
      q: filters.q,
      id: parseId(filters.id),
      created_from: filters.created_from,
      created_to: filters.created_to,
      updated_from: filters.updated_from,
      updated_to: filters.updated_to,
      trash: filters.trash,
      enabled: parseBool(filters.enabled),
    });
    return c.render(
      <InterfacesPage
        interfaces={interfaces}
        filters={filters}
        error={c.req.query("error")}
        notice={c.req.query("notice")}
        canWrite={hasPermission(c, "interface.manage.write")}
      />,
      { title: "支付接口", user: c.get("user") },
    );
  },
);

catalogRouter.post(
  "/interfaces",
  requirePermission("interface.manage.write"),
  async (c) => {
    const parsed = interfaceCreateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/interfaces", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await catalogService.createInterface(parsed.data);
      return c.redirect(noticeRedirect("/admin/interfaces", "适配器已登记"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/interfaces", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/interfaces/:id/update",
  requirePermission("interface.manage.write"),
  async (c) => {
    const parsed = interfaceUpdateSchema.safeParse(
      formValues(await c.req.parseBody()),
    );
    if (!parsed.success) {
      return c.redirect(
        errorRedirect("/admin/interfaces", firstIssue(parsed.error)),
        303,
      );
    }
    try {
      await catalogService.updateInterface(Number(c.req.param("id")), parsed.data);
      return c.redirect(noticeRedirect("/admin/interfaces", "适配器已更新"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/interfaces", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/interfaces/:id/delete",
  requirePermission("interface.manage.write"),
  async (c) => {
    try {
      await catalogService.removeInterface(Number(c.req.param("id")));
      return c.redirect(noticeRedirect("/admin/interfaces", "适配器已删除"), 303);
    } catch (err) {
      return c.redirect(errorRedirect("/admin/interfaces", errorMessage(err)), 303);
    }
  },
);

catalogRouter.post(
  "/interfaces/bulk-delete",
  requirePermission("interface.manage.write"),
  async (c) => {
    const ids = parseIds(await c.req.formData());
    const result = await catalogService.removeInterfaces(ids);
    return c.redirect(
      noticeRedirect(
        "/admin/interfaces",
        `已删除 ${result.deleted} 个适配器，跳过 ${result.skipped} 个`,
      ),
      303,
    );
  },
);
