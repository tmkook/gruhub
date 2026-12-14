import { disconnectClients } from "../client/socket";
import { Hono } from "hono";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "#database";
import {
  clients,
  client_devices,
  client_device_accounts,
  gateways,
} from "#database/schema";
import {
  type AuthContext,
  hasPermission,
  requirePermission,
} from "../../middlewares/auth.middleware";
import {
  gatewayOptions,
  listUpstream,
  removeUpstream,
  testUpstreamAccount,
  upstreamPages,
  type Resource,
} from "../../services/upstream-admin.service";
import {
  recentBatches,
  startBatch,
} from "../../services/upstream-batch.service";
import { UpstreamPage } from "../../views/admin/upstream";
import { errorRedirect, noticeRedirect } from "./admin.utils";

export const upstreamRouter = new Hono<AuthContext>();
const int = z.coerce.number().int().min(0).max(2147483647);
const positive = int.min(1);
const name = z.string().trim().min(1).max(128);
const limits = z.object({
  nickname: name,
  min_amount: int,
  max_amount: int,
  daily_limit: int,
});
const validRange = (v: { min_amount: number; max_amount: number }) =>
  !v.max_amount || v.max_amount >= v.min_amount;
const clientCreate = limits
  .extend({
    gateway_id: positive,
    username: name,
    password: z.string().min(6).max(128),
  })
  .refine(validRange);
const pathFor = (kind: Resource) => `/admin/upstream/${kind}`;

for (const kind of Object.keys(upstreamPages) as Resource[]) {
  const { title, permission, table } = upstreamPages[kind];
  const path = pathFor(kind);
  upstreamRouter.get(
    `/upstream/${kind}`,
    requirePermission(permission + ".view"),
    async (c) => {
      const query = c.req.query();
      const page = positive.safeParse(query.page).data ?? 1;
      const limit = positive.max(100).safeParse(query.limit).data ?? 20;
      const write = hasPermission(c, permission + ".write");
      const [result, options, devices] = await Promise.all([
        listUpstream(kind, query, page, limit),
        gatewayOptions(),
        write && kind === "pool"
          ? db
              .select({
                id: client_devices.id,
                device_name: client_devices.device_name,
                gateway_id: client_devices.gateway_id,
              })
              .from(client_devices)
              .innerJoin(clients, eq(clients.id, client_devices.client_id))
              .where(
                and(
                  isNull(client_devices.deleted_at),
                  eq(client_devices.enabled, true),
                  eq(client_devices.online_status, true),
                  eq(client_devices.ready_status, true),
                  isNull(clients.deleted_at),
                  eq(clients.enabled, true),
                ),
              )
          : [],
      ]);
      return c.render(
        <UpstreamPage
          kind={kind}
          {...result}
          page={page}
          limit={limit}
          query={query}
          write={write}
          adjust={hasPermission(c, "upstream.client.balance")}
          gateways={options}
          devices={devices}
          batches={kind === "pool" ? recentBatches() : []}
        />,
        { title, user: c.get("user") },
      );
    },
  );
  upstreamRouter.post(
    `/upstream/${kind}` + "/:id/toggle",
    requirePermission(permission + ".write"),
    async (c) => {
      const id = positive.safeParse(c.req.param("id")).data;
      const enabled = (await c.req.parseBody()).enabled;
      if (!id || !["true", "false"].includes(String(enabled)))
        return c.redirect(errorRedirect(path, "参数无效"), 303);
      const rows = await db
        .update(table)
        .set({ enabled: enabled === "true", updated_at: new Date() })
        .where(and(eq(table.id, id), isNull(table.deleted_at)))
        .returning({ id: table.id });
      if (rows.length && enabled === "false" && (kind === "clients" || kind === "devices")) disconnectClients(kind, id);
      return c.redirect(
        rows.length
          ? noticeRedirect(path, "状态已更新")
          : errorRedirect(path, "记录不存在"),
        303,
      );
    },
  );
  if (kind === "pool") continue;
  upstreamRouter.post(
    `/upstream/${kind}` + "/:id/delete",
    requirePermission(permission + ".write"),
    async (c) => {
      const id = positive.safeParse(c.req.param("id")).data;
      if (!id) return c.redirect(errorRedirect(path, "ID 无效"), 303);
      try {
        await removeUpstream(kind, id);
        if (kind === "clients" || kind === "devices") disconnectClients(kind, id);
      } catch {
        return c.redirect(errorRedirect(path, "删除失败，请刷新后重试"), 303);
      }
      return c.redirect(noticeRedirect(path, "记录已删除"), 303);
    },
  );
  upstreamRouter.post(
    `/upstream/${kind}` + "/:id/edit",
    requirePermission(permission + ".write"),
    async (c) => {
      const id = positive.safeParse(c.req.param("id")).data;
      const body = await c.req.parseBody();
      if (!id) return c.redirect(errorRedirect(path, "ID 无效"), 303);
      let updated;
      if (kind === "clients") {
        const data = limits.refine(validRange).safeParse(body);
        if (!data.success)
          return c.redirect(errorRedirect(path, "请检查昵称与金额上下限"), 303);
        const password = body.password;
        if (password && (typeof password !== "string" || password.length < 6 || password.length > 128))
          return c.redirect(errorRedirect(path, "密码长度应为 6 至 128 位"), 303);
        const change = password ? { password_hash: await Bun.password.hash(String(password)) } : {};
        updated = await db
          .update(clients)
          .set({ ...data.data, ...change, updated_at: new Date() })
          .where(and(eq(clients.id, id), isNull(clients.deleted_at)))
          .returning({ id: clients.id });
        if (updated.length && password) disconnectClients("clients", id);
      } else {
        const resource =
          kind === "devices" ? client_devices : client_device_accounts;
        const priority = int.safeParse(body.priority);
        if (!priority.success)
          return c.redirect(errorRedirect(path, "优先级必须为非负整数"), 303);
        updated = await db
          .update(resource)
          .set({ priority: priority.data, updated_at: new Date() })
          .where(and(eq(resource.id, id), isNull(resource.deleted_at)))
          .returning({ id: resource.id });
      }
      return c.redirect(
        updated.length
          ? noticeRedirect(path, "已保存")
          : errorRedirect(path, "记录不存在"),
        303,
      );
    },
  );
}

upstreamRouter.post(
  "/upstream/clients",
  requirePermission("upstream.client.write"),
  async (c) => {
    const path = pathFor("clients");
    const parsed = clientCreate.safeParse(await c.req.parseBody());
    if (!parsed.success)
      return c.redirect(
        errorRedirect(path, "请检查客户资料、密码长度与金额上下限"),
        303,
      );
    const { password, gateway_id, ...values } = parsed.data;
    const [gateway] = await db
      .select({ currency: gateways.currency })
      .from(gateways)
      .where(
        and(
          eq(gateways.id, gateway_id),
          eq(gateways.direction, "payin"),
          eq(gateways.enabled, true),
          isNull(gateways.deleted_at),
        ),
      );
    if (!gateway)
      return c.redirect(errorRedirect(path, "请选择已启用的代收网关"), 303);
    const rows = await db
      .insert(clients)
      .values({
        ...values,
        gateway_id,
        currency: gateway.currency,
        password_hash: await Bun.password.hash(password),
      })
      .onConflictDoNothing({ target: clients.username })
      .returning({ id: clients.id });
    return c.redirect(
      rows.length
        ? noticeRedirect(path, "客户已创建")
        : errorRedirect(path, "登录名已使用"),
      303,
    );
  },
);

upstreamRouter.post(
  "/upstream/clients/:id/balance",
  requirePermission("upstream.client.balance"),
  async (c) => {
    const path = pathFor("clients");
    const id = positive.safeParse(c.req.param("id")).data;
    const parsed = z
      .object({
        amount: z.coerce
          .number()
          .int()
          .min(-2147483647)
          .max(2147483647)
          .refine((n) => n !== 0),
        reason: name,
      })
      .safeParse(await c.req.parseBody());
    if (!id || !parsed.success)
      return c.redirect(
        errorRedirect(path, "请输入非零整数金额和调账原因"),
        303,
      );
    const { amount, reason } = parsed.data;
    const [row] = await db
      .update(clients)
      .set({
        balance: sql`${clients.balance}+${amount}`,
        updated_at: new Date(),
      })
      .where(
        and(
          eq(clients.id, id),
          isNull(clients.deleted_at),
          sql`${clients.balance}::bigint+${amount} between -2147483648 and 2147483647`,
        ),
      )
      .returning({ balance: clients.balance });
    if (!row)
      return c.redirect(errorRedirect(path, "客户不存在或余额超出范围"), 303);
    console.info(
      JSON.stringify({
        event: "upstream.client.balance",
        actor: c.get("user").id,
        client_id: id,
        amount,
        reason,
        balance_after: row.balance,
      }),
    );
    return c.redirect(noticeRedirect(path, "余额已调整"), 303);
  },
);

upstreamRouter.post(
  "/upstream/accounts/:id/test",
  requirePermission("upstream.account.write"),
  async (c) => {
    const path = pathFor("accounts");
    const id = positive.safeParse(c.req.param("id")).data;
    const amount = positive.safeParse((await c.req.parseBody()).amount).data;
    if (!id || !amount) {
      return c.redirect(errorRedirect(path, "请输入有效的测试建单金额"), 303);
    }
    try {
      await testUpstreamAccount(id, amount);
    } catch (err) {
      const msg =
        err instanceof Error && err.message ? err.message : "测试建单失败";
      return c.redirect(errorRedirect(path, msg), 303);
    }
    return c.redirect(
      noticeRedirect(path, "测试建单成功，订单已放入码池并恢复账号就绪状态"),
      303,
    );
  },
);

upstreamRouter.post(
  "/upstream/pool/batch",
  requirePermission("upstream.pool.write"),
  async (c) => {
    const path = pathFor("pool");
    const data = z
      .object({
        device_id: positive,
        amount: positive,
        quantity: positive.max(1000),
      })
      .safeParse(await c.req.parseBody());
    if (!data.success)
      return c.redirect(
        errorRedirect(path, "设备和金额须有效，数量为 1 至 1000"),
        303,
      );
    try {
      await startBatch(
        data.data.device_id,
        data.data.amount,
        data.data.quantity,
      );
    } catch {
      return c.redirect(errorRedirect(path, "设备已有任务执行中"), 303);
    }
    return c.redirect(noticeRedirect(path, "任务已提交"), 303);
  },
);
