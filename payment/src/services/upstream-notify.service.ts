import { createHmac, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { upstreamNotifyKey } from "../env";
import { db } from "#database";
import { agent_pay_codes, gateways } from "#database/schema";

const delays = [10, 30, 60, 300, 600, 1800, 3600];

export async function notifyUpstream(id: number, manual = false) {
  return db.transaction(async (tx) => {
    const [code] = await tx
      .select()
      .from(agent_pay_codes)
      .where(eq(agent_pay_codes.id, id))
      .for("update", { skipLocked: true });
    if (
      !code ||
      code.pay_status !== 1 ||
      !code.order_id ||
      code.notify_status === "success"
    )
      return "skipped";
    if (
      !manual &&
      (code.notify_status === "failed" ||
        (code.next_notify_at && code.next_notify_at > new Date()))
    )
      return "skipped";
    const [gateway] = await tx
      .select()
      .from(gateways)
      .where(eq(gateways.id, code.gateway_id));
    const config = gateway?.adapter_config;
    const key = upstreamNotifyKey(code.gateway_id);
    let ok = false;
    try {
      if (typeof config?.upstreamNotifyUrl !== "string" || !key) {
        throw new Error("missing gateway configuration");
      }
      const url = new URL(config.upstreamNotifyUrl);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error("invalid HTTPS endpoint");
      const timestamp = String(Date.now());
      const nonce = randomUUID();
      const body = JSON.stringify({
        event: "pool.paid",
        code_id: code.id,
        order_id: code.order_id,
        gateway_id: code.gateway_id,
        amount: code.pay_amount,
        currency: gateway!.currency,
        paid_at: code.paid_at,
      });
      const signature = createHmac("sha256", key)
        .update(
          ["POST", url.pathname + url.search, timestamp, nonce, body].join(
            "\n",
          ),
        )
        .digest("hex");
      const response = await fetch(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        body,
        headers: {
          "content-type": "application/json",
          "x-timestamp": timestamp,
          "x-nonce": nonce,
          "x-signature": signature,
        },
      });
      ok = response.ok;
      await response.body?.cancel();
    } catch {
      /* 网络或配置异常均保留为可重试记录。 */
    }
    const count = code.notify_count + 1;
    const delay = delays[count - 1];
    const now = new Date();
    await tx
      .update(agent_pay_codes)
      .set({
        notify_status: ok ? "success" : delay ? "pending" : "failed",
        notify_count: count,
        notified_at: ok ? now : null,
        next_notify_at:
          !ok && delay ? new Date(now.getTime() + delay * 1000) : null,
        updated_at: now,
      })
      .where(eq(agent_pay_codes.id, id));
    return ok ? "success" : "failed";
  });
}

export async function retryUpstreamNotifications(limit: number) {
  const due = await db
    .select({ id: agent_pay_codes.id })
    .from(agent_pay_codes)
    .where(
      and(
        eq(agent_pay_codes.pay_status, 1),
        eq(agent_pay_codes.notify_status, "pending"),
        sql`order_id is not null and (next_notify_at is null or next_notify_at <= now())`,
      ),
    )
    .orderBy(agent_pay_codes.id)
    .limit(limit);
  for (const { id } of due) await notifyUpstream(id);
}
