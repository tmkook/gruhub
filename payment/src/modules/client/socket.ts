import type { ServerWebSocket } from "bun";
import { z } from "zod";
import { client } from "#database";
import { formatStatDate, yesterdayStatDate } from "#library/timezone";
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
  z.object({ ...common, type: z.literal("heartbeat") }),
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
    user_agent: z.string().trim().max(512).optional(),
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
  const today = formatStatDate(new Date());
  const yesterday = yesterdayStatDate();
  const [summary] =
    await client`select c.nickname,c.balance,c.currency,g.adapter_config->>'authorizationUrl' as authorization_url,d.device_name,d.ready_status,
    (case when c.stat_date=${today} then c.today_amount else 0 end)::text as today,
    (case when c.stat_date=${today} then c.yesterday_amount when c.stat_date=${yesterday} then c.today_amount else 0 end)::text as yesterday
    from clients c join gateways g on g.id=c.gateway_id join client_devices d on d.client_id=c.id where c.id=${s.clientId} and d.id=${s.deviceId}`;
  const accounts =
    await client`select id,nickname,external_id,balance,ready_status,enabled,login_status,
    (case when today_date=${today} then today_amount else 0 end)::text as today
    from client_device_accounts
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
        device_name=excluded.device_name,device_model=excluded.device_model,updated_at=now()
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
  rejectPendingProxyForDevice(s.deviceId, `设备 #${s.deviceId} 已断开连接`);
  await client`update client_devices set online_status=false,ready_status=false,updated_at=now() where id=${s.deviceId}`;
}
const httpResponse = z.object({
  type: z.literal("http.response"),
  request_id: name,
  ok: z.boolean(),
  status: z.number().int().min(100).max(599).optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
  error: z.string().optional(),
});

interface PendingProxy {
  deviceId: number;
  resolve: (res: Response) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const proxyRequests = new Map<string, PendingProxy>();

export function isDeviceOnline(deviceId: number): boolean {
  const ws = active.get(deviceId);
  return Boolean(ws && !ws.data.closed);
}

export async function sendDeviceHttpRequest(
  deviceId: number,
  input: {
    method: "GET" | "POST" | "HEAD";
    url: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<Response> {
  const ws = active.get(deviceId);
  if (!ws || ws.data.closed) {
    throw new ClientError(`设备 #${deviceId} 当前未在线`);
  }
  const parsed = new URL(input.url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
    throw new Error("仅允许通过设备转发 HTTPS 请求");
  }

  const requestId = `srv-${crypto.randomUUID()}`;
  const timeoutMs = Math.min(Math.max(input.timeoutMs ?? 20_000, 1000), 30_000);

  return new Promise<Response>((resolve, reject) => {
    const cleanup = () => {
      const entry = proxyRequests.get(requestId);
      if (!entry) return;
      clearTimeout(entry.timer);
      proxyRequests.delete(requestId);
    };

    const onAbort = () => {
      cleanup();
      reject(new Error("设备代理请求已取消"));
    };

    if (input.signal?.aborted) {
      reject(new Error("设备代理请求已取消"));
      return;
    }
    input.signal?.addEventListener("abort", onAbort, { once: true });

    const timer = setTimeout(() => {
      input.signal?.removeEventListener("abort", onAbort);
      cleanup();
      reject(new Error(`设备 #${deviceId} 代理请求超时`));
    }, timeoutMs);

    proxyRequests.set(requestId, {
      deviceId,
      resolve: (res) => {
        input.signal?.removeEventListener("abort", onAbort);
        resolve(res);
      },
      reject: (err) => {
        input.signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      timer,
    });

    try {
      ws.send(
        JSON.stringify({
          type: "http.request",
          request_id: requestId,
          method: input.method,
          url: parsed.toString(),
          headers: input.headers ?? {},
          ...(input.body !== undefined ? { body: input.body } : {}),
          timeout_ms: timeoutMs,
        }),
      );
    } catch (err) {
      input.signal?.removeEventListener("abort", onAbort);
      cleanup();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export function createDeviceFetch(deviceId: number) {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "POST" && method !== "HEAD") {
      throw new Error(`设备代理不支持的 HTTP 方法: ${method}`);
    }
    const headers: Record<string, string> = {};
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => {
        headers[key] = value;
      });
    }
    const body = typeof init?.body === "string" ? init.body : undefined;
    return sendDeviceHttpRequest(deviceId, {
      method,
      url: String(input),
      headers,
      body,
      signal: init?.signal ?? undefined,
    });
  };
}

function rejectPendingProxyForDevice(deviceId: number, reason: string) {
  for (const [id, entry] of proxyRequests) {
    if (entry.deviceId !== deviceId) continue;
    clearTimeout(entry.timer);
    proxyRequests.delete(id);
    entry.reject(new Error(reason));
  }
}

export const websocket: Bun.WebSocketHandler<SocketData> = {
  maxPayloadLength: 2 * 1024 * 1024,
  idleTimeout: 75,
  sendPings: false,
  open(ws) {
    ws.data.deadline = setTimeout(() => ws.close(4003, "auth timeout"), 10000);
  },
  async message(ws, raw) {
    if (typeof raw === "string") {
      let quick: unknown;
      try {
        quick = JSON.parse(raw);
      } catch {
        ws.close(1008, "invalid JSON");
        return;
      }
      if (
        quick &&
        typeof quick === "object" &&
        (quick as { type?: unknown }).type === "http.response"
      ) {
        const res = httpResponse.safeParse(quick);
        if (!res.success) return;
        const entry = proxyRequests.get(res.data.request_id);
        if (!entry || entry.deviceId !== ws.data.session?.deviceId) return;
        clearTimeout(entry.timer);
        proxyRequests.delete(res.data.request_id);
        if (!res.data.ok) {
          entry.reject(new Error(res.data.error || "设备代理请求失败"));
        } else {
          const status = res.data.status ?? 200;
          const body = status === 204 || status === 304 ? null : (res.data.body ?? "");
          entry.resolve(
            new Response(body, {
              status,
              headers: res.data.headers ?? {},
            }),
          );
        }
        return;
      }
    }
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
            await checkAccounts(s, channel);
            break;
          case "account.authorize":
            await authorize(s, channel, m.grant, m.id, m.user_agent);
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
