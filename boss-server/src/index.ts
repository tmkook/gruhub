import { app } from "./app";
import { env } from "#env";

export default { port: env.PORT, hostname: env.HOST, fetch: app.fetch };
