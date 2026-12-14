import { join } from 'node:path';
import { createApp } from './app';
import { decryptUserToken } from './crypto';
import { ClientServerDb } from './db';
import { type WsClientData, WsHub } from './ws-hub';

export function startServer(options?: {
  port?: number;
  dbPath?: string;
  apiKey?: string;
  gatewayKey?: string;
  callbackSecret?: string;
}) {
  const port = options?.port ?? Number(process.env.PORT ?? 8787);
  const dbPath =
    options?.dbPath ??
    process.env.DB_PATH ??
    join(process.cwd(), 'data', 'client-server.db');
  const apiKey = options?.apiKey ?? process.env.API_KEY ?? 'dev-api-key';

  const gatewayKey = options?.gatewayKey ?? process.env.GATEWAY_API_KEY;
  const callbackSecret = options?.callbackSecret ?? process.env.CALLBACK_SECRET ?? apiKey;
  if (!apiKey || !callbackSecret || (gatewayKey && [apiKey,callbackSecret].includes(gatewayKey))) {
    throw new Error('请独立配置网关凭证');
  }
  const db = new ClientServerDb(dbPath);
  db.markAllDevicesOffline();
  const hub = new WsHub(db, callbackSecret);
  const app = createApp({ db, hub, apiKey, gatewayKey });

  const server = Bun.serve<WsClientData>({
    port,
    hostname: port === 0 ? "127.0.0.1" : undefined,
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === '/ws/client') {
        const auth = req.headers.get('authorization') ?? '';
        const token =
          url.searchParams.get('token')?.trim() ||
          (auth.startsWith('Bearer ') ? auth.slice(7).trim() : '');
        const deviceId =
          url.searchParams.get('device_id')?.trim() ||
          req.headers.get('x-device-id')?.trim() ||
          '';

        if (!token || !deviceId) {
          return new Response('Missing token or device_id', { status: 401 });
        }

        const payload = decryptUserToken(token, (id) => {
          const u = db.getUserById(id);
          return u && u.status === 'active' ? u.password_hash : null;
        });
        if (!payload) {
          return new Response('Invalid token', { status: 401 });
        }
        const user = db.getUserById(payload.id);
        if (!user || user.status !== 'active') {
          return new Response('User inactive', { status: 401 });
        }

        const device = db.getDeviceByDeviceId(deviceId);
        if (device && device.user_id !== user.id) {
          return new Response('Device belongs to another user', { status: 403 });
        }
        const upgraded = srv.upgrade(req, {
          data: {
            userId: payload.id,
            username: payload.username,
            productName: user.product_name || 'douyin',
            deviceId,
            token,
          },
        });
        if (upgraded) return undefined;
        return new Response('WebSocket upgrade failed', { status: 400 });
      }

      return app.fetch(req);
    },
    websocket: {
      open(ws) {
        hub.onOpen(ws);
      },
      message(ws, message) {
        hub.onMessage(ws, message);
      },
      close(ws) {
        hub.onClose(ws);
      },
    },
  });

  return { server, db, hub, apiKey };
}

if (import.meta.main) {
  const { server } = startServer();
  console.log(
    `[client-server] listening on http://127.0.0.1:${server.port} (debug: http://127.0.0.1:${server.port}/debug)`,
  );
}
