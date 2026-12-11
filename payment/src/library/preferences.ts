/** 后台用户偏好：主题与时区 */
import { env } from "#env";

export const DEFAULT_TIMEZONE = env.TZ;
export const DEFAULT_THEME = "system";
export const DEFAULT_STYLE = "vega";

/** 主题风格：对应 Basecoat 的 style pack，需与 public/static/themes 构建产物一致 */
export const STYLE_OPTIONS = [
  { value: "vega", label: "Vega" },
  { value: "nova", label: "Nova" },
  { value: "maia", label: "Maia" },
  { value: "lyra", label: "Lyra" },
  { value: "mira", label: "Mira" },
  { value: "luma", label: "Luma" },
  { value: "sera", label: "Sera" },
  { value: "rhea", label: "Rhea" },
] as const;

export type StylePreference = (typeof STYLE_OPTIONS)[number]["value"];

export const THEME_OPTIONS = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "system", label: "跟随系统" },
] as const;

export type ThemePreference = (typeof THEME_OPTIONS)[number]["value"];

/** 常用时区；仍接受任意合法 IANA 时区 */
export const TIMEZONE_OPTIONS = [
  { value: "Asia/Shanghai", label: "中国标准时间（上海）" },
  { value: "Asia/Hong_Kong", label: "香港时间" },
  { value: "Asia/Taipei", label: "台北时间" },
  { value: "Asia/Tokyo", label: "东京时间" },
  { value: "Asia/Seoul", label: "首尔时间" },
  { value: "Asia/Singapore", label: "新加坡时间" },
  { value: "Asia/Dubai", label: "迪拜时间" },
  { value: "Europe/London", label: "伦敦时间" },
  { value: "Europe/Paris", label: "巴黎时间" },
  { value: "America/New_York", label: "纽约时间" },
  { value: "America/Chicago", label: "芝加哥时间" },
  { value: "America/Los_Angeles", label: "洛杉矶时间" },
  { value: "UTC", label: "协调世界时（UTC）" },
] as const;

export function isValidStyle(value: string): value is StylePreference {
  return STYLE_OPTIONS.some((item) => item.value === value);
}
