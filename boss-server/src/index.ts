import { app } from "./app";
import { env } from "#env";

if (env.NODE_ENV === "development" && Bun.argv.includes("--dev-jobs")) {
  const { startDevJobs } = await import("./commands/dev");
  startDevJobs();
}

export default { port: env.PORT, hostname: env.HOST, idleTimeout: 70, fetch: app.fetch };
