import { hkdfSync } from "node:crypto";

/**
 * 环境配置：唯一读取 process.env 的地方，业务层只 import env。
 * 变量清单与默认值以根目录 `.env.example` 为准。
 */
const DEFAULT_SECRET_KEY = 'eNIvHd+pFtg6CRi+39yJGTN77U3w104fx29PmGkz4JE='
const TZ = process.env.TZ?.trim() || "Asia/Shanghai"
const PORT = Number(process.env.PORT ?? 3333)
const HOST = process.env.HOST ?? "localhost"
const NODE_ENV = process.env.NODE_ENV ?? "development"
const APP_URL = process.env.APP_URL ?? `http://${HOST}:${PORT}`
const APP_KEY = process.env.APP_KEY ?? DEFAULT_SECRET_KEY
const APP_NAME = process.env.APP_NAME ?? "your-app-name"
const LOG_LEVEL = process.env.LOG_LEVEL ?? "info"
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
  DATABASE_URL,
  DATABASE_POOL_MAX,
} as const;

let cachedCredentialKey: Buffer | null = null;

/** 由全局 APP_KEY 经 HKDF-SHA256 派生 32 字节 AES-256-GCM 密钥，用于加解密上游账号凭证。 */
export function upstreamCredentialKey(): Buffer {
  if (!APP_KEY || (NODE_ENV === "production" && APP_KEY === DEFAULT_SECRET_KEY)) {
    throw new Error("生产环境必须配置独立的 APP_KEY");
  }
  if (!cachedCredentialKey) {
    cachedCredentialKey = Buffer.from(
      hkdfSync("sha256", APP_KEY, "", "upstream-credential", 32),
    );
  }
  return cachedCredentialKey;
}
