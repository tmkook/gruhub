import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "#database";
import { formatStatDate, sqlTodayStart, yesterdayStatDate } from "#library/timezone";
import {
  clients,
  client_devices,
  client_device_accounts,
  agent_pay_codes,
  gateways,
} from "#database/schema";
import { loadAdapter } from "../gateways/factory";

export const upstreamPages = {
  clients: { title: "核销客户", permission: "upstream.client", table: clients },
  devices: {
    title: "核销设备",
    permission: "upstream.device",
    table: client_devices,
  },
  accounts: {
    title: "核销账号",
    permission: "upstream.account",
    table: client_device_accounts,
  },
  pool: {
    title: "核销码池",
    permission: "upstream.pool",
    table: agent_pay_codes,
  },
} as const;
export type Resource = keyof typeof upstreamPages;
export type AdminRow = Record<
  string,
  string | number | boolean | Date | null
> & { id: number; enabled: boolean };

const owner = {
  clients: sql`p.client_id = r.id`,
  devices: sql`p.device_id = r.id`,
  accounts: sql`p.account_id = r.id`,
};
const fields = {
  clients: sql`r.username, r.nickname, r.balance, r.currency, r.min_amount, r.max_amount, r.daily_limit,
    (select count(*) from client_devices where client_id=r.id and deleted_at is null) devices,
    (select count(*) from client_device_accounts where client_id=r.id and deleted_at is null) accounts`,
  devices: sql`r.client_id, coalesce(nullif(c.nickname, ''), c.username) client_name,
    r.device_name, r.device_model, r.device_uid, r.priority, r.region, r.city,
    r.online_status, r.ready_status, (select count(*) from client_device_accounts where device_id=r.id and deleted_at is null) accounts`,
  accounts: sql`r.client_id, coalesce(nullif(c.nickname, ''), c.username) client_name,
    c.min_amount client_min_amount,
    r.device_id, coalesce(nullif(d.device_name, ''), d.device_model, d.device_uid) device_name,
    r.external_id, r.nickname, r.balance, r.priority, r.ready_status, r.login_status, r.last_check_at`,
  pool: sql`r.client_id, coalesce(nullif(c.nickname, ''), c.username) client_name,
    r.device_id, coalesce(nullif(d.device_name, ''), d.device_model, d.device_uid) device_name,
    r.account_id, coalesce(nullif(a.nickname, ''), a.external_id) account_name,
    r.order_id, o.order_no, r.pay_amount, r.pay_expires, r.pay_status,
    r.paid_at`,
};

const relJoins = {
  clients: sql.empty(),
  devices: sql`left join clients c on c.id=r.client_id`,
  accounts: sql`left join clients c on c.id=r.client_id
    left join client_devices d on d.id=r.device_id`,
  pool: sql`left join clients c on c.id=r.client_id
    left join client_devices d on d.id=r.device_id
    left join client_device_accounts a on a.id=r.account_id
    left join orders o on o.id=r.order_id`,
};

export async function listUpstream(
  kind: Resource,
  query: Record<string, string | undefined>,
  page: number,
  limit: number,
) {
  const table = upstreamPages[kind].table;
  const where = [sql`r.deleted_at is null`];
  if (/^\d+$/.test(query.gateway ?? ""))
    where.push(sql`r.gateway_id = ${query.gateway}`);
  if (/^\d+$/.test(query.client ?? "") && kind !== "clients")
    where.push(sql`r.client_id = ${query.client}`);
  if (query.enabled === "true" || query.enabled === "false")
    where.push(sql`r.enabled = ${query.enabled === "true"}`);
  if (/^\d+$/.test(query.id ?? "")) where.push(sql`r.id = ${query.id}`);
  if ((kind === "accounts" || kind === "pool") && /^\d+$/.test(query.device ?? ""))
    where.push(sql`r.device_id = ${query.device}`);
  if (kind === "pool" && /^\d+$/.test(query.order ?? "")) where.push(sql`r.order_id = ${query.order}`);
  if (kind === "pool" && /^\d+$/.test(query.account ?? "")) where.push(sql`r.account_id = ${query.account}`);
  if (kind === "devices" && ["true", "false"].includes(query.online ?? ""))
    where.push(sql`r.online_status = ${query.online === "true"}`);
  if ((kind === "devices" || kind === "accounts") && ["true", "false"].includes(query.ready ?? ""))
    where.push(sql`r.ready_status = ${query.ready === "true"}`);
  if (query.q?.trim()) {
    const text = {
      clients: sql`concat_ws(' ', r.username, r.nickname)`,
      devices: sql`concat_ws(' ', r.device_name, r.device_model, r.device_uid, c.username, c.nickname)`,
      accounts: sql`concat_ws(' ', r.external_id, r.nickname, c.username, c.nickname, d.device_name, d.device_model)`,
      pool: sql`concat_ws(' ', o.order_no, c.username, c.nickname, d.device_name, a.nickname, a.external_id)`,
    };
    where.push(sql`strpos(lower(${text[kind]}), lower(${query.q.trim()}::text)) > 0`);
  }
  if (kind === "pool") {
    if (/^[0-3]$/.test(query.status ?? ""))
      where.push(sql`r.pay_status = ${query.status}`);
    if (query.bound === "true") where.push(sql`r.order_id is not null`);
    if (query.bound === "false") where.push(sql`r.order_id is null`);
  }
  const filter = sql.join(where, sql` and `);
  const today = formatStatDate(new Date());
  const yesterday = yesterdayStatDate();
  const stats =
    kind === "pool"
      ? sql.empty()
      : kind === "clients"
        ? sql`, (case when r.stat_date=${today} then r.today_amount else 0 end) as today,
            (case when r.stat_date=${today} then r.yesterday_amount when r.stat_date=${yesterday} then r.today_amount else 0 end) as yesterday`
        : kind === "accounts"
          ? sql`, (case when r.today_date=${today} then r.today_amount else 0 end) as today, totals.lifetime`
          : sql`, totals.today, totals.lifetime`;
  const join =
    kind === "pool" || kind === "clients"
      ? sql.empty()
      : sql`left join lateral (
    select coalesce(sum(p.pay_amount),0) lifetime,
      coalesce(sum(p.pay_amount) filter (where p.paid_at >= ${sqlTodayStart()}),0) today
    from agent_pay_codes p where ${owner[kind]} and p.pay_status=1) totals on true`;
  const sort = query.sort === "oldest" ? sql`r.id asc` : sql`r.id desc`;
  const [items, count] = await Promise.all([
    db.execute<AdminRow>(sql`select r.id,r.enabled,r.created_at,r.updated_at,g.name gateway,g.currency,${fields[kind]} ${stats}
      from ${table} r join gateways g on g.id=r.gateway_id ${relJoins[kind]} ${join}
      where ${filter} order by ${sort} limit ${limit} offset ${(page - 1) * limit}`),
    db.execute<{ n: number }>(
      sql`select count(*) n from ${table} r ${relJoins[kind]} where ${filter}`,
    ),
  ]);
  return { items, total: Number(count[0]?.n ?? 0) };
}

export async function removeUpstream(
  kind: Exclude<Resource, "pool">,
  id: number,
) {
  const table = upstreamPages[kind].table;
  await db.transaction(async (tx) => {
    const now = new Date();
    const removed = await tx
      .update(table)
      .set({ deleted_at: now, enabled: false, updated_at: now })
      .where(and(eq(table.id, id), isNull(table.deleted_at)))
      .returning({ id: table.id });
    if (!removed.length) throw new Error("记录不存在");
    const account = client_device_accounts;
    const parent =
      kind === "clients"
        ? account.client_id
        : kind === "devices"
          ? account.device_id
          : account.id;
    await tx
      .update(account)
      .set({
        cookie: null,
        extra: null,
        login_status: false,
        ready_status: false,
        updated_at: now,
      })
      .where(eq(parent, id));
  });
}

export async function testUpstreamAccount(accountId: number, amount: number) {
  const [target] = await db
    .select({
      accountId: client_device_accounts.id,
      accountEnabled: client_device_accounts.enabled,
      loginStatus: client_device_accounts.login_status,
      cookie: client_device_accounts.cookie,
      deviceId: client_devices.id,
      deviceEnabled: client_devices.enabled,
      deviceOnline: client_devices.online_status,
      deviceDeletedAt: client_devices.deleted_at,
      clientId: clients.id,
      clientEnabled: clients.enabled,
      clientDeletedAt: clients.deleted_at,
      gatewayId: gateways.id,
      gatewayEnabled: gateways.enabled,
      gatewayDirection: gateways.direction,
      gatewayDeletedAt: gateways.deleted_at,
      currency: gateways.currency,
      payType: gateways.pay_type,
      adapterUri: gateways.adapter_uri,
      adapterConfig: gateways.adapter_config,
    })
    .from(client_device_accounts)
    .innerJoin(
      client_devices,
      eq(client_devices.id, client_device_accounts.device_id),
    )
    .innerJoin(clients, eq(clients.id, client_device_accounts.client_id))
    .innerJoin(gateways, eq(gateways.id, client_device_accounts.gateway_id))
    .where(
      and(
        eq(client_device_accounts.id, accountId),
        isNull(client_device_accounts.deleted_at),
      ),
    )
    .limit(1);

  if (!target) throw new Error("核销账号不存在");
  if (!target.accountEnabled) throw new Error("核销账号已停用");
  if (!target.loginStatus || !target.cookie) {
    throw new Error("核销账号未授权或登录已失效");
  }
  if (target.deviceDeletedAt || !target.deviceEnabled) {
    throw new Error("所属设备不可用");
  }
  if (!target.deviceOnline) throw new Error("所属设备当前不在线");
  if (target.clientDeletedAt || !target.clientEnabled) {
    throw new Error("所属客户不可用");
  }
  if (
    target.gatewayDeletedAt ||
    !target.gatewayEnabled ||
    target.gatewayDirection !== "payin"
  ) {
    throw new Error("所属代收网关不可用");
  }

  const adapter = loadAdapter(target.adapterUri, {
    ...target.adapterConfig,
    gatewayId: target.gatewayId,
    gatewayPayType: target.payType,
  });
  if (!adapter.createPreorder) {
    throw new Error("该网关未接入建单测试能力");
  }

  const signal = AbortSignal.timeout(30_000);
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener(
      "abort",
      () => reject(new Error("网关建单超时，未恢复就绪状态")),
      { once: true },
    );
  });

  const result = await Promise.race([
    deadline,
    adapter.createPreorder({
      signal,
      requestId: `test-${target.accountId}-${crypto.randomUUID()}`,
      deviceId: target.deviceId,
      accountId: target.accountId,
      amount,
      currency: target.currency,
    }),
  ]);

  if (!result.payUrl || !(result.expiresAt > new Date())) {
    throw new Error("未取得有效支付链接，未恢复就绪状态");
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.insert(agent_pay_codes).values({
      gateway_id: target.gatewayId,
      client_id: target.clientId,
      device_id: target.deviceId,
      account_id: target.accountId,
      pay_url: result.payUrl,
      ...(result.payParams ? { pay_params: result.payParams } : {}),
      pay_amount: amount,
      pay_expires: result.expiresAt,
      pay_status: 0,
      enabled: true,
      created_at: now,
      updated_at: now,
    });
    await tx
      .update(client_device_accounts)
      .set({ ready_status: true, updated_at: now })
      .where(
        and(
          eq(client_device_accounts.id, target.accountId),
          eq(client_device_accounts.cookie, target.cookie!),
          eq(client_device_accounts.enabled, true),
          eq(client_device_accounts.login_status, true),
          isNull(client_device_accounts.deleted_at),
        ),
      );
  });
}

export function gatewayOptions() {
  return db
    .select({
      id: gateways.id,
      name: gateways.name,
      currency: gateways.currency,
      enabled: gateways.enabled,
    })
    .from(gateways)
    .where(
      and(
        isNull(gateways.deleted_at),
        eq(gateways.direction, "payin"),
      ),
    ).orderBy(gateways.name, gateways.id);
}
