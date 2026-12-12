import type { GatewayQueryStatus } from "../base-adapter";

export const DEFAULT_DOUYIN_HOST = "www.douyin.com";
export const DEFAULT_DOUYIN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const DEFAULT_DOUYIN_H5_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

export type DouyinMode = "pc" | "h5";
export type DouyinChannel = "wx" | "alipay" | "qrcode";

const TP_PAY_ORIGIN = "https://tp-pay.snssdk.com";
const AUTH_EXPIRED_CODES = new Set([20003, 4005436]);

export interface DouyinConfig {
  mode?: DouyinMode;
  host?: string;
  user_agent?: string;
  authorizationUrl?: string;
  pay_channel?: string;
  diamond_id?: number | string;
  way?: number | string;
  source?: number | string;
  platform?: string;
  guide_source?: string;
  redirect_url?: string;
  caijing_pay_params?: Record<string, unknown>;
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
  payChannel?: DouyinChannel;
  cashdeskUrl?: string;
  tradeNo?: string;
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

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;
type JsonObj = Record<string, unknown>;

const CHANNEL_SCENE: Record<DouyinChannel, string> = {
  wx: "WX_H5",
  alipay: "ALI_H5",
  qrcode: "WX_NATIVE,PC",
};

/** 规范化支付渠道；H5 只允许 wx / alipay，PC 还允许 qrcode。 */
export function parseDouyinChannel(
  raw: unknown,
  mode: DouyinMode,
): DouyinChannel | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (["wx", "wechat", "weixin", "微信"].includes(v)) return "wx";
  if (["alipay", "ali", "支付宝"].includes(v)) return "alipay";
  if (mode === "pc" && ["qrcode", "qr", "扫码"].includes(v)) return "qrcode";
  return null;
}

function getHost(config: DouyinConfig): string {
  const raw = typeof config.host === "string" && config.host.trim()
    ? config.host.trim()
    : DEFAULT_DOUYIN_HOST;
  const host = raw.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error(`非法的抖音网关主机配置: ${raw}`);
  return host;
}

function makeSignal(config: DouyinConfig, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(config.timeoutMs ?? 20_000);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function parseJson(raw: unknown): JsonObj | null {
  if (typeof raw !== "string" || !raw.trim().startsWith("{")) return null;
  try {
    const val: unknown = JSON.parse(raw);
    return val && typeof val === "object" && !Array.isArray(val) ? (val as JsonObj) : null;
  } catch {
    return null;
  }
}

function httpsUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" && !u.username && !u.password ? u.href : "";
  } catch {
    return "";
  }
}

function pickChannelUrl(inner: JsonObj, outer: JsonObj, channel: "wx" | "alipay"): string {
  const list = channel === "wx"
    ? [inner.mweb_url, outer.mweb_url]
    : [inner.url, inner.alipay_url, outer.url, outer.alipay_url];
  for (const item of list) {
    const url = httpsUrl(item);
    if (url) return url;
  }
  return "";
}

function apiCode(json: JsonObj | null): number | null {
  const direct = json?.status_code;
  if (typeof direct === "number" && Number.isSafeInteger(direct)) return direct;
  const nested = (json?.data as JsonObj | undefined)?.status_code;
  return typeof nested === "number" && Number.isSafeInteger(nested) ? nested : null;
}

function apiMessage(json: JsonObj | null, fallback: string): string {
  const d = (json?.data as JsonObj | undefined) ?? {};
  for (const v of [d.prompts, d.message, d.status_message, d.status_msg, json?.status_message, json?.status_msg, json?.message]) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return fallback;
}

function douyinHeaders(config: DouyinConfig, cookie: string, extra: Record<string, string> = {}) {
  const host = getHost(config);
  const isH5 = config.mode === "h5";
  return {
    "User-Agent": config.user_agent || (isH5 ? DEFAULT_DOUYIN_H5_UA : DEFAULT_DOUYIN_UA),
    Accept: "application/json, text/plain, */*",
    Cookie: cookie,
    Referer: isH5 ? `https://${host}/pay` : `https://${host}/pay?lang=zh-CN`,
    Origin: `https://${host}`,
    ...extra,
  };
}

async function douyinJson(
  method: "GET" | "POST",
  path: string,
  params: Record<string, string>,
  cookie: string,
  config: DouyinConfig,
  extraHeaders: Record<string, string> = {},
  signal?: AbortSignal,
  fetchImpl: FetchLike = fetch,
): Promise<JsonObj | null> {
  const url = new URL(`https://${getHost(config)}${path}`);
  url.search = new URLSearchParams(params).toString();
  const res = await fetchImpl(url, {
    method,
    headers: douyinHeaders(config, cookie, extraHeaders),
    redirect: "error",
    signal: makeSignal(config, signal),
  });
  if (!res.ok) throw new Error(`抖音接口响应异常: HTTP ${res.status}`);
  return parseJson(await res.text());
}

/** 调 tp-pay.snssdk.com 收银台接口（无需 Cookie） */
async function tpPost(
  path: string,
  form: Record<string, string>,
  referer: string,
  ua: string,
  config: DouyinConfig,
  signal?: AbortSignal,
  fetchImpl: FetchLike = fetch,
): Promise<JsonObj> {
  const res = await fetchImpl(`${TP_PAY_ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "User-Agent": ua,
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: referer,
      Origin: TP_PAY_ORIGIN,
      "x-tt-env": "prod",
      devinfo: JSON.stringify({ req_ip: "", ua, version: "3.1.1" }),
    },
    body: new URLSearchParams(form).toString(),
    redirect: "error",
    signal: makeSignal(config, signal),
  });
  if (!res.ok) throw new Error(`抖音收银台接口响应异常: HTTP ${res.status}`);
  const json = parseJson(await res.text());
  if (!json) throw new DouyinApiError("抖音收银台响应格式无效");
  if (json.code !== "CA0000") {
    const err = (json.error as JsonObj | undefined) ?? {};
    const msg =
      (typeof err.msg === "string" && err.msg.trim()) ||
      (typeof err.inner_msg === "string" && err.inner_msg.trim()) ||
      `抖音收银台确认失败 (code=${String(json.code ?? "unknown")})`;
    throw new DouyinApiError(msg);
  }
  return json;
}

/**
 * PC 收银台确认链路：
 * 1. trade_create(pc) → 拿 process / trade_no
 * 2. trade_confirm(pc, qrcode) → 拿聚合二维码链接（含 qrPapiId）
 * 3. 若目标是 wx / alipay，再用 qrPapiId 调 trade_create(h5) + trade_confirm(h5) 提取 mweb_url / alipay url
 */
async function confirmPcCashdesk(
  cashdeskUrl: string,
  channel: DouyinChannel,
  config: DouyinConfig,
  signal?: AbortSignal,
  fetchImpl: FetchLike = fetch,
) {
  const pcPapiId = (() => {
    try { return new URL(cashdeskUrl).searchParams.get("papi_id")?.trim() ?? ""; } catch { return ""; }
  })();
  if (!pcPapiId) throw new DouyinApiError("抖音 PC 收银台链接缺少 papi_id");

  const returnUrl = String(config.redirect_url ?? `https://${getHost(config)}/pay?lang=zh-CN`);
  const pcUa = config.user_agent || DEFAULT_DOUYIN_UA;
  const riskOf = (ua: string) => JSON.stringify({
    os_version: "", version_code: "", did: "", iid: "", aid: "",
    app_name: "", device_platform: "", device_type: "", user_agent: ua,
  });

  // 1. PC trade_create
  const pcCreate = await tpPost("/gateway-cashier/tp.cashier.trade_create", {
    scene: "pc",
    risk_info: riskOf(pcUa),
    biz_content: JSON.stringify({ params: { papi_id: pcPapiId } }),
  }, cashdeskUrl, pcUa, config, signal, fetchImpl);

  const pcProcess = typeof pcCreate.process === "string" ? pcCreate.process : "";
  const tradeNo = String(((pcCreate.data as JsonObj)?.trade_info as JsonObj)?.trade_no ?? "").trim();
  if (!pcProcess || !tradeNo) throw new DouyinApiError("抖音 PC 收银台缺少 process 或 trade_no");

  // 2. PC trade_confirm(qrcode)
  const qrConfirm = await tpPost("/gateway-cashier/tp.cashier.trade_confirm", {
    scene: "pc",
    risk_info: riskOf(pcUa),
    process: pcProcess,
    channel_support_scene: CHANNEL_SCENE.qrcode,
    biz_content: JSON.stringify({
      trade_no: tradeNo,
      ptcode: "qrcode",
      ptcode_info: { return_url: returnUrl },
    }),
  }, cashdeskUrl, pcUa, config, signal, fetchImpl);

  const qrData = parseJson(((qrConfirm.data as JsonObj)?.pay_params as JsonObj)?.data) ?? {};
  const qrUrl = httpsUrl(qrData.data);
  if (!qrUrl) throw new DouyinApiError("抖音 PC 收银台未返回有效的聚合扫码链接");
  if (channel === "qrcode") {
    return { payUrl: qrUrl, cashdeskUrl, tradeNo, ptcode: "qrcode", tradeType: "QRCODE" };
  }

  // 3. H5 trade_create + trade_confirm(wx / alipay)
  const qrPapiId = new URL(qrUrl).searchParams.get("papi_id")?.trim() ?? "";
  if (!qrPapiId) throw new DouyinApiError("抖音聚合扫码链接缺少 papi_id");

  const h5Referer = `${TP_PAY_ORIGIN}/cashdesk`;
  const h5Create = await tpPost("/gateway-cashier/tp.cashier.trade_create", {
    scene: "h5",
    risk_info: riskOf(DEFAULT_DOUYIN_H5_UA),
    biz_content: JSON.stringify({ params: { papi_id: qrPapiId } }),
  }, h5Referer, DEFAULT_DOUYIN_H5_UA, config, signal, fetchImpl);

  const h5Process = typeof h5Create.process === "string" ? h5Create.process : "";
  const h5TradeNo = String(((h5Create.data as JsonObj)?.trade_info as JsonObj)?.trade_no ?? "").trim() || tradeNo;
  if (!h5Process) throw new DouyinApiError("抖音收银台 H5 trade_create 缺少 process");

  const h5Confirm = await tpPost("/gateway-cashier/tp.cashier.trade_confirm", {
    scene: "h5",
    risk_info: riskOf(DEFAULT_DOUYIN_H5_UA),
    process: h5Process,
    channel_support_scene: CHANNEL_SCENE[channel],
    biz_content: JSON.stringify({
      trade_no: h5TradeNo,
      ptcode: channel,
      ptcode_info: { return_url: returnUrl },
    }),
  }, h5Referer, DEFAULT_DOUYIN_H5_UA, config, signal, fetchImpl);

  const payParams = ((h5Confirm.data as JsonObj)?.pay_params as JsonObj) ?? {};
  const inner = parseJson(payParams.data) ?? {};
  const payUrl = pickChannelUrl(inner, {}, channel);
  if (!payUrl) {
    throw new DouyinApiError(
      channel === "wx" ? "抖音 PC 收银台确认未返回有效的微信 mweb_url" : "抖音 PC 收银台确认未返回有效的支付宝 url",
    );
  }
  const tradeType = typeof payParams.trade_type === "string" && payParams.trade_type.trim()
    ? payParams.trade_type.trim()
    : undefined;
  return { payUrl, cashdeskUrl, tradeNo: h5TradeNo, ptcode: channel, tradeType };
}

/** 验证抖音 Cookie 并获取用户标识、昵称与钻石余额。 */
export async function fetchDouyinUserInfo(
  cookie: string,
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinUserInfo | null> {
  if (!cookie.trim()) return null;

  const wallet = await douyinJson("GET", "/webcast/wallet/info/", { aid: "1128" }, cookie, config, {}, undefined, fetchImpl);
  if (apiCode(wallet) !== 0) return null;

  const d = (wallet?.data as JsonObj) ?? {};
  const userId = d.user_id != null ? String(d.user_id).trim() : "";
  if (!userId) return null;

  const walletShortId = d.short_id != null ? String(d.short_id).trim() : "";
  let externalId = walletShortId && walletShortId !== "0" ? walletShortId : userId;
  const balance = Number(d.diamond ?? d.money ?? 0);
  let nickname = "";
  let avatar: string | undefined;

  // 非致命补充：拉取昵称、头像、short_id
  try {
    const profile = await douyinJson(
      "GET",
      "/webcast/wallet_diamond_api/recharge_external_user_info_cache/list/",
      { aid: "1128", source: "8", guide_source: "pc_official_website" },
      cookie,
      config,
      {},
      undefined,
      fetchImpl,
    );
    const list = (profile?.data as JsonObj)?.user_info;
    const current = Array.isArray(list)
      ? list.find((item): item is JsonObj => Boolean(item) && typeof item === "object" && (item as JsonObj).is_current_user === true)
      : undefined;
    if (apiCode(profile) === 0 && current) {
      const sid = current.short_id != null ? String(current.short_id).trim() : "";
      if (sid && sid !== "0") externalId = sid;
      if (typeof current.nick_name === "string" && current.nick_name.trim()) {
        nickname = current.nick_name.trim().slice(0, 100);
      }
      const pic = httpsUrl(current.avatar_url ?? current.avatar ?? current.avatar_thumb);
      if (pic) avatar = pic;
    }
  } catch {
    // 忽略昵称拉取异常
  }

  return {
    externalId,
    nickname: nickname || externalId,
    balance: Number.isFinite(balance) ? Math.trunc(balance) : 0,
    ...(avatar ? { avatar } : {}),
  };
}

/**
 * 抖音建单（支持 PC 与 H5）：
 * - H5：建单携带 caijing_pay_params，直接提取微信 mweb_url 或支付宝 url
 * - PC：未配置 pay_channel 时返回 cashdesk_pc；配置 pay_channel 时走收银台 trade_confirm 提取直连链接
 */
export async function createDouyinOrder(
  input: { amount: number; cookie: string; payChannel?: string; signal?: AbortSignal },
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinCreateOrderResult> {
  const mode: DouyinMode = config.mode === "h5" ? "h5" : "pc";
  const rawChannel = input.payChannel ?? config.pay_channel ?? (mode === "h5" ? "wx" : undefined);
  const channel = typeof rawChannel === "string" && rawChannel.trim()
    ? parseDouyinChannel(rawChannel, mode)
    : null;
  if (typeof rawChannel === "string" && rawChannel.trim() && !channel) {
    throw new DouyinApiError(
      mode === "h5"
        ? `不支持的抖音 H5 支付渠道: ${rawChannel}（仅支持 wx / alipay）`
        : `不支持的抖音 PC 支付渠道: ${rawChannel}（仅支持 wx / alipay / qrcode）`,
    );
  }

  const host = getHost(config);

  // 1. HEAD 拿 CSRF token
  const csrfRes = await fetchImpl(`https://${host}/webcast/wallet_api/diamond_buy_external_safe`, {
    method: "HEAD",
    headers: douyinHeaders(config, input.cookie, {
      "x-secsdk-csrf-request": "1",
      "x-secsdk-csrf-version": "2.0.4",
    }),
    redirect: "error",
    signal: makeSignal(config, input.signal),
  });
  const rawCsrf = csrfRes.headers.get("x-ware-csrf-token") ?? "";
  const csrfParts = rawCsrf.split(",");
  const csrfToken = (csrfParts.length > 1 ? csrfParts[1] : csrfParts[0])?.trim() ?? "";

  // 2. 组装 PC 或 H5 建单参数并 POST
  const query: Record<string, string> = mode === "h5" && channel
    ? {
        diamond_id: String(config.diamond_id ?? 666666),
        source: String(config.source ?? 5),
        way: String(config.way ?? 0),
        aid: "1128",
        platform: String(config.platform ?? "iphone"),
        customized_price: String(input.amount),
        customized_diamond_count_x_10: String(input.amount),
        biz_extra: JSON.stringify({ is_default_package: "0", ...(config.biz_extra ?? {}) }),
        extra: JSON.stringify({
          domin_type: /douyin/i.test(host) ? 1 : 0,
          create_pay_type: "1",
          caijing_pay_params: JSON.stringify({
            ptcode: channel,
            channel_support_scene: CHANNEL_SCENE[channel],
            risk_info: JSON.stringify({ is_sdk_standard: "1" }),
            jh_pass_through: JSON.stringify({ jh_ext_info: null, prepay_continue: "1", vid_list: [] }),
            h5_build_version: "1.0.0",
            ptcode_info: JSON.stringify({ support_asset_standard: "1" }),
            ...(config.caijing_pay_params ?? {}),
          }),
          is_default_package: "0",
          ...(config.extra ?? {}),
        }),
        two_factory_auth_verify_info: "",
        recharge_channel: JSON.stringify({ l1: "web", l2: "h5", l3: "browser" }),
        redirect_url: String(config.redirect_url ?? `https://${host}/pay?lang=zh-CN`),
        ...(typeof config.guide_source === "string" && config.guide_source.trim()
          ? { guide_source: config.guide_source.trim() }
          : {}),
      }
    : {
        diamond_id: String(config.diamond_id ?? 888888),
        source: String(config.source ?? 8),
        way: String(config.way ?? 0),
        aid: "1128",
        platform: String(config.platform ?? "unknown"),
        customized_price: String(input.amount),
        customized_diamond_count_x_10: String(input.amount),
        biz_extra: JSON.stringify(config.biz_extra ?? {}),
        extra: JSON.stringify({ is_net_bank_pay: 1, ab_test_type: "1", ...(config.extra ?? {}) }),
        guide_source: String(config.guide_source ?? "pc_official_website"),
        two_factory_auth_verify_info: "",
        recharge_channel: JSON.stringify({ l1: "web", l2: "pc", l3: "browser" }),
        redirect_url: String(config.redirect_url ?? `https://${host}/pay?lang=zh-CN`),
        webcast_language: "zh",
        webcast_lang_locale: "zh-CN",
      };
  if (config.queries && typeof config.queries === "object") Object.assign(query, config.queries);

  const json = await douyinJson(
    "POST",
    "/webcast/wallet_api/diamond_buy_external_safe/",
    query,
    input.cookie,
    config,
    {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(csrfToken ? { "x-secsdk-csrf-token": csrfToken } : {}),
    },
    input.signal,
    fetchImpl,
  );

  const code = apiCode(json);
  if (code !== 0) {
    const msg = apiMessage(json, `抖音建单失败 (status_code=${code ?? "unknown"})`);
    if (code !== null && AUTH_EXPIRED_CODES.has(code)) throw new DouyinAuthExpiredError(msg);
    throw new DouyinApiError(msg, code ?? undefined);
  }

  const data = (json?.data as JsonObj) ?? {};
  const orderId = data.order_id != null ? String(data.order_id).trim() : "";
  if (!orderId) throw new DouyinApiError("抖音建单响应缺少 order_id", code);

  const expiresAt = new Date(Date.now() + Math.max(60, Number(config.orderExpirySeconds ?? 300)) * 1000);
  const payType = String(data.pay_type ?? "");

  // 3A. H5：严格从 data.params JSON 提取微信 mweb_url 或支付宝 url
  if (mode === "h5" && (channel === "wx" || channel === "alipay")) {
    const outer = parseJson(data.params);
    if (!outer) throw new DouyinApiError("抖音 H5 建单响应缺少渠道确认参数");
    const actualPtcode = typeof outer.ptcode === "string" ? outer.ptcode.trim().toLowerCase() : "";
    if (actualPtcode && actualPtcode !== channel) {
      throw new DouyinApiError(`抖音 H5 返回渠道不匹配: 期望 ${channel}，实际 ${actualPtcode}`);
    }
    const inner = parseJson(outer.data) ?? (outer.data && typeof outer.data === "object" ? (outer.data as JsonObj) : {});
    const payUrl = pickChannelUrl(inner, outer, channel);
    if (!payUrl) {
      throw new DouyinApiError(
        channel === "wx" ? "抖音 H5 建单未返回有效的微信 mweb_url" : "抖音 H5 建单未返回有效的支付宝 url",
      );
    }
    const cashdeskUrl = httpsUrl(outer.cashdesk_url) || undefined;
    const tradeNo = typeof outer.trade_no === "string" && outer.trade_no.trim() ? outer.trade_no.trim() : undefined;
    return {
      orderId,
      payUrl,
      payType,
      payChannel: channel,
      ...(cashdeskUrl ? { cashdeskUrl } : {}),
      ...(tradeNo ? { tradeNo } : {}),
      expiresAt,
      raw: {
        order_id: orderId,
        pay_type: data.pay_type ?? null,
        pay_channel: channel,
        ptcode: actualPtcode || channel,
        trade_type: outer.trade_type ?? null,
        trade_no: tradeNo ?? null,
        cashdesk_url: cashdeskUrl ?? null,
      },
    };
  }

  // 3B. PC：拿到 cashdesk_pc（或兜底 scheme），配了渠道则继续走收银台 confirm
  const rawParams = typeof data.params === "string" ? data.params.trim() : "";
  if (!rawParams) throw new DouyinApiError("抖音建单响应缺少有效支付参数", code);

  let payUrl = httpsUrl(rawParams);
  if (!payUrl) {
    const outer = parseJson(rawParams);
    const inner = outer ? (parseJson(outer.data) ?? (outer.data as JsonObj) ?? {}) : {};
    payUrl =
      httpsUrl(inner.mweb_url) ||
      httpsUrl(inner.url) ||
      httpsUrl(inner.alipay_url) ||
      httpsUrl(outer?.cashdesk_url) ||
      `snssdk1128://cjpay?params=${encodeURIComponent(rawParams)}`;
  }

  if (channel) {
    const confirmed = await confirmPcCashdesk(payUrl, channel, config, input.signal, fetchImpl);
    return {
      orderId,
      payUrl: confirmed.payUrl,
      payType,
      payChannel: channel,
      cashdeskUrl: confirmed.cashdeskUrl,
      ...(confirmed.tradeNo ? { tradeNo: confirmed.tradeNo } : {}),
      expiresAt,
      raw: {
        order_id: orderId,
        pay_type: data.pay_type ?? null,
        pay_channel: channel,
        ptcode: confirmed.ptcode,
        trade_type: confirmed.tradeType ?? null,
        trade_no: confirmed.tradeNo ?? null,
        cashdesk_url: confirmed.cashdeskUrl,
      },
    };
  }

  return {
    orderId,
    payUrl,
    payType,
    expiresAt,
    raw: { order_id: orderId, pay_type: data.pay_type ?? null },
  };
}

/** 抖音查单接口。 */
export async function queryDouyinOrder(
  input: { orderId: string; cookie: string; expectedAmount?: number; signal?: AbortSignal },
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinQueryOrderResult> {
  const json = await douyinJson(
    "GET",
    "/webcast/wallet_api/query_order/",
    { aid: "1128", order_id: input.orderId, source: "3" },
    input.cookie,
    config,
    {},
    input.signal,
    fetchImpl,
  );

  const code = apiCode(json);
  if (code !== 0) {
    return {
      status: "unknown",
      gatewayNo: input.orderId,
      raw: { status_code: code, message: apiMessage(json, "查单失败") },
    };
  }

  const d = (json?.data as JsonObj) ?? {};
  const rawStatus = Number(d.status);
  const rawAmount = d.money ?? d.price;
  const amount = rawAmount != null && Number.isFinite(Number(rawAmount)) ? Number(rawAmount) : undefined;
  const returnedId = d.order_id != null ? String(d.order_id).trim() : null;
  const matchesOrder = returnedId === null || returnedId === input.orderId;
  const matchesAmount = input.expectedAmount === undefined || amount === undefined || amount === input.expectedAmount;

  let status: GatewayQueryStatus = "unknown";
  let paidAt: Date | undefined;
  if (rawStatus === 1 && matchesOrder && matchesAmount) {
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
    raw: { status: d.status ?? null, money: d.money ?? d.price ?? null, create_time: d.create_time ?? null },
  };
}
