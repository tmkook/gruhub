import type { GatewayQueryStatus } from "../base-adapter";

export const DEFAULT_DOUYIN_HOST = "www.douyin.com";
export const DEFAULT_DOUYIN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const DEFAULT_DOUYIN_H5_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 " +
  "(KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

const DEFAULT_REDIRECT_URL = `https://${DEFAULT_DOUYIN_HOST}/pay`;
const DEFAULT_TIMEOUT_MS = 20_000;
const TP_PAY_ORIGIN = "https://tp-pay.snssdk.com";
const AUTH_EXPIRED_CODES = new Set([20003, 4005436]);

export type DouyinMode = string;
export type DouyinChannel = "wx" | "alipay" | "qrcode";
export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

/** 极简抖音网关配置（仅暴露 authorizationUrl；协议参数、超时、码池有效期与入口策略全部由内部控制） */
export interface DouyinConfig {
  authorizationUrl?: string;
  /** 以下为框架运行期注入的上下文，无需在 adapter_config 中手填 */
  gatewayId?: number;
  gatewayPayType?: string;
  deviceId?: number;
  user_agent?: string;
}

export interface DouyinUserInfo {
  externalId: string;
  nickname: string;
  balance: number;
  avatar?: string;
}

export interface DouyinCreateOrderResult {
  orderId: string;
  mode: DouyinMode;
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

export interface DouyinEntryContext {
  amount: number;
  cookie: string;
  shortId?: string;
  channel?: DouyinChannel;
  userAgent?: string | null;
  orderExpirySeconds: number;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl: FetchLike;
}

/** 抖音建单入口策略接口：新增 app / app_h5 / wx_h5 等入口时实现此接口并注册到 DOUYIN_ENTRIES */
export interface DouyinEntryStrategy {
  readonly mode: DouyinMode;
  supports(channel: DouyinChannel | undefined): boolean;
  createOrder(ctx: DouyinEntryContext): Promise<DouyinCreateOrderResult>;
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

type JsonObj = Record<string, unknown>;

const CHANNEL_SCENE: Record<DouyinChannel, string> = {
  wx: "WX_H5",
  alipay: "ALI_H5",
  qrcode: "WX_NATIVE,PC",
};

/** 规范化抖音支付渠道；具体哪些入口支持该渠道由各入口策略的 supports() 决定 */
export function parseDouyinChannel(raw: unknown): DouyinChannel | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (["wx", "wechat", "weixin", "微信"].includes(v)) return "wx";
  if (["alipay", "ali", "支付宝"].includes(v)) return "alipay";
  if (["qrcode", "qr", "扫码"].includes(v)) return "qrcode";
  return null;
}

function makeSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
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
  for (const v of [
    d.prompts,
    d.message,
    d.status_message,
    d.status_msg,
    json?.status_message,
    json?.status_msg,
    json?.message,
  ]) {
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return fallback;
}

export function isMobileUserAgent(ua?: string | null): boolean {
  return typeof ua === "string" && /Mobile|iPhone|iPad|Android/i.test(ua);
}

function parseCookieValue(cookie: string, name: string): string {
  const target = name.toLowerCase();
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim().toLowerCase();
    if (key === target) {
      return part.slice(idx + 1).trim();
    }
  }
  return "";
}

function generateVerifyFp(): string {
  const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  const ts = Date.now().toString(36);
  const arr = new Array<string>(36).fill("");
  arr[8] = arr[13] = arr[18] = arr[23] = "_";
  arr[14] = "4";
  for (let i = 0; i < 36; i++) {
    if (!arr[i]) {
      const r = Math.floor(Math.random() * chars.length);
      arr[i] = i === 19 ? chars[(r & 3) | 8]! : chars[r]!;
    }
  }
  return `verify_${ts}_${arr.join("")}`;
}

function ensureVerifyFp(cookie: string): { cookie: string; fp: string } {
  const existing = parseCookieValue(cookie, "s_v_web_id");
  if (existing) return { cookie, fp: existing };
  const fp = generateVerifyFp();
  const trimmed = cookie.trim();
  const merged = trimmed
    ? `${trimmed.replace(/;\s*$/, "")}; s_v_web_id=${fp}`
    : `s_v_web_id=${fp}`;
  return { cookie: merged, fp };
}

function randomInt(min: number, max: number): number {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function buildSharkParams(isMobile: boolean): string {
  const screens = isMobile
    ? [
        { x: 390, y: 844 },
        { x: 414, y: 896 },
        { x: 430, y: 932 },
      ]
    : [
        { x: 1440, y: 900 },
        { x: 1920, y: 1080 },
        { x: 2560, y: 1440 },
      ];
  const screen = screens[randomInt(0, screens.length - 1)]!;
  return JSON.stringify({
    screen_size: screen,
    mouse_area: {
      x: randomInt(Math.floor(screen.x * 0.2), Math.floor(screen.x * 0.85)),
      y: randomInt(Math.floor(screen.y * 0.25), Math.floor(screen.y * 0.85)),
    },
    page_stay_time: isMobile ? randomInt(4, 18) : randomInt(5, 25),
  });
}

function resolveUa(isMobile: boolean, accountUserAgent?: string | null): string {
  if (typeof accountUserAgent === "string" && accountUserAgent.trim()) {
    const trimmed = accountUserAgent.trim();
    if (!isMobile || isMobileUserAgent(trimmed)) {
      return trimmed;
    }
  }
  return isMobile ? DEFAULT_DOUYIN_H5_UA : DEFAULT_DOUYIN_UA;
}

function douyinHeaders(
  cookie: string,
  ua: string,
  referer: string,
  extra: Record<string, string> = {},
) {
  return {
    "User-Agent": ua,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
    "Sec-Fetch-Site": "same-origin",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Dest": "empty",
    Cookie: cookie,
    Referer: referer,
    Origin: `https://${DEFAULT_DOUYIN_HOST}`,
    ...extra,
  };
}

async function douyinJson(
  method: "GET" | "POST",
  path: string,
  params: Record<string, string>,
  cookie: string,
  opts: {
    ua: string;
    referer: string;
    timeoutMs: number;
    extraHeaders?: Record<string, string>;
    signal?: AbortSignal;
    fetchImpl: FetchLike;
  },
): Promise<JsonObj | null> {
  const url = new URL(`https://${DEFAULT_DOUYIN_HOST}${path}`);
  url.search = new URLSearchParams(params).toString();
  const res = await opts.fetchImpl(url, {
    method,
    headers: douyinHeaders(cookie, opts.ua, opts.referer, opts.extraHeaders),
    redirect: "error",
    signal: makeSignal(opts.timeoutMs, opts.signal),
  });
  if (!res.ok) throw new Error(`抖音接口响应异常: HTTP ${res.status}`);
  return parseJson(await res.text());
}

async function fetchCsrfToken(
  cookie: string,
  ua: string,
  referer: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: FetchLike,
): Promise<string> {
  const res = await fetchImpl(
    `https://${DEFAULT_DOUYIN_HOST}/webcast/wallet_api/diamond_buy_external_safe`,
    {
      method: "HEAD",
      headers: douyinHeaders(cookie, ua, referer, {
        "x-secsdk-csrf-request": "1",
        "x-secsdk-csrf-version": "2.0.4",
      }),
      redirect: "error",
      signal: makeSignal(timeoutMs, signal),
    },
  );
  const rawCsrf = res.headers.get("x-ware-csrf-token") ?? "";
  const parts = rawCsrf.split(",");
  return (parts.length > 1 ? parts[1] : parts[0])?.trim() ?? "";
}

/** 调 tp-pay.snssdk.com 收银台接口（无需 Cookie） */
async function tpPost(
  path: string,
  form: Record<string, string>,
  referer: string,
  ua: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: FetchLike,
): Promise<JsonObj> {
  const res = await fetchImpl(`${TP_PAY_ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "User-Agent": ua,
      Accept: "application/json, text/plain, */*",
      "Accept-Language": "zh-CN,zh;q=0.9",
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: referer,
      Origin: TP_PAY_ORIGIN,
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      "x-tt-env": "prod",
      devinfo: JSON.stringify({ req_ip: "", ua, version: "3.1.1" }),
    },
    body: new URLSearchParams(form).toString(),
    redirect: "error",
    signal: makeSignal(timeoutMs, signal),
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
  pcUa: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: FetchLike,
) {
  const pcPapiId = (() => {
    try {
      return new URL(cashdeskUrl).searchParams.get("papi_id")?.trim() ?? "";
    } catch {
      return "";
    }
  })();
  if (!pcPapiId) throw new DouyinApiError("抖音 PC 收银台链接缺少 papi_id");

  const riskOf = (ua: string, scene: "pc" | "h5") =>
    JSON.stringify({
      os_version: scene === "h5" ? "18.5" : "10_15_7",
      version_code: "",
      did: "",
      iid: "",
      aid: "1128",
      app_name: "aweme",
      device_platform: scene === "h5" ? "iphone" : "pc",
      device_type: scene === "h5" ? "iPhone" : "Macintosh",
      user_agent: ua,
    });

  // 1. PC trade_create
  const pcCreate = await tpPost(
    "/gateway-cashier/tp.cashier.trade_create",
    {
      scene: "pc",
      risk_info: riskOf(pcUa, "pc"),
      biz_content: JSON.stringify({ params: { papi_id: pcPapiId } }),
    },
    cashdeskUrl,
    pcUa,
    timeoutMs,
    signal,
    fetchImpl,
  );

  const pcProcess = typeof pcCreate.process === "string" ? pcCreate.process : "";
  const tradeNo = String(((pcCreate.data as JsonObj)?.trade_info as JsonObj)?.trade_no ?? "").trim();
  if (!pcProcess || !tradeNo) throw new DouyinApiError("抖音 PC 收银台缺少 process 或 trade_no");

  // 2. PC trade_confirm(qrcode)
  const qrConfirm = await tpPost(
    "/gateway-cashier/tp.cashier.trade_confirm",
    {
      scene: "pc",
      risk_info: riskOf(pcUa, "pc"),
      process: pcProcess,
      channel_support_scene: CHANNEL_SCENE.qrcode,
      biz_content: JSON.stringify({
        trade_no: tradeNo,
        ptcode: "qrcode",
        ptcode_info: { return_url: DEFAULT_REDIRECT_URL },
      }),
    },
    cashdeskUrl,
    pcUa,
    timeoutMs,
    signal,
    fetchImpl,
  );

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
  const h5Create = await tpPost(
    "/gateway-cashier/tp.cashier.trade_create",
    {
      scene: "h5",
      risk_info: riskOf(DEFAULT_DOUYIN_H5_UA, "h5"),
      biz_content: JSON.stringify({ params: { papi_id: qrPapiId } }),
    },
    h5Referer,
    DEFAULT_DOUYIN_H5_UA,
    timeoutMs,
    signal,
    fetchImpl,
  );

  const h5Process = typeof h5Create.process === "string" ? h5Create.process : "";
  const h5TradeNo =
    String(((h5Create.data as JsonObj)?.trade_info as JsonObj)?.trade_no ?? "").trim() || tradeNo;
  if (!h5Process) throw new DouyinApiError("抖音收银台 H5 trade_create 缺少 process");

  const h5Confirm = await tpPost(
    "/gateway-cashier/tp.cashier.trade_confirm",
    {
      scene: "h5",
      risk_info: riskOf(DEFAULT_DOUYIN_H5_UA, "h5"),
      process: h5Process,
      channel_support_scene: CHANNEL_SCENE[channel],
      biz_content: JSON.stringify({
        trade_no: h5TradeNo,
        ptcode: channel,
        ptcode_info: { return_url: DEFAULT_REDIRECT_URL },
      }),
    },
    h5Referer,
    DEFAULT_DOUYIN_H5_UA,
    timeoutMs,
    signal,
    fetchImpl,
  );

  const payParams = ((h5Confirm.data as JsonObj)?.pay_params as JsonObj) ?? {};
  const inner = parseJson(payParams.data) ?? {};
  const payUrl = pickChannelUrl(inner, {}, channel);
  if (!payUrl) {
    throw new DouyinApiError(
      channel === "wx"
        ? "抖音 PC 收银台确认未返回有效的微信 mweb_url"
        : "抖音 PC 收银台确认未返回有效的支付宝 url",
    );
  }
  const tradeType =
    typeof payParams.trade_type === "string" && payParams.trade_type.trim()
      ? payParams.trade_type.trim()
      : undefined;
  return { payUrl, cashdeskUrl, tradeNo: h5TradeNo, ptcode: channel, tradeType };
}

/** 提交 diamond_buy_external_safe 建单并校验公共响应码与 order_id */
async function postDiamondBuy(
  query: Record<string, string>,
  cookie: string,
  ua: string,
  referer: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: FetchLike,
): Promise<{ orderId: string; payType: string; data: JsonObj }> {
  const csrfToken = await fetchCsrfToken(cookie, ua, referer, timeoutMs, signal, fetchImpl);
  const json = await douyinJson(
    "POST",
    "/webcast/wallet_api/diamond_buy_external_safe/",
    query,
    cookie,
    {
      ua,
      referer,
      timeoutMs,
      extraHeaders: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...(csrfToken ? { "x-secsdk-csrf-token": csrfToken } : {}),
      },
      signal,
      fetchImpl,
    },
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
  return { orderId, payType: String(data.pay_type ?? ""), data };
}

/** 手机 H5 建单入口（支持 wx / alipay） */
const h5Entry: DouyinEntryStrategy = {
  mode: "h5",
  supports(channel) {
    return channel === "wx" || channel === "alipay";
  },
  async createOrder(ctx) {
    const channel = ctx.channel ?? "wx";
    if (channel !== "wx" && channel !== "alipay") {
      throw new DouyinApiError(`不支持的抖音 H5 支付渠道: ${channel}（仅支持 wx / alipay）`);
    }
    const ua = resolveUa(true, ctx.userAgent);
    const referer = `https://${DEFAULT_DOUYIN_HOST}/pay`;
    const { cookie: effectiveCookie, fp } = ensureVerifyFp(ctx.cookie);
    const msToken = parseCookieValue(effectiveCookie, "msToken");
    const query: Record<string, string> = {
      diamond_id: "666666",
      source: "5",
      way: "0",
      aid: "1128",
      platform: "iphone",
      fp,
      ...(ctx.shortId ? { short_id: ctx.shortId } : {}),
      customized_price: String(ctx.amount),
      customized_diamond_count_x_10: String(ctx.amount),
      biz_extra: JSON.stringify({ is_default_package: "0" }),
      extra: JSON.stringify({
        domin_type: 1,
        sharkParams: buildSharkParams(true),
        create_pay_type: "1",
        caijing_pay_params: JSON.stringify({
          ptcode: channel,
          channel_support_scene: CHANNEL_SCENE[channel],
          risk_info: JSON.stringify({ is_sdk_standard: "1" }),
          jh_pass_through: JSON.stringify({
            jh_ext_info: null,
            prepay_continue: "1",
            vid_list: [],
          }),
          h5_build_version: "1.0.0",
          ptcode_info: JSON.stringify({ support_asset_standard: "1" }),
        }),
        is_default_package: "0",
      }),
      two_factory_auth_verify_info: "",
      recharge_channel: JSON.stringify({ l1: "web", l2: "h5", l3: "browser" }),
      redirect_url: DEFAULT_REDIRECT_URL,
      ...(msToken ? { msToken } : {}),
    };

    const { orderId, payType, data } = await postDiamondBuy(
      query,
      effectiveCookie,
      ua,
      referer,
      ctx.timeoutMs,
      ctx.signal,
      ctx.fetchImpl,
    );
    const expiresAt = new Date(Date.now() + Math.max(60, ctx.orderExpirySeconds) * 1000);

    const outer = parseJson(data.params);
    if (!outer) throw new DouyinApiError("抖音 H5 建单响应缺少渠道确认参数");
    const actualPtcode = typeof outer.ptcode === "string" ? outer.ptcode.trim().toLowerCase() : "";
    if (actualPtcode && actualPtcode !== channel) {
      throw new DouyinApiError(`抖音 H5 返回渠道不匹配: 期望 ${channel}，实际 ${actualPtcode}`);
    }
    const inner =
      parseJson(outer.data) ??
      (outer.data && typeof outer.data === "object" ? (outer.data as JsonObj) : {});
    const payUrl = pickChannelUrl(inner, outer, channel);
    if (!payUrl) {
      throw new DouyinApiError(
        channel === "wx"
          ? "抖音 H5 建单未返回有效的微信 mweb_url"
          : "抖音 H5 建单未返回有效的支付宝 url",
      );
    }
    const cashdeskUrl = httpsUrl(outer.cashdesk_url) || undefined;
    const tradeNo =
      typeof outer.trade_no === "string" && outer.trade_no.trim()
        ? outer.trade_no.trim()
        : undefined;

    return {
      orderId,
      mode: "h5",
      payUrl,
      payType,
      payChannel: channel,
      ...(cashdeskUrl ? { cashdeskUrl } : {}),
      ...(tradeNo ? { tradeNo } : {}),
      expiresAt,
      raw: {
        order_id: orderId,
        mode: "h5",
        pay_type: data.pay_type ?? null,
        pay_channel: channel,
        ptcode: actualPtcode || channel,
        trade_type: outer.trade_type ?? null,
        trade_no: tradeNo ?? null,
        cashdesk_url: cashdeskUrl ?? null,
      },
    };
  },
};

/** PC 桌面端建单入口（支持 wx / alipay / qrcode / 收银台） */
const pcEntry: DouyinEntryStrategy = {
  mode: "pc",
  supports() {
    return true;
  },
  async createOrder(ctx) {
    const ua = resolveUa(false, ctx.userAgent);
    const referer = DEFAULT_REDIRECT_URL;
    const { cookie: effectiveCookie, fp } = ensureVerifyFp(ctx.cookie);
    const msToken = parseCookieValue(effectiveCookie, "msToken");
    const query: Record<string, string> = {
      diamond_id: "888888",
      source: "8",
      way: "0",
      aid: "1128",
      platform: "unknown",
      fp,
      ...(ctx.shortId ? { short_id: ctx.shortId } : {}),
      customized_price: String(ctx.amount),
      customized_diamond_count_x_10: String(ctx.amount),
      biz_extra: JSON.stringify({}),
      extra: JSON.stringify({
        is_net_bank_pay: 1,
        ab_test_type: "1",
        sharkParams: buildSharkParams(false),
      }),
      guide_source: "pc_official_website",
      two_factory_auth_verify_info: "",
      recharge_channel: JSON.stringify({ l1: "web", l2: "pc", l3: "browser" }),
      redirect_url: DEFAULT_REDIRECT_URL,
      webcast_language: "zh",
      webcast_lang_locale: "zh-CN",
      ...(msToken ? { msToken } : {}),
    };

    const { orderId, payType, data } = await postDiamondBuy(
      query,
      effectiveCookie,
      ua,
      referer,
      ctx.timeoutMs,
      ctx.signal,
      ctx.fetchImpl,
    );
    const expiresAt = new Date(Date.now() + Math.max(60, ctx.orderExpirySeconds) * 1000);

    const rawParams = typeof data.params === "string" ? data.params.trim() : "";
    if (!rawParams) throw new DouyinApiError("抖音建单响应缺少有效支付参数", 0);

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

    if (ctx.channel) {
      const confirmed = await confirmPcCashdesk(
        payUrl,
        ctx.channel,
        ua,
        ctx.timeoutMs,
        ctx.signal,
        ctx.fetchImpl,
      );
      return {
        orderId,
        mode: "pc",
        payUrl: confirmed.payUrl,
        payType,
        payChannel: ctx.channel,
        cashdeskUrl: confirmed.cashdeskUrl,
        ...(confirmed.tradeNo ? { tradeNo: confirmed.tradeNo } : {}),
        expiresAt,
        raw: {
          order_id: orderId,
          mode: "pc",
          pay_type: data.pay_type ?? null,
          pay_channel: ctx.channel,
          ptcode: confirmed.ptcode,
          trade_type: confirmed.tradeType ?? null,
          trade_no: confirmed.tradeNo ?? null,
          cashdesk_url: confirmed.cashdeskUrl,
        },
      };
    }

    return {
      orderId,
      mode: "pc",
      payUrl,
      payType,
      expiresAt,
      raw: { order_id: orderId, mode: "pc", pay_type: data.pay_type ?? null },
    };
  },
};

/** 已注册的抖音建单入口策略列表（新增 app / app_h5 / wx_h5 等入口时在此注册） */
export const DOUYIN_ENTRIES: readonly DouyinEntryStrategy[] = [h5Entry, pcEntry];

const entryMap = new Map<string, DouyinEntryStrategy>(
  DOUYIN_ENTRIES.map((entry) => [entry.mode, entry]),
);

export function getDouyinEntry(mode: string): DouyinEntryStrategy | undefined {
  return entryMap.get(mode);
}

/** 验证抖音 Cookie 并获取用户标识、昵称与钻石余额。 */
export async function fetchDouyinUserInfo(
  cookie: string,
  config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinUserInfo | null> {
  if (!cookie.trim()) return null;

  const reqOpts = {
    ua: resolveUa(false, config.user_agent),
    referer: DEFAULT_REDIRECT_URL,
    timeoutMs: DEFAULT_TIMEOUT_MS,
    fetchImpl,
  };
  const wallet = await douyinJson("GET", "/webcast/wallet/info/", { aid: "1128" }, cookie, reqOpts);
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
      reqOpts,
    );
    const list = (profile?.data as JsonObj)?.user_info;
    const current = Array.isArray(list)
      ? list.find(
          (item): item is JsonObj =>
            Boolean(item) && typeof item === "object" && (item as JsonObj).is_current_user === true,
        )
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

/** 通过指定入口策略直接向抖音发起建单请求 */
export async function createDouyinOrder(
  input: {
    amount: number;
    cookie: string;
    shortId?: string;
    mode?: DouyinMode;
    payChannel?: string;
    userAgent?: string | null;
    orderExpirySeconds?: number;
    signal?: AbortSignal;
  },
  _config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinCreateOrderResult> {
  const mode = input.mode ?? "pc";
  const entry = getDouyinEntry(mode);
  if (!entry) {
    throw new DouyinApiError(`未知的抖音建单入口: ${mode}`);
  }

  let channel: DouyinChannel | undefined;
  if (typeof input.payChannel === "string" && input.payChannel.trim()) {
    const parsed = parseDouyinChannel(input.payChannel);
    if (!parsed || !entry.supports(parsed)) {
      throw new DouyinApiError(`入口 ${mode} 不支持的抖音支付渠道: ${input.payChannel}`);
    }
    channel = parsed;
  } else if (!entry.supports(undefined)) {
    channel = "wx";
  }

  return entry.createOrder({
    amount: input.amount,
    cookie: input.cookie,
    ...(input.shortId ? { shortId: input.shortId } : {}),
    channel,
    userAgent: input.userAgent,
    orderExpirySeconds: Number(input.orderExpirySeconds ?? 300),
    timeoutMs: DEFAULT_TIMEOUT_MS,
    signal: input.signal,
    fetchImpl,
  });
}

/** 抖音查单接口（全入口共用） */
export async function queryDouyinOrder(
  input: {
    orderId: string;
    cookie: string;
    userAgent?: string | null;
    expectedAmount?: number;
    signal?: AbortSignal;
  },
  _config: DouyinConfig = {},
  fetchImpl: FetchLike = fetch,
): Promise<DouyinQueryOrderResult> {
  const json = await douyinJson(
    "GET",
    "/webcast/wallet_api/query_order/",
    { aid: "1128", order_id: input.orderId, source: "3" },
    input.cookie,
    {
      ua: resolveUa(false, input.userAgent),
      referer: DEFAULT_REDIRECT_URL,
      timeoutMs: DEFAULT_TIMEOUT_MS,
      signal: input.signal,
      fetchImpl,
    },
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
  const amount =
    rawAmount != null && Number.isFinite(Number(rawAmount)) ? Number(rawAmount) : undefined;
  const returnedId = d.order_id != null ? String(d.order_id).trim() : null;
  const matchesOrder = returnedId === null || returnedId === input.orderId;
  const matchesAmount =
    input.expectedAmount === undefined || amount === undefined || amount === input.expectedAmount;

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
    raw: {
      status: d.status ?? null,
      money: d.money ?? d.price ?? null,
      create_time: d.create_time ?? null,
    },
  };
}
