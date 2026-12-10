/**
 * 环境配置：唯一读取 process.env 的地方，业务层只 import env。
 * 变量清单与默认值以根目录 `.env.example` 为准。
 */
const DEFAULT_SECRET_KEY = 'zKnvmVAvvme6LkslvTeAUXkpeoEpo'
const TZ = process.env.TZ ?? "UTC"
const PORT = Number(process.env.PORT ?? 3333)
const HOST = process.env.HOST ?? "localhost"
const NODE_ENV = process.env.NODE_ENV ?? "development"
const APP_URL = process.env.APP_URL ?? `http://${HOST}:${PORT}`
const APP_KEY = process.env.APP_KEY ?? DEFAULT_SECRET_KEY
const APP_NAME = process.env.APP_NAME ?? "your-app-name"
const LOG_LEVEL = process.env.LOG_LEVEL ?? "info"
const BETTER_AUTH_URL = process.env.BETTER_AUTH_URL ?? `http://${HOST}:${PORT}`
const BETTER_AUTH_SECRET = process.env.BETTER_AUTH_SECRET ?? DEFAULT_SECRET_KEY
const DATABASE_URL = process.env.DATABASE_URL ?? `postgres://${HOST}:5432/${APP_NAME}`
const DATABASE_POOL_MAX = Number(process.env.DATABASE_POOL_MAX ?? 10)

export const env = {
  TZ,
  PORT,
  HOST,
  NODE_ENV,
  APP_URL,
  APP_KEY,
  APP_NAME,
  LOG_LEVEL,
  BETTER_AUTH_URL,
  BETTER_AUTH_SECRET,
  DATABASE_URL,
  DATABASE_POOL_MAX,
} as const;

export function upstreamNotifyKey(gatewayId: number) {
  return process.env[`UPSTREAM_NOTIFY_KEY_${gatewayId}`];
}

export function upstreamCredentialKey() {
  const key = Buffer.from(process.env.UPSTREAM_CREDENTIAL_KEY ?? "", "base64");
  if (key.length !== 32) throw new Error("缺少授权加密配置");
  return key;
}
