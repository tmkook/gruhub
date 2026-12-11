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
