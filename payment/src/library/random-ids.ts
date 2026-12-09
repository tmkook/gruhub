import { randomBytes } from "node:crypto";

/**
 * 系统订单号：前缀 + UTC 时间戳 + 8 位随机 hex
 * 例：ORD2026120812300019AF3C21
 */
export function generateOrderNo(prefix = "ORD"): string {
  const d = new Date();
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  const ts = [
    d.getUTCFullYear(),
    pad(d.getUTCMonth() + 1),
    pad(d.getUTCDate()),
    pad(d.getUTCHours()),
    pad(d.getUTCMinutes()),
    pad(d.getUTCSeconds()),
  ].join("");
  return `${prefix}${ts}${randomBytes(4).toString("hex").toUpperCase()}`;
}

/** 应用 ID：app_ + 16 位随机 hex */
export function generateAppId(): string {
  return `app_${randomBytes(8).toString("hex")}`;
}

/** 应用密钥：32 字节随机 hex */
export function generateAppKey(): string {
  return randomBytes(32).toString("hex");
}
