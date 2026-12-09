import { createHmac, timingSafeEqual } from "node:crypto";

/** 不参与签名的字段（签名本身与身份标识） */
const EXCLUDED_KEYS = new Set([
  "sign",
  "signature",
  "app_key",
  "app_id",
  "nonce",
  "x-app-id",
  "x-timestamp",
  "x-signature",
  "x-nonce",
]);

/**
 * 待签名串：METHOD + "\n" + PATH + "\n" + 排序后的 key=value
 * - 排除空值、签名与身份字段
 * - 参数名按 ASCII 升序
 * - 值按 RFC 3986 编码（! ' ( ) * 也要编码）
 */
export function buildSignString(
  method: string,
  path: string,
  params: Record<string, unknown>,
): string {
  const query = Object.keys(params)
    .filter((key) => {
      if (EXCLUDED_KEYS.has(key.toLowerCase())) return false;
      const value = params[key];
      return value !== undefined && value !== null && value !== "";
    })
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => `${key}=${rfc3986(stringifyValue(params[key]))}`)
    .join("&");

  return `${method.toUpperCase()}\n${path}\n${query}`;
}

/** HMAC-SHA256，输出 hex 小写 */
export function hmacSha256Hex(secret: string, data: string): string {
  return createHmac("sha256", secret).update(data, "utf8").digest("hex");
}

/** 常量时间比较，避免时序攻击 */
export function verifySignature(
  secret: string,
  data: string,
  signature: string,
): boolean {
  const expected = hmacSha256Hex(secret, data);
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.toLowerCase(), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function stringifyValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value instanceof Date) return value.toISOString();
  return JSON.stringify(value);
}
