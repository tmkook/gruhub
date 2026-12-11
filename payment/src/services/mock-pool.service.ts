import { and, eq, sql } from "drizzle-orm";
import { db } from "#database";
import { APP_TIMEZONE } from "#library/timezone";
import { agent_pay_codes, clients, type Order } from "#database/schema";
import { GatewayRejectedError } from "../gateways/base-adapter";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function bindMockPool(tx: Tx, order: Order, payUrl: string) {
  const rows = await tx.execute<{ id: number; pay_url: string }>(sql`
    select p.id,p.pay_url from agent_pay_codes p
    join clients c on c.id=p.client_id join client_devices d on d.id=p.device_id
    join client_device_accounts a on a.id=p.account_id
    where p.gateway_id=${order.gateway_id} and p.order_id is null and p.pay_status=0
      and p.pay_amount=${order.amount} and p.pay_expires>now() and p.pay_url is not null
      and p.enabled and p.deleted_at is null and c.enabled and c.deleted_at is null
      and d.enabled and d.online_status and d.ready_status and d.deleted_at is null
      and a.enabled and a.ready_status and a.login_status and a.deleted_at is null
    order by p.pay_expires,p.id limit 1 for update of p skip locked`);
  if (rows[0]) {
    await tx
      .update(agent_pay_codes)
      .set({ order_id: order.id, updated_at: new Date() })
      .where(eq(agent_pay_codes.id, rows[0].id));
    return rows[0].pay_url;
  }
  const inserted = await tx.execute(sql`
    insert into agent_pay_codes(gateway_id,client_id,device_id,account_id,order_id,pay_url,pay_amount,pay_expires)
    select d.gateway_id,c.id,d.id,a.id,${order.id},${payUrl},${order.amount},${order.expires_at?.toISOString() ?? null}::timestamptz
    from clients c join client_devices d on d.client_id=c.id join client_device_accounts a on a.device_id=d.id
    where d.gateway_id=${order.gateway_id} and c.enabled and c.deleted_at is null
      and d.enabled and d.online_status and d.ready_status and d.deleted_at is null
      and a.enabled and a.ready_status and a.login_status and a.deleted_at is null
      and c.balance>=${order.amount} and c.min_amount<=${order.amount}
      and (c.max_amount=0 or c.max_amount>=${order.amount})
      and (c.daily_limit=0 or c.daily_limit>=${order.amount}+(select coalesce(sum(p.pay_amount),0)
        from agent_pay_codes p where p.client_id=c.id and p.pay_status=1 and p.paid_at>=
          (date_trunc('day',now() at time zone ${APP_TIMEZONE}) at time zone ${APP_TIMEZONE})))
    order by d.priority desc,a.priority desc,random() limit 1 returning id`);
  if (!inserted.length)
    throw new GatewayRejectedError("模拟网关没有满足条件的在线核销设备");
  return payUrl;
}

export async function finishMockPool(tx: Tx, order: Order) {
  const paid = order.pay_status === "paid";
  const [code] = await tx
    .update(agent_pay_codes)
    .set({
      pay_status: paid ? 1 : 2,
      enabled: false,
      paid_at: order.paid_at,
      updated_at: new Date(),
    })
    .where(
      and(
        eq(agent_pay_codes.order_id, order.id),
        eq(agent_pay_codes.pay_status, 0),
      ),
    )
    .returning();
  if (paid && code)
    await tx
      .update(clients)
      .set({
        balance: sql`${clients.balance}-${code.pay_amount}`,
        updated_at: new Date(),
      })
      .where(eq(clients.id, code.client_id));
}
