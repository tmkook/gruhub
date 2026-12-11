import { sql } from "drizzle-orm";
import { env } from "#env";

/** 系统配置的时区（来源：.env 的 TZ） */
export const APP_TIMEZONE = env.TZ;

const partFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(tz: string): Intl.DateTimeFormat {
  let fmt = partFormatterCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
    partFormatterCache.set(tz, fmt);
  }
  return fmt;
}

export function datePartsInZone(date: Date, tz: string = APP_TIMEZONE) {
  const parts = getFormatter(tz).formatToParts(date);
  const pick = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? "0");
  const hour = pick("hour");
  return {
    year: pick("year"),
    month: pick("month"),
    day: pick("day"),
    hour: hour === 24 ? 0 : hour,
    minute: pick("minute"),
    second: pick("second"),
  };
}

/** 将指定时区的墙上时间转换为准确的 Date 实例 */
export function zonedWallTimeToDate(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
  tz: string = APP_TIMEZONE,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, second, ms);
  let guess = targetAsUtc;
  for (let i = 0; i < 2; i++) {
    const p = datePartsInZone(new Date(guess), tz);
    const actualAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, ms);
    const diff = actualAsUtc - targetAsUtc;
    if (diff === 0) break;
    guess -= diff;
  }
  return new Date(guess);
}

/** 按系统时区返回「今天 + offsetDays」的 00:00:00.000 */
export function tzDayStart(offsetDays = 0, tz: string = APP_TIMEZONE): Date {
  const now = datePartsInZone(new Date(), tz);
  const shifted = new Date(Date.UTC(now.year, now.month - 1, now.day + offsetDays));
  return zonedWallTimeToDate(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    0,
    0,
    0,
    0,
    tz,
  );
}

/** 日期筛选输入（YYYY-MM-DD）按系统时区转当天 00:00:00.000；非法值返回 undefined */
export function dayStart(value: string, tz: string = APP_TIMEZONE): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  return zonedWallTimeToDate(Number(match[1]), Number(match[2]), Number(match[3]), 0, 0, 0, 0, tz);
}

/** 日期筛选输入（YYYY-MM-DD）按系统时区转当天 23:59:59.999；非法值返回 undefined */
export function dayEnd(value: string, tz: string = APP_TIMEZONE): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return undefined;
  return zonedWallTimeToDate(Number(match[1]), Number(match[2]), Number(match[3]), 23, 59, 59, 999, tz);
}

/** 按系统时区格式化为 YYYYMMDD 整数 */
export function formatStatDate(date: Date, tz: string = APP_TIMEZONE): number {
  const p = datePartsInZone(date, tz);
  return Number(
    `${p.year}${String(p.month).padStart(2, "0")}${String(p.day).padStart(2, "0")}`,
  );
}

/** 按系统时区返回昨天的 YYYYMMDD 整数 */
export function yesterdayStatDate(tz: string = APP_TIMEZONE): number {
  return formatStatDate(tzDayStart(-1, tz), tz);
}

/** 将 YYYYMMDD 统计日期按系统时区展开为 [start, end) 时间区间 */
export function parseStatDateRange(
  statDate: number,
  tz: string = APP_TIMEZONE,
): { start: Date; end: Date } {
  const text = String(statDate);
  if (!/^\d{8}$/.test(text)) {
    throw new Error(`stat_date 必须是 YYYYMMDD，收到 ${statDate}`);
  }
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(4, 6));
  const day = Number(text.slice(6, 8));
  const start = zonedWallTimeToDate(year, month, day, 0, 0, 0, 0, tz);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  const end = zonedWallTimeToDate(
    next.getUTCFullYear(),
    next.getUTCMonth() + 1,
    next.getUTCDate(),
    0,
    0,
    0,
    0,
    tz,
  );
  return { start, end };
}

/** 按系统时区格式化为 YYYYMMDDHHmmss（订单号时间戳） */
export function formatOrderTimestamp(date: Date, tz: string = APP_TIMEZONE): string {
  const p = datePartsInZone(date, tz);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${p.year}${pad(p.month)}${pad(p.day)}${pad(p.hour)}${pad(p.minute)}${pad(p.second)}`;
}

/** Drizzle SQL 片段：系统时区当日 00:00:00 */
export function sqlTodayStart() {
  return sql`(date_trunc('day', now() at time zone ${APP_TIMEZONE}) at time zone ${APP_TIMEZONE})`;
}
