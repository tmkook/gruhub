import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
const file = fileURLToPath(new URL("../.env", import.meta.url));
if (process.env.NODE_ENV !== "test" && existsSync(file)) process.loadEnvFile(file);
const TZ = process.env.TZ?.trim() || "Asia/Shanghai";
const PORT = Number(process.env.PORT ?? 3333);
const HOST = process.env.HOST ?? "localhost";
const NODE_ENV = process.env.NODE_ENV ?? "development";
const APP_URL = process.env.APP_URL ?? `http://${HOST}:${PORT}`;
const APP_KEY = process.env.APP_KEY || crypto.randomUUID();
const APP_NAME = process.env.APP_NAME ?? "boss_server";
const LOG_LEVEL = process.env.LOG_LEVEL ?? "info";
const DATABASE_URL = process.env.DATABASE_URL ?? `postgres://${HOST}:5432/${APP_NAME}`;
const DATABASE_POOL_MAX = Number(process.env.DATABASE_POOL_MAX ?? 10);

export const env = {
  TZ,
  PORT,
  HOST,
  NODE_ENV,
  APP_URL,
  APP_KEY,
  APP_NAME,
  LOG_LEVEL,
  DATABASE_URL,
  DATABASE_POOL_MAX,
  CALLBACK_PROXY_IP: process.env.CALLBACK_PROXY_IP?.trim(),
  CLIENT_SERVER_URL: process.env.CLIENT_SERVER_URL ?? "http://127.0.0.1:8787",
  CLIENT_SERVER_API_KEY: process.env.CLIENT_SERVER_API_KEY,
} as const;

if (NODE_ENV === "production") {
  if (
    !process.env.APP_URL ||
    !process.env.DATABASE_URL ||
    !process.env.CLIENT_SERVER_URL ||
    APP_KEY.length < 32 ||
    !env.CLIENT_SERVER_API_KEY?.trim()
  )
    throw new Error("请配置生产地址、数据库和 CLIENT_SERVER_API_KEY，APP_KEY 至少 32 位");
}
