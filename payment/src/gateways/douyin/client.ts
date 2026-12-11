import type { GatewayQueryStatus } from "../base-adapter";

export const DEFAULT_DOUYIN_HOST = "www.douyin.com";

export const DEFAULT_DOUYIN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const API = {
  createOrderCsrf: "/webcast/wallet_api/diamond_buy_external_safe",
  createOrder: "/webcast/wallet_api/diamond_buy_external_safe/",
  queryOrder: "/webcast/wallet_api/query_order/",
  walletInfo: "/webcast/wallet/info/",
  userInfoCacheList:
    "/webcast/wallet_diamond_api/recharge_external_user_info_cache/list/",
} as const;

const AUTH_EXPIRED_CODES = new Set([20003, 4005436]);

export interface DouyinConfig {
  host?: string;
  user_agent?: string;
  authorizationUrl?: string;
  diamond_id?: number | string;
  way?: number | string;
  source?: number | string;
  guide_source?: string;
  redirect_url?: string;
  extra?: Record<string, unknown>;
  biz_extra?: Record<string, unknown>;
  queries?: Record<string, string>;
  orderExpirySeconds?: number;
  timeoutMs?: number;
  callbackSecret?: string;
  gatewayId?: number;
  deviceId?: number;
  [key: string]: unknown;
}

export interface DouyinUserInfo {
  externalId: string;
  nickname: string;
  balance: number;
  avatar?: string;
}

export interface DouyinCreateOrderResult {
  orderId: string;
  payUrl: string;
  payType: string;
  expiresAt: Date;
  raw: Record<string, unknown>;
}

export interface DouyinQueryOrderResult {
  status: GatewayQueryStatus;
  gatewayNo: string;
  paidAt?: Date;
  amount?: number;
  raw: Record<string, unknown>;
}

export class DouyinAuthExpiredError extends Error {
  constructor(message = "抖音账号登录已失效") {
    super(message);
    this.name = "DouyinAuthExpiredError";
  }
}

export class DouyinApiError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
  ) {
    super(message);
    this.name = "DouyinApiError";
  }
}

type FetchLike = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;

function resolveHost(config: DouyinConfig): string {
  const raw =
    typeof config.host === "string" && config.host.trim()
      ? config.host.trim()
      : DEFAULT_DOUYIN_HOST;
  const host = raw.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9.-]+$/i.test(host)) {
    throw new Error(`非法的抖音网关主机配置: ${raw}`);
  }
  return host;
}

function buildHeaders(
  config: DouyinConfig,
  cookie: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  const host = resolveHost(config);
  return {
    "User-Agent": config.user_agent || DEFAULT_DOUYIN_UA,
    Accept: "application/json, text/plain, */*",
    Cookie: cookie.replace(/\r?\n/g, "").trim(),
    Referer: `https://${host}/pay?lang=zh-CN`,
    Origin: `https://${host}`,
    ...extra,
  };
}

function codeOf(payload: Record<string, unknown> | null): number | null {
  if (!payload) return null;
  const direct = payload.status_code;
  if (typeof direct === "number" && Number.isSafeInteger(direct)) return direct;
  const data = payload.data;
  if (data && typeof data === "object") {
    const nested = (data as Record<string, unknown>).status_code;
    if (typeof nested === "number" && Number.isSafeInteger(nested)) return nested;
  }
  return null;
}

function messageOf(payload: Record<string, unknown> | null, fallback: string): string {
  if (!payload) return fallback;
  const data =
    payload.data && typeof payload.data === "object"
      ? (payload.data as Record<string, unknown>)
      : {};
  const candidates = [
    data.prompts,
    data.message,
    data.status_message,
    data.status_msg,
    payload.status_message,
    payload.status_msg,
    payload.message,
  ];
  for (const item of candidates) {
    if (typeof item === "string" && item.trim()) return item.trim();
  }
  return fallback;
}

function buildSignal(config: DouyinConfig, signal?: AbortSignal): AbortSignal {
  const timeoutMs = config.timeoutMs ?? 20_000;
  return signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);
}

async function requestJson(
  method: "GET" | "POST",
  path: string,
  params: Record<string, string>,
  cookie: string,
  config: DouyinConfig,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
  fetchImpl: FetchLike = fetch,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const host = resolveHost(config);
  const url = new URL(`https://${host}${path}`);
  url.search = new URLSearchParams(params).toString();

  const response = await fetchImpl(url, {
    method,
    headers: buildHeaders(config, cookie, extraHeaders),
    redirect: "error",
    signal: buildSignal(config, signal),
  });

  if (!response.ok) {
    throw new Error(`抖音接口响应异常: HTTP ${response.status}`);
  }

  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    return {
      status: response.status,
      json:
        parsed && typeof parsed === "object"
          ? (parsed as Record<string, unknown>)
          : null,
    };
  } catch {
    return { status: response.status, json: null };
  }
}

async function fetchCsrfToken(
  cookie: string,
  config: DouyinConfig,
  signal?: AbortSignal,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const host = resolveHost(config);
  const url = new URL(`https://${host}${API.createOrderCsrf}`);
  const response = await fetchImpl(url, {
    method: "HEAD",
    headers: buildHeaders(config, cookie, {
      "x-secsdk-csrf-request": "1",
      "x-secsdk-csrf-version": "2.0.4",
    }),
    redirect: "error",
    signal: buildSignal(config, signal),
  });
  const raw = response.headers.get("x-ware-csrf-token") ?? "";
  const parts = raw.split(",");
  return (parts.length > 1 ? parts[1] : parts[0])?.trim() ?? "";
}

function buildCreateOrderParams(
  amount: number,
  config: DouyinConfig,
): Record<string, string> {
  const host = resolveHost(config);
  const params: Record<string, string> = {
    diamond_id: String(config.diamond_id ?? 888888),
    source: String(config.source ?? 8),
    way: String(config.way ?? 0),
    aid: "1128",
    platform: "unknown",
    customized_price: String(amount),
    customized_diamond_count_x_10: String(amount),
    biz_extra: JSON.stringify(config.biz_extra ?? {}),
    extra: JSON.stringify({
      is_net_bank_pay: 1,
      ab_test_type: "1",
      ...(config.extra ?? {}),
    }),
    guide_source: String(config.guide_source ?? "pc_official_website"),
    two_factory_auth_verify_info: "",
    recharge_channel: JSON.stringify({ l1: "web", l2: "pc", l3: "browser" }),
    redirect_url: String(config.redirect_url ?? `https://${host}/pay?lang=zh-CN`),
    webcast_language: "zh",
    webcast_lang_locale: "zh-CN",
  };

  if (config.queries && typeof config.queries === "object") {
    Object.assign(params, config.queries);
  }

  return params;
}

function extractPayUrl(rawParams: unknown): string {
  if (typeof rawParams !== "string" || !rawParams.trim()) return "";
  const trimmed = rawParams.trim();

  if (/^https:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith("{")) {
    try {
      const outer = JSON.parse(trimmed) as Record<string, unknown>;
      const nested =
        typeof outer.data === "string" && outer.data.trim().startsWith("{")
          ? (JSON.parse(outer.data) as Record<string, unknown>)
          : outer.data && typeof outer.data === "object"
            ? (outer.data as Record<string, unknown>)
            : {};

      const candidates = [
        nested.mweb_url,
        nested.url,
        nested.alipay_url,
        outer.mweb_url,
        outer.cashdesk_url,
        outer.url,
        outer.alipay_url,
      ];
      for (const item of candidates) {
        if (typeof item === "string" && /^https:\/\//i.test(item.trim())) {
          return item.trim();
        }
      }
    } catch {
      // Fall through to app scheme fallback
    }
  }

  return `snssdk1128://cjpay?params=${encodeURIComponent(trimmed)}`;
}

/**
 * 验证抖音 Cookie 有效性并获取用户身份与钻石余额。
 * - Cookie 明确无效（status_code=20003 / 4005436 等）返回 null
 * - 网络或 HTTP 异常抛错（调用方可保留现有授权状态等待下次检测）
 */
export async function fetchDouyinUserInfo(
  cookie: string,
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinUserInfo | null> {
  if (!cookie.trim()) return null;

  const walletRes = await requestJson(
    "GET",
    API.walletInfo,
    { aid: "1128" },
    cookie,
    config,
    {},
    undefined,
    fetchImpl,
  );

  const walletCode = codeOf(walletRes.json);
  if (walletCode !== 0) {
    if (walletCode !== null && AUTH_EXPIRED_CODES.has(walletCode)) return null;
    return null;
  }

  const walletData = walletRes.json?.data as Record<string, unknown> | undefined;
  const userId = walletData?.user_id;
  const walletShortId = walletData?.short_id;
  if (userId === undefined || userId === null || String(userId).trim() === "") {
    return null;
  }

  let externalId =
    walletShortId !== undefined &&
    walletShortId !== null &&
    String(walletShortId).trim() !== "" &&
    String(walletShortId).trim() !== "0"
      ? String(walletShortId).trim()
      : String(userId).trim();
  const balance = Number(walletData?.diamond ?? walletData?.money ?? 0);
  let nickname = "";
  let avatar: string | undefined;

  // 尝试补充昵称、头像与 short_id（非致命，失败时退回 user_id）
  try {
    const profileRes = await requestJson(
      "GET",
      API.userInfoCacheList,
      { aid: "1128", source: "8", guide_source: "pc_official_website" },
      cookie,
      config,
      {},
      undefined,
      fetchImpl,
    );
    if (codeOf(profileRes.json) === 0) {
      const list = (profileRes.json?.data as Record<string, unknown> | undefined)
        ?.user_info;
      if (Array.isArray(list)) {
        const current = list.find(
          (item): item is Record<string, unknown> =>
            Boolean(item) &&
            typeof item === "object" &&
            (item as Record<string, unknown>).is_current_user === true,
        );
        if (current) {
          if (
            current.short_id !== undefined &&
            current.short_id !== null &&
            String(current.short_id).trim() !== "" &&
            String(current.short_id).trim() !== "0"
          ) {
            externalId = String(current.short_id).trim();
          }
          if (typeof current.nick_name === "string" && current.nick_name.trim()) {
            nickname = current.nick_name.trim().slice(0, 100);
          }
          const rawAvatar =
            current.avatar_url ?? current.avatar ?? current.avatar_thumb;
          if (typeof rawAvatar === "string" && /^https:\/\//i.test(rawAvatar)) {
            avatar = rawAvatar;
          }
        }
      }
    }
  } catch {
    // 昵称拉取失败不影响凭证验证结果
  }

  return {
    externalId,
    nickname: nickname || externalId,
    balance: Number.isFinite(balance) ? Math.trunc(balance) : 0,
    ...(avatar ? { avatar } : {}),
  };
}

/**
 * 调用抖音网页端钻石充值接口创建订单：
 * 1. HEAD /webcast/wallet_api/diamond_buy_external_safe 获取 x-ware-csrf-token
 * 2. POST /webcast/wallet_api/diamond_buy_external_safe/ 携带 x-secsdk-csrf-token 建单
 */
export async function createDouyinOrder(
  input: { amount: number; cookie: string; signal?: AbortSignal },
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinCreateOrderResult> {
  const csrfToken = await fetchCsrfToken(input.cookie, config, input.signal, fetchImpl);
  const params = buildCreateOrderParams(input.amount, config);
  const res = await requestJson(
    "POST",
    API.createOrder,
    params,
    input.cookie,
    config,
    {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(csrfToken ? { "x-secsdk-csrf-token": csrfToken } : {}),
    },
    input.signal,
    fetchImpl,
  );

  const code = codeOf(res.json);
  if (code !== 0) {
    const msg = messageOf(res.json, `抖音建单失败 (status_code=${code ?? "unknown"})`);
    if (code !== null && AUTH_EXPIRED_CODES.has(code)) {
      throw new DouyinAuthExpiredError(msg);
    }
    throw new DouyinApiError(msg, code ?? undefined);
  }

  const data = (res.json?.data ?? {}) as Record<string, unknown>;
  const orderId =
    data.order_id !== undefined && data.order_id !== null
      ? String(data.order_id).trim()
      : "";
  if (!orderId) {
    throw new DouyinApiError("抖音建单响应缺少 order_id", code);
  }

  const payUrl = extractPayUrl(data.params);
  if (!payUrl) {
    throw new DouyinApiError("抖音建单响应缺少有效支付参数", code);
  }

  const expirySeconds = Math.max(60, Number(config.orderExpirySeconds ?? 300));
  return {
    orderId,
    payUrl,
    payType: String(data.pay_type ?? ""),
    expiresAt: new Date(Date.now() + expirySeconds * 1000),
    raw: {
      order_id: orderId,
      pay_type: data.pay_type ?? null,
    },
  };
}

/**
 * 调用抖音查单接口查询订单状态。
 */
export async function queryDouyinOrder(
  input: {
    orderId: string;
    cookie: string;
    expectedAmount?: number;
    signal?: AbortSignal;
  },
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinQueryOrderResult> {
  const res = await requestJson(
    "GET",
    API.queryOrder,
    {
      aid: "1128",
      order_id: input.orderId,
      source: "3",
    },
    input.cookie,
    config,
    {},
    input.signal,
    fetchImpl,
  );

  const code = codeOf(res.json);
  if (code !== 0) {
    return {
      status: "unknown",
      gatewayNo: input.orderId,
      raw: {
        status_code: code,
        message: messageOf(res.json, "查单失败"),
      },
    };
  }

  const data = (res.json?.data ?? {}) as Record<string, unknown>;
  const rawStatus = Number(data.status);
  const rawAmount = data.money ?? data.price;
  const amount =
    rawAmount !== undefined && rawAmount !== null && Number.isFinite(Number(rawAmount))
      ? Number(rawAmount)
      : undefined;

  const returnedOrderId =
    data.order_id !== undefined && data.order_id !== null
      ? String(data.order_id).trim()
      : null;
  const orderMatches = returnedOrderId === null || returnedOrderId === input.orderId;
  const amountMatches =
    input.expectedAmount === undefined ||
    amount === undefined ||
    amount === input.expectedAmount;

  let status: GatewayQueryStatus = "unknown";
  let paidAt: Date | undefined;

  if (rawStatus === 1 && orderMatches && amountMatches) {
    status = "paid";
    paidAt = new Date();
  } else if (rawStatus === 0) {
    status = "pending";
  } else if (rawStatus === 2) {
    status = "failed";
  }

  return {
    status,
    gatewayNo: input.orderId,
    ...(paidAt ? { paidAt } : {}),
    ...(amount !== undefined ? { amount } : {}),
    raw: {
      status: data.status ?? null,
      money: data.money ?? data.price ?? null,
      create_time: data.create_time ?? null,
    },
  };
}
