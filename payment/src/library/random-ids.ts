import { randomBytes } from "node:crypto";
import { formatOrderTimestamp } from "./timezone";

/**
 * 系统订单号：前缀 + 系统时区时间戳 + 8 位随机 hex
 * 示例：ORD20261211184000A1B2C3D4（25 字符，符合 varchar(64)）
 */
export function generateOrderNo(prefix = "ORD"): string {
  const ts = formatOrderTimestamp(new Date());
  const rand = randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}${ts}${rand}`;
}

/** 商户应用 app_id：app_ + 16 位随机 hex（20 字符，符合 varchar(32)） */
export function generateAppId(): string {
  return `app_${randomBytes(8).toString("hex")}`;
}

/** 商户应用签名密钥：64 位随机 hex（符合 varchar(128)） */
export function generateAppKey(): string {
  return randomBytes(32).toString("hex");
}
