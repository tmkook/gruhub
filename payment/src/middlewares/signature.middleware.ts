import { and, eq, isNull } from "drizzle-orm";
import { defineMiddleware } from "hono/handler";
import { db } from "#database";
import { merchant_apps } from "#database/schema";
import {
  InvalidSignatureError,
  InvalidTimestampError,
  IpNotAllowedError,
  UnauthorizedError,
  ValidationError,
} from "#library/errors";
import { isIpAllowed } from "#library/ip-allowlist";
import { buildSignString, verifySignature } from "#library/signature";

/** 认证后的商户应用身份（从 merchant_apps 派生的最小投影） */
export type AppIdentity = Pick<
  typeof merchant_apps.$inferSelect,
  "merchant_id" | "app_id" | "app_key"
>;

/** 签名中间件写入上下文的契约 */
export type AppIdentityContext = { Variables: { app: AppIdentity } };

/** 时间戳容差：5 分钟（秒） */
const MAX_SKEW_SEC = 5 * 60;

/**
 * 商户对接 API 验签：
 * 1. 校验 X-App-Id / X-Timestamp / X-Signature 存在
 * 2. 查应用并校验启用状态、IP 白名单
 * 3. 校验时间戳窗口
 * 4. 校验 HMAC-SHA256 签名
 */
export const signatureMiddleware = defineMiddleware<AppIdentityContext>(
  async (c, next) => {
    const appId = c.req.header("x-app-id");
    const timestamp = c.req.header("x-timestamp");
    const signature = c.req.header("x-signature");

    if (!appId || !timestamp || !signature) {
      throw new ValidationError({
        message: "缺少 X-App-Id / X-Timestamp / X-Signature",
      });
    }

    const [app] = await db
      .select()
      .from(merchant_apps)
      .where(
        and(
          eq(merchant_apps.app_id, appId),
          eq(merchant_apps.enabled, true),
          isNull(merchant_apps.deleted_at),
        ),
      )
      .limit(1);

    if (!app) throw new UnauthorizedError();

    const ip = clientIp(c.req.raw.headers);
    if (!isIpAllowed(ip, app.allowed_ips ?? [])) throw new IpNotAllowedError();

    const tsSec = Number(timestamp);
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !Number.isSafeInteger(tsSec) ||
      tsSec < 1e9 ||
      tsSec >= 1e12 ||
      Math.abs(nowSec - tsSec) > MAX_SKEW_SEC
    ) {
      throw new InvalidTimestampError();
    }

    const url = new URL(c.req.url);
    const path =
      c.req.method === "GET" ? `${url.pathname}${url.search}` : url.pathname;

    const body =
      c.req.method === "GET"
        ? ({} as Record<string, unknown>)
        : await readJsonBody(c);

    const params = {
      ...body,
      ...(c.req.method === "GET" ? c.req.query() : {}),
      timestamp,
    };

    const stringToSign = buildSignString(c.req.method, path, params);
    if (!verifySignature(app.app_key, stringToSign, signature)) {
      throw new InvalidSignatureError();
    }

    c.set("app", {
      merchant_id: app.merchant_id,
      app_id: app.app_id,
      app_key: app.app_key,
    });

    await next();
  },
);

/** 从请求头推导客户端 IP（生产应优先使用可信代理注入的头） */
function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return headers.get("x-real-ip") ?? "127.0.0.1";
}

async function readJsonBody(c: {
  req: { json: () => Promise<unknown> };
}): Promise<Record<string, unknown>> {
  try {
    const body = await c.req.json();
    return body && typeof body === "object"
      ? (body as Record<string, unknown>)
      : {};
  } catch {
    throw new ValidationError({ message: "请求体必须是合法 JSON" });
  }
}
