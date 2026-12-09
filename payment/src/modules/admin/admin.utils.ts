export function parsePagination(query: Record<string, string | undefined>) {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const rawLimit = Number(query.limit ?? 20) || 20;
  const limit = Math.min(100, Math.max(1, rawLimit));
  return { page, limit };
}

export function parseId(value?: string): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseBool(value?: string): boolean | undefined {
  if (value === "true") return true;
  if (value === "false") return false;
  return undefined;
}

/** 批量表单中的 ids */
export function parseIds(form: FormData): number[] {
  return form
    .getAll("ids")
    .map((value) => Number(value))
    .filter((id) => Number.isInteger(id) && id > 0);
}

/** 表单值只保留字符串字段（文件上传不在后台使用） */
export function formValues(
  body: Record<string, string | File>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(body)) {
    if (typeof value === "string") values[key] = value;
  }
  return values;
}

/** 逗号 / 换行分隔的 IP 列表 */
export function parseIpList(value?: string): string[] {
  if (!value) return [];
  return value
    .split(/[\s,，]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

/** 解析 JSON 对象文本；空值返回空对象 */
export function parseJsonObject(
  raw: string | undefined,
): Record<string, unknown> | null {
  const text = raw?.trim();
  if (!text) return {};
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    return value as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function errorRedirect(path: string, message: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(message)}`;
}

export function noticeRedirect(path: string, message: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}notice=${encodeURIComponent(message)}`;
}

/** 从错误对象提取可展示信息 */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
