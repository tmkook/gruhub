import { app } from "./app";
import { env } from "#env";

console.log(`[gateway] http://${env.HOST}:${env.PORT}`);

/** Web 入口：只负责启动 HTTP 服务 */
export default {
  port: env.PORT,
  fetch: app.fetch,
};
