import { isIP } from "node:net";
import { app } from "./app";
import { env } from "#env";
import {
  resetPresence,
  websocket,
  type SocketData,
} from "./modules/client/socket";
import { startUpstreamOrderPolling } from "./services/upstream-poll.service";

await resetPresence();
startUpstreamOrderPolling();
export default {
  port: env.PORT,
  hostname: env.HOST,
  async fetch(req: Request, server: Bun.Server<SocketData>) {
    const url = new URL(req.url);
    if (url.pathname !== "/ws/client") return app.fetch(req);
    const ip = server.requestIP(req)?.address ?? "";
    const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip);
    if (
      url.protocol !== "https:" &&
      !(
        local &&
        (env.NODE_ENV !== "production" ||
          req.headers.get("x-forwarded-proto") === "https")
      )
    ) {
      return new Response("TLS required", { status: 403 });
    }
    const origin = req.headers.get("origin");
    if (
      origin &&
      !(
        env.NODE_ENV !== "production" &&
        local &&
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
      ) &&
      ![
        "tauri://localhost",
        "https://tauri.localhost",
        "http://tauri.localhost",
      ].includes(origin)
    )
      return new Response("Client origin required", { status: 403 });
    const forwarded = req.headers.get("x-real-ip");
    const peer = local && forwarded && isIP(forwarded) ? forwarded : ip;
    if (req.method === "GET" && server.upgrade(req, { data: { ip: peer } }))
      return;
    return new Response("WebSocket upgrade required", { status: 426 });
  },
  websocket,
} satisfies Bun.Serve.Options<SocketData>;
