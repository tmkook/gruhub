import type { ServerWebSocket } from "bun";
import { z } from "zod";
import { client } from "#database";
import {
  authorize,
  checkAccounts,
  ClientError,
  type Owner,
  type Channel,
} from "./accounts";

const name = z.string().trim().min(1).max(128);
const common = { request_id: name };
const auth = z.object({
  ...common,
  type: z.literal("auth"),
  username: name,
  password: z.string().min(1).max(128),
  device_uid: name,
  device_name: name,
  device_model: name,
  ready: z.boolean(),
});
const accountId = z.number().int().positive().max(2147483647);
const message = z.discriminatedUnion("type", [
  auth,
  z.object({ ...common, type: z.literal("sync") }),
  z.object({
    ...common,
    type: z.literal("heartbeat"),
    ping_ms: z.number().int().min(0).max(120000),
  }),
  z.object({ ...common, type: z.literal("device.ready"), ready: z.boolean() }),
  z.object({
    ...common,
    type: z.literal("account.ready"),
    id: accountId,
    ready: z.boolean(),
  }),
  z.object({ ...common, type: z.literal("account.revoke"), id: accountId }),
  z.object({
    ...common,
    type: z.literal("account.authorize"),
    grant: z.string().min(1).max(8192),
    id: accountId.optional(),
  }),
]);
interface Session extends Owner {
  hash: string;
}
export interface SocketData {
  session?: Session;
  busy?: boolean;
  closed?: boolean;
  deadline?: ReturnType<typeof setTimeout>;
  ip: string;
}
type Socket = ServerWebSocket<SocketData>;
const active = new Map<number, Socket>();
// A reconnect and the previous socket's close must update presence in the same order.
const queues = new Map<number, Promise<unknown>>();
function serial<T>(id: number, fn: () => Promise<T>): Promise<T> {
  const next = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
  queues.set(id, next);
  return next.finally(() => {
    if (queues.get(id) === next) queues.delete(id);
  });
}
export function resetPresence() {
  return client`update client_devices set online_status=false,ready_status=false where online_status or ready_status`;
}
export function disconnectClients(kind: "clients" | "devices", id: number) {
  for (const ws of active.values()) {
    const s = ws.data.session;
    if (s && (kind === "clients" ? s.clientId : s.deviceId) === id)
      ws.close(4003, "access changed");
  }
}
async function snapshot(s: Session) {
  const [summary] =
    await client`select c.nickname,c.balance,c.currency,g.adapter_config->>'authorizationUrl' as authorization_url,d.device_name,d.ready_status,
    coalesce((select sum(pay_amount) from agent_pay_codes where client_id=c.id and pay_status=1 and
    paid_at >= (date_trunc('day', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')),0)::text as today
    from clients c join gateways g on g.id=c.gateway_id join client_devices d on d.client_id=c.id where c.id=${s.clientId} and d.id=${s.deviceId}`;
  const accounts =
    await client`select id,nickname,external_id,balance,ready_status,enabled,login_status from client_device_accounts
    where device_id=${s.deviceId} and deleted_at is null order by id`;
  return { ...summary, accounts };
}
const attempts = new Map<string, { n: number; until: number }>();
function allowLogin(key: string) {
  const now = Date.now();
  let entry = attempts.get(key);
  if (!entry || entry.until <= now) {
    if (attempts.size >= 2048) {
      for (const [k, v] of attempts) if (v.until <= now) attempts.delete(k);
      if (attempts.size >= 2048) return false;
    }
    entry = { n: 0, until: now + 60000 };
    attempts.set(key, entry);
  }
  return ++entry.n <= 30;
}
async function login(ws: Socket, m: z.infer<typeof auth>) {
  if (!allowLogin(ws.data.ip)) {
    ws.close(4003, "login limit");
    return;
  }
  const [c] =
    await client`select id,password_hash from clients where username=${m.username} and enabled and deleted_at is null`;
  if (!c || !(await Bun.password.verify(m.password, c.password_hash))) {
    ws.close(4003, "login refused");
    return;
  }
  await serial(c.id, async () => {
    if (ws.data.closed) return;
    const [d] = await client`insert into client_devices as d
      (client_id,gateway_id,device_uid,device_name,device_model,online_status,ready_status)
      select c.id,c.gateway_id,${m.device_uid},${m.device_name},${m.device_model},true,${m.ready}
      from clients c join gateways g on c.gateway_id=g.id where c.id=${c.id} and c.password_hash=${c.password_hash}
        and c.enabled and c.deleted_at is null and g.enabled and g.deleted_at is null and g.direction='payin'
      on conflict(client_id,device_uid) do update set online_status=true,ready_status=excluded.ready_status,
        device_name=excluded.device_name,device_model=excluded.device_model,ping_ms=0,updated_at=now()
      where d.enabled and d.deleted_at is null and d.gateway_id=excluded.gateway_id returning id,gateway_id`;
    if (!d) {
      ws.close(4003, "disabled");
      return;
    }
    const s: Session = {
      clientId: c.id,
      deviceId: d.id,
      gatewayId: d.gateway_id,
      hash: c.password_hash,
    };
    ws.data.session = s;
    active.get(d.id)?.close(4009, "replaced");
    active.set(d.id, ws);
    if (ws.data.closed) {
      await offline(ws, s);
      return;
    }
    clearTimeout(ws.data.deadline);
    reply(ws, m.request_id, await snapshot(s));
  });
}
function reply(ws: Socket, id: string, data: unknown) {
  ws.send(JSON.stringify({ request_id: id, ok: true, data }));
}
async function offline(ws: Socket, s: Session) {
  if (active.get(s.deviceId) !== ws) return;
  active.delete(s.deviceId);
  await client`update client_devices set online_status=false,ready_status=false,updated_at=now() where id=${s.deviceId}`;
}
export const websocket: Bun.WebSocketHandler<SocketData> = {
  maxPayloadLength: 16384,
  idleTimeout: 75,
  sendPings: false,
  open(ws) {
    ws.data.deadline = setTimeout(() => ws.close(4003, "auth timeout"), 10000);
  },
  async message(ws, raw) {
    if (ws.data.busy) {
      ws.close(1008, "one request at a time");
      return;
    }
    ws.data.busy = true;
    let id = "";
    try {
      if (typeof raw !== "string") {
        ws.close(1003, "JSON required");
        return;
      }
      const parsed = message.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        ws.close(1008, "invalid message");
        return;
      }
      const m = parsed.data;
      id = m.request_id;
      const s = ws.data.session;
      if (!s) {
        if (m.type === "auth") await login(ws, m);
        else ws.close(4003, "auth required");
        return;
      }
      await serial(s.clientId, async () => {
        if (active.get(s.deviceId) !== ws || ws.data.closed) return;
        const [channel] = await client<
          Channel[]
        >`select g.adapter_uri,g.adapter_config from clients c join gateways g on c.gateway_id=g.id
          join client_devices d on d.client_id=c.id where d.id=${s.deviceId} and c.password_hash=${s.hash} and c.enabled
          and c.deleted_at is null and g.enabled and g.deleted_at is null and d.enabled and d.deleted_at is null`;
        if (!channel) {
          ws.close(4003, "access changed");
          return;
        }
        switch (m.type) {
          case "auth":
            ws.close(1008, "already authenticated");
            return;
          case "device.ready":
            await client`update client_devices set ready_status=${m.ready},updated_at=now() where id=${s.deviceId}`;
            break;
          case "heartbeat":
            await client`update client_devices set ping_ms=${m.ping_ms} where id=${s.deviceId}`;
            await checkAccounts(s, channel);
            break;
          case "account.authorize":
            await authorize(s, channel, m.grant, m.id);
            break;
          case "account.ready":
          case "account.revoke": {
            const rows =
              m.type === "account.ready"
                ? await client`update client_device_accounts set ready_status=${m.ready},updated_at=now() where id=${m.id} and device_id=${s.deviceId}
                and deleted_at is null and (not ${m.ready} or (enabled and login_status)) returning id`
                : await client`update client_device_accounts set cookie=null,extra=null,ready_status=false,login_status=false,updated_at=now()
                where id=${m.id} and device_id=${s.deviceId} and deleted_at is null returning id`;
            if (!rows.length) throw new ClientError("账号状态不允许此操作");
          }
        }
        reply(ws, id, await snapshot(s));
      });
    } catch (err) {
      if (!id) ws.close(1008, "invalid JSON");
      else
        ws.send(
          JSON.stringify({
            request_id: id,
            ok: false,
            error:
              err instanceof ClientError
                ? err.message
                : "操作失败，请检查服务端配置或稍后重试",
          }),
        );
    } finally {
      ws.data.busy = false;
    }
  },
  close(ws) {
    clearTimeout(ws.data.deadline);
    ws.data.closed = true;
    const s = ws.data.session;
    if (s)
      void serial(s.clientId, () => offline(ws, s)).catch(() =>
        console.error("[client] 设备离线状态更新失败"),
      );
  },
};
