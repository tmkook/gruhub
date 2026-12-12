import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "#database";
import { APP_TIMEZONE } from "#library/timezone";
import { agent_pay_codes, gateways } from "#database/schema";
import { loadAdapter } from "../gateways/factory";
import type { GatewayAdapter } from "../gateways/base-adapter";

export interface BatchProgress {
  id: string;
  device: number;
  amount: number;
  quantity: number;
  completed: number;
  failure?: string;
  finished: boolean;
}
const tasks = new Map<number, BatchProgress>();

export function recentBatches() {
  return [...tasks.values()].reverse();
}

export async function startBatch(
  device: number,
  amount: number,
  quantity: number,
) {
  if (tasks.get(device)?.finished === false)
    throw new Error("该设备已有任务执行中");
  const task: BatchProgress = {
    id: crypto.randomUUID(),
    device,
    amount,
    quantity,
    completed: 0,
    finished: false,
  };
  tasks.set(device, task);
  void run(task)
    .catch((error) => {
      task.failure =
        error instanceof Error && error.message
          ? error.message
          : "执行失败，请核对码池记录";
    })
    .finally(() => {
      task.finished = true;
    });
  return task;
}

class BatchError extends Error {}

async function run(task: BatchProgress) {
  while (task.completed < task.quantity) {
    const rows = await db.execute<{
      gateway_id: number;
      client_id: number;
      account_id: number;
      currency: string;
    }>(sql`
      select g.id gateway_id,c.id client_id,a.id account_id,g.currency from client_devices d
      join clients c on c.id=d.client_id join gateways g on g.id=c.gateway_id
      join client_device_accounts a on a.device_id=d.id
      where d.id=${task.device} and d.enabled and d.online_status and d.ready_status and d.deleted_at is null
        and c.enabled and c.deleted_at is null and g.enabled and g.direction='payin' and g.deleted_at is null
        and a.enabled and a.ready_status and a.login_status and a.deleted_at is null
        and c.balance >= ${task.amount} and c.min_amount <= ${task.amount}
        and (c.max_amount=0 or c.max_amount >= ${task.amount})
        and (c.daily_limit=0 or c.daily_limit >= ${task.amount} + (select coalesce(sum(pay_amount),0)
          from agent_pay_codes where client_id=c.id and pay_status=1 and paid_at >=
          (date_trunc('day',now() at time zone ${APP_TIMEZONE}) at time zone ${APP_TIMEZONE})))
      order by a.priority desc, random() limit 1`);
    const target = rows[0];
    if (!target) throw new BatchError("设备、授权账号或客户额度不满足建单条件");
    const [gateway] = await db
      .select()
      .from(gateways)
      .where(
        and(eq(gateways.id, target.gateway_id), isNull(gateways.deleted_at)),
      );
    if (!gateway) throw new BatchError("网关不存在");
    const adapter: GatewayAdapter = loadAdapter(gateway.adapter_uri, {
      ...gateway.adapter_config,
      gatewayId: gateway.id,
      gatewayPayType: gateway.pay_type,
    });
    if (!adapter.createPreorder)
      throw new BatchError("该网关未接入授权预建单能力");
    const [record] = await db
      .insert(agent_pay_codes)
      .values({
        gateway_id: gateway.id,
        client_id: target.client_id,
        device_id: task.device,
        account_id: target.account_id,
        pay_amount: task.amount,
        pay_status: 3,
        enabled: false,
        pay_expires: new Date(),
      })
      .returning({ id: agent_pay_codes.id });
    if (!record) throw new BatchError("无法登记预订单");
    const signal = AbortSignal.timeout(30_000);
    const deadline = new Promise<never>((_, reject) => {
      signal.addEventListener(
        "abort",
        () => reject(new BatchError("网关响应超时，结果待核实")),
        { once: true },
      );
    });
    const result = await Promise.race([
      deadline,
      adapter.createPreorder({
        signal,
        requestId: String(record.id),
        deviceId: task.device,
        accountId: target.account_id,
        amount: task.amount,
        currency: target.currency,
      }),
    ]);
    if (!result.payUrl || !(result.expiresAt > new Date()))
      throw new BatchError("未取得有效支付链接，结果待核实");
    await db
      .update(agent_pay_codes)
      .set({
        pay_url: result.payUrl,
        ...(result.payParams ? { pay_params: result.payParams } : {}),
        pay_expires: result.expiresAt,
        enabled: true,
        pay_status: 0,
        updated_at: new Date(),
      })
      .where(eq(agent_pay_codes.id, record.id));
    task.completed++;
  }
}
