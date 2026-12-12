import { and, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "#database";
import {
  agent_pay_codes,
  client_device_accounts,
  clients,
  orders,
} from "#database/schema";
import { verifySignature } from "#library/signature";
import { APP_TIMEZONE, formatStatDate, yesterdayStatDate } from "#library/timezone";
import { openCredential } from "../../modules/client/accounts";
import { settingsService } from "../../services/settings.service";
import {
  createDeviceFetch,
  isDeviceOnline,
} from "../../modules/client/socket";
import {
  AdapterUnsupportedError,
  CallbackVerificationError,
  GatewayRejectedError,
  type CallbackEvent,
  type GatewayAdapter,
  type GatewayCallbackStatus,
  type PayinParams,
  type PayinResult,
  type PayoutParams,
  type PayoutResult,
  type QueryResult,
  type RefundParams,
  type RefundResult,
} from "../base-adapter";
import {
  createDouyinOrder,
  DouyinApiError,
  DouyinAuthExpiredError,
  fetchDouyinUserInfo,
  parseDouyinChannel,
  queryDouyinOrder,
  type DouyinConfig,
  type DouyinMode,
} from "./client";

type MatchedAccount = {
  client_id: number;
  device_id: number;
  account_id: number;
  cookie: string;
  user_agent: string | null;
};

/**
 * 抖音钱包充值网关适配器：
 * - getUserInfo: 验证客户端提交的抖音登录 Cookie 并同步用户身份与余额
 * - createOrder / createPreorder / createPayin: 按 client 规则先匹配预订单，无预订单时匹配在线设备与账号实时建单
 * - queryResult / query: 通过下单账号 Cookie 查询抖音订单状态，首次确认支付时事务内扣减核销客户余额
 *
 * adapter_config 配置模板：
 * ```json
 * {
 *   "host": "www.douyin.com",
 *   "authorizationUrl": "https://www.douyin.com/pay",
 *   "diamond_id": 888888,
 *   "way": 0,
 *   "source": 8,
 *   "guide_source": "pc_official_website",
 *   "redirect_url": "https://www.douyin.com/pay?lang=zh-CN",
 *   "orderExpirySeconds": 300,
 *   "timeoutMs": 20000,
 *   "user_agent": "",
 *   "extra": {},
 *   "biz_extra": {},
 *   "queries": {},
 *   "callbackSecret": ""
 * }
 * ```
 */
class BaseDouyinAdapter implements GatewayAdapter {
  readonly uri: string;
  protected readonly mode: DouyinMode;
  private readonly config: DouyinConfig;

  constructor(
    config: Record<string, unknown> = {},
    options: { uri: string; mode: DouyinMode },
  ) {
    this.uri = options.uri;
    this.mode = options.mode;
    this.config = { ...(config as DouyinConfig), mode: this.mode };
  }

  private resolveOrderUserAgent(accountUserAgent?: string | null): string | undefined {
    if (typeof this.config.user_agent === "string" && this.config.user_agent.trim()) {
      return this.config.user_agent.trim();
    }
    if (typeof accountUserAgent === "string" && accountUserAgent.trim()) {
      if (this.mode === "h5" && !/Mobile|iPhone|iPad|Android/i.test(accountUserAgent)) {
        return undefined;
      }
      return accountUserAgent.trim();
    }
    return undefined;
  }

  private requireDeviceFetch(deviceId?: number) {
    if (typeof deviceId !== "number" || !isDeviceOnline(deviceId)) {
      throw new GatewayRejectedError("没有可用的在线核销设备");
    }
    return createDeviceFetch(deviceId);
  }

  /** 验证抖音 Cookie 有效性并返回用户标识、昵称与余额（必须走在线设备 WSS 代理） */
  async getUserInfo(grant: string) {
    const info = await fetchDouyinUserInfo(
      grant,
      this.config,
      this.requireDeviceFetch(this.config.deviceId),
    );
    if (!info) return null;
    return {
      externalId: info.externalId,
      nickname: info.nickname,
      balance: info.balance,
    };
  }

  /** 直接向抖音发起建单请求（必须通过在线设备 WSS 代理发出） */
  async createOrder(input: {
    amount: number;
    cookie: string;
    deviceId?: number;
    userAgent?: string | null;
    payChannel?: string;
    signal?: AbortSignal;
  }) {
    const orderExpirySeconds =
      this.config.orderExpirySeconds ??
      Math.max(1, await settingsService.getNumber("pool_code_expiry_minutes", 5)) *
        60;
    const resolvedUa = this.resolveOrderUserAgent(input.userAgent);
    return createDouyinOrder(
      input,
      {
        ...this.config,
        mode: this.mode,
        orderExpirySeconds,
        ...(resolvedUa ? { user_agent: resolvedUa } : {}),
      },
      this.requireDeviceFetch(input.deviceId),
    );
  }

  /** 直接向抖音发起查单请求（必须通过在线设备 WSS 代理发出） */
  async queryResult(input: {
    orderId: string;
    cookie: string;
    deviceId?: number;
    userAgent?: string | null;
    expectedAmount?: number;
    signal?: AbortSignal;
  }) {
    const resolvedUa = this.resolveOrderUserAgent(input.userAgent);
    return queryDouyinOrder(
      input,
      {
        ...this.config,
        mode: this.mode,
        ...(resolvedUa ? { user_agent: resolvedUa } : {}),
      },
      this.requireDeviceFetch(input.deviceId),
    );
  }

  /** 批量预建单（由 upstream-batch.service 调用） */
  async createPreorder(input: {
    signal: AbortSignal;
    requestId: string;
    deviceId: number;
    accountId: number;
    amount: number;
    currency: string;
  }) {
    const [account] = await db
      .select({
        id: client_device_accounts.id,
        cookie: client_device_accounts.cookie,
        userAgent: client_device_accounts.user_agent,
      })
      .from(client_device_accounts)
      .where(
        and(
          eq(client_device_accounts.id, input.accountId),
          eq(client_device_accounts.device_id, input.deviceId),
          eq(client_device_accounts.enabled, true),
          eq(client_device_accounts.login_status, true),
          isNull(client_device_accounts.deleted_at),
        ),
      )
      .limit(1);

    if (!account?.cookie) {
      throw new GatewayRejectedError("核销账号缺少有效登录凭证");
    }

    const cookie = openCredential(account.cookie);
    try {
      const created = await this.createOrder({
        amount: input.amount,
        cookie,
        deviceId: input.deviceId,
        userAgent: account.userAgent,
        signal: input.signal,
      });
      return {
        payUrl: created.payUrl,
        expiresAt: created.expiresAt,
        payParams: {
          douyin_order_id: created.orderId,
          pay_type: created.payType,
          ...(created.payChannel ? { pay_channel: created.payChannel } : {}),
          ...(created.cashdeskUrl ? { cashdesk_url: created.cashdeskUrl } : {}),
          ...(created.tradeNo ? { trade_no: created.tradeNo } : {}),
        },
      };
    } catch (err) {
      if (err instanceof DouyinAuthExpiredError) {
        await invalidateAccount(account.id, account.cookie);
        throw new GatewayRejectedError(err.message);
      }
      if (err instanceof DouyinApiError) {
        throw new GatewayRejectedError(err.message);
      }
      throw err;
    }
  }

  /**
   * 正式代收建单：
   * 1. 先按 client 规则查未绑定且未过期的同金额预订单（临近过期优先），命中则直接原子绑定
   * 2. 无可用预订单时，按设备优先级 → 账号优先级 → 同级随机匹配在线且额度充足的核销账号，调用抖音建单并写入码池
   */
  async createPayin(params: PayinParams): Promise<PayinResult> {
    const gatewayId = params.gatewayId ?? this.config.gatewayId;
    if (!gatewayId) {
      throw new GatewayRejectedError("抖音网关缺少 gatewayId 上下文");
    }

    const rawChannel =
      params.payload?.pay_channel ??
      params.payload?.pay_type ??
      params.payload?.channel ??
      this.config.pay_channel ??
      (this.mode === "h5" ? "wx" : undefined);
    const channelText =
      typeof rawChannel === "string" && rawChannel.trim() ? rawChannel.trim() : undefined;
    const payChannel = channelText ? parseDouyinChannel(channelText, this.mode) : undefined;
    if (channelText && !payChannel) {
      throw new GatewayRejectedError(`不支持的抖音支付渠道: ${channelText}`);
    }

    // 1. 优先匹配固定金额预订单（临近过期优先）
    if (params.orderId) {
      const claimed = await claimPreorder(
        gatewayId,
        params.orderId,
        params.amount,
        payChannel ?? undefined,
      );
      if (claimed) {
        const douyinOrderId = readDouyinOrderId(claimed.pay_params) ?? String(claimed.id);
        return {
          gatewayNo: douyinOrderId,
          payUrl: claimed.pay_url,
          raw: { source: "preorder", codeId: claimed.id, douyinOrderId },
        };
      }
    }

    // 2. 按 client 规则匹配在线就绪且额度充足的设备和账号
    const candidate = await pickCandidateAccount(gatewayId, params.amount);
    if (!candidate) {
      throw new GatewayRejectedError("没有满足条件的在线核销设备或账号");
    }

    const cookie = openCredential(candidate.cookie);
    let created;
    try {
      created = await this.createOrder({
        amount: params.amount,
        cookie,
        deviceId: candidate.device_id,
        userAgent: candidate.user_agent,
        ...(payChannel ? { payChannel } : {}),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      if (err instanceof DouyinAuthExpiredError) {
        await invalidateAccount(candidate.account_id, candidate.cookie);
        throw new GatewayRejectedError(err.message);
      }
      if (err instanceof DouyinApiError) {
        throw new GatewayRejectedError(err.message);
      }
      throw err;
    }

    // 3. 记录实时建单到 agent_pay_codes
    await db.insert(agent_pay_codes).values({
      gateway_id: gatewayId,
      client_id: candidate.client_id,
      device_id: candidate.device_id,
      account_id: candidate.account_id,
      order_id: params.orderId ?? null,
      pay_url: created.payUrl,
      pay_params: {
        douyin_order_id: created.orderId,
        pay_type: created.payType,
        ...(created.payChannel ? { pay_channel: created.payChannel } : {}),
        ...(created.cashdeskUrl ? { cashdesk_url: created.cashdeskUrl } : {}),
        ...(created.tradeNo ? { trade_no: created.tradeNo } : {}),
      },
      pay_amount: params.amount,
      pay_expires: created.expiresAt,
      pay_status: 0,
      enabled: true,
    });

    return {
      gatewayNo: created.orderId,
      payUrl: created.payUrl,
      raw: created.raw,
    };
  }

  /**
   * 查单：
   * 定位订单对应的码池记录与核销账号凭证，调用抖音查单接口；
   * 首次确认支付成功时在同一事务中更新码池状态并扣减核销客户余额。
   */
  async query(orderNo: string): Promise<QueryResult> {
    const [record] = await db
      .select({
        codeId: agent_pay_codes.id,
        clientId: agent_pay_codes.client_id,
        deviceId: agent_pay_codes.device_id,
        accountId: agent_pay_codes.account_id,
        payAmount: agent_pay_codes.pay_amount,
        payStatus: agent_pay_codes.pay_status,
        payParams: agent_pay_codes.pay_params,
        paidAt: agent_pay_codes.paid_at,
        gatewayNo: orders.gateway_no,
        cookie: client_device_accounts.cookie,
        userAgent: client_device_accounts.user_agent,
      })
      .from(orders)
      .innerJoin(agent_pay_codes, eq(agent_pay_codes.order_id, orders.id))
      .innerJoin(
        client_device_accounts,
        eq(client_device_accounts.id, agent_pay_codes.account_id),
      )
      .where(
        and(
          isNull(orders.deleted_at),
          or(
            eq(orders.gateway_request_no, orderNo),
            eq(orders.order_no, orderNo),
            eq(orders.gateway_no, orderNo),
          ),
        ),
      )
      .limit(1);

    if (!record) {
      return { status: "unknown" };
    }

    const douyinOrderId =
      readDouyinOrderId(record.payParams) ?? record.gatewayNo ?? "";
    if (record.payStatus === 1) {
      return {
        status: "paid",
        gatewayNo: douyinOrderId || undefined,
        paidAt: record.paidAt ?? undefined,
      };
    }
    if (record.payStatus === 2) {
      return {
        status: "failed",
        gatewayNo: douyinOrderId || undefined,
      };
    }
    if (!douyinOrderId || !record.cookie) {
      return { status: "unknown", gatewayNo: douyinOrderId || undefined };
    }

    const cookie = openCredential(record.cookie);
    const result = await this.queryResult({
      orderId: douyinOrderId,
      cookie,
      deviceId: record.deviceId,
      userAgent: record.userAgent,
      expectedAmount: record.payAmount,
    });

    if (result.status === "paid") {
      const paidAt = result.paidAt ?? new Date();
      await db.transaction(async (tx) => {
        const [confirmed] = await tx
          .update(agent_pay_codes)
          .set({
            pay_status: 1,
            enabled: false,
            paid_at: paidAt,
            pay_query: result.raw,
            updated_at: new Date(),
          })
          .where(
            and(
              eq(agent_pay_codes.id, record.codeId),
              or(eq(agent_pay_codes.pay_status, 0), eq(agent_pay_codes.pay_status, 3)),
            ),
          )
          .returning({ id: agent_pay_codes.id, payAmount: agent_pay_codes.pay_amount });

        if (confirmed) {
          const today = formatStatDate(new Date());
          const yesterday = yesterdayStatDate();
          await tx
            .update(clients)
            .set({
              balance: sql`${clients.balance} - ${confirmed.payAmount}`,
              yesterday_amount: sql`case when ${clients.stat_date} = ${today} then ${clients.yesterday_amount} when ${clients.stat_date} = ${yesterday} then ${clients.today_amount} else 0 end`,
              today_amount: sql`case when ${clients.stat_date} = ${today} then ${clients.today_amount} + ${confirmed.payAmount} else ${confirmed.payAmount} end`,
              stat_date: today,
              updated_at: new Date(),
            })
            .where(eq(clients.id, record.clientId));
          await tx
            .update(client_device_accounts)
            .set({
              today_amount: sql`case when ${client_device_accounts.today_date} = ${today} then ${client_device_accounts.today_amount} + ${confirmed.payAmount} else ${confirmed.payAmount} end`,
              today_date: today,
              updated_at: new Date(),
            })
            .where(eq(client_device_accounts.id, record.accountId));
        }
      });
    } else {
      await db
        .update(agent_pay_codes)
        .set({
          pay_query: result.raw,
          ...(result.status === "failed" ? { pay_status: 2, enabled: false } : {}),
          updated_at: new Date(),
        })
        .where(
          and(
            eq(agent_pay_codes.id, record.codeId),
            or(eq(agent_pay_codes.pay_status, 0), eq(agent_pay_codes.pay_status, 3)),
          ),
        );
    }

    return {
      status: result.status,
      gatewayNo: result.gatewayNo,
      paidAt: result.paidAt,
      raw: result.raw,
    };
  }

  async createPayout(_params: PayoutParams): Promise<PayoutResult> {
    throw new AdapterUnsupportedError("douyin createPayout");
  }

  async refund(_params: RefundParams): Promise<RefundResult> {
    throw new AdapterUnsupportedError("douyin refund");
  }

  async parseCallback(
    raw: string,
    headers: Record<string, string>,
  ): Promise<CallbackEvent> {
    const secret = this.config.callbackSecret;
    const signature = headers["x-gateway-signature"];
    if (!secret || !signature || !verifySignature(secret, raw, signature)) {
      throw new CallbackVerificationError("douyin: invalid callback signature");
    }
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") throw new Error();
      body = parsed as Record<string, unknown>;
    } catch {
      throw new CallbackVerificationError("douyin: invalid JSON body");
    }
    if (typeof body.order_no !== "string" || !body.order_no) {
      throw new CallbackVerificationError("douyin: missing order_no");
    }
    const status = mapCallbackStatus(body.status);
    if (status === "unknown") {
      throw new CallbackVerificationError("douyin: unknown status");
    }
    return {
      orderNo: body.order_no,
      gatewayNo: typeof body.gateway_no === "string" ? body.gateway_no : undefined,
      status,
      amount: typeof body.amount === "number" ? body.amount : undefined,
      paidAt: typeof body.paid_at === "string" ? new Date(body.paid_at) : undefined,
      raw: body,
    };
  }
}

/** 抖音 PC 桌面端充值网关适配器（adapter_uri = "douyin_pc"） */
export class DouyinPcAdapter extends BaseDouyinAdapter {
  constructor(config: Record<string, unknown> = {}) {
    super(config, { uri: "douyin_pc", mode: "pc" });
  }
}

/**
 * 抖音手机 H5 充值网关适配器（adapter_uri = "douyin_h5"）：
 * 建单时携带 caijing_pay_params 确认支付渠道，直接提取微信 mweb_url 或支付宝 url。
 *
 * adapter_config 配置模板：
 * ```json
 * {
 *   "host": "www.douyin.com",
 *   "authorizationUrl": "https://www.douyin.com/pay",
 *   "pay_channel": "wx",
 *   "diamond_id": 666666,
 *   "way": 0,
 *   "source": 5,
 *   "platform": "iphone",
 *   "redirect_url": "https://www.douyin.com/pay?lang=zh-CN",
 *   "orderExpirySeconds": 300,
 *   "timeoutMs": 20000,
 *   "user_agent": "",
 *   "caijing_pay_params": {},
 *   "extra": {},
 *   "biz_extra": {},
 *   "queries": {},
 *   "callbackSecret": ""
 * }
 * ```
 */
export class DouyinH5Adapter extends BaseDouyinAdapter {
  constructor(config: Record<string, unknown> = {}) {
    super(config, { uri: "douyin_h5", mode: "h5" });
  }
}

function mapCallbackStatus(value: unknown): GatewayCallbackStatus {
  switch (value) {
    case "paid":
    case "failed":
    case "expired":
    case "processing":
      return value;
    default:
      return "unknown";
  }
}

function readDouyinOrderId(payParams: unknown): string | null {
  if (!payParams || typeof payParams !== "object") return null;
  const val = (payParams as Record<string, unknown>).douyin_order_id;
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

async function claimPreorder(
  gatewayId: number,
  orderId: number,
  amount: number,
  payChannel?: string,
): Promise<{ id: number; pay_url: string; pay_params: unknown } | null> {
  return db.transaction(async (tx) => {
    const channelFilter = payChannel
      ? sql`and p.pay_params->>'pay_channel' = ${payChannel}`
      : sql``;
    const rows = await tx.execute<{
      id: number;
      pay_url: string;
      pay_params: unknown;
    }>(sql`
      select p.id, p.pay_url, p.pay_params
      from agent_pay_codes p
      join clients c on c.id = p.client_id
      join client_devices d on d.id = p.device_id
      join client_device_accounts a on a.id = p.account_id
      where p.gateway_id = ${gatewayId}
        and p.order_id is null
        and p.pay_status = 0
        and p.pay_amount = ${amount}
        and p.pay_expires > now()
        and p.pay_url is not null
        and p.enabled
        and p.deleted_at is null
        and c.enabled and c.deleted_at is null
        and d.enabled and d.deleted_at is null
        and a.enabled and a.deleted_at is null
        ${channelFilter}
      order by p.pay_expires asc, p.id asc
      limit 1
      for update of p skip locked
    `);

    const match = rows[0];
    if (!match) return null;

    await tx
      .update(agent_pay_codes)
      .set({ order_id: orderId, updated_at: new Date() })
      .where(eq(agent_pay_codes.id, match.id));

    return match;
  });
}

async function pickCandidateAccount(
  gatewayId: number,
  amount: number,
): Promise<MatchedAccount | null> {
  const rows = await db.execute<MatchedAccount>(sql`
    select c.id as client_id, d.id as device_id, a.id as account_id, a.cookie, a.user_agent
    from clients c
    join client_devices d on d.client_id = c.id
    join client_device_accounts a on a.device_id = d.id
    where d.gateway_id = ${gatewayId}
      and c.enabled and c.deleted_at is null
      and d.enabled and d.online_status and d.ready_status and d.deleted_at is null
      and a.enabled and a.ready_status and a.login_status and a.cookie is not null and a.deleted_at is null
      and c.balance >= ${amount}
      and c.min_amount <= ${amount}
      and (c.max_amount = 0 or c.max_amount >= ${amount})
      and (c.daily_limit = 0 or c.daily_limit >= ${amount} + (
        select coalesce(sum(p.pay_amount), 0)
        from agent_pay_codes p
        where p.client_id = c.id
          and p.pay_status = 1
          and p.paid_at >= (date_trunc('day', now() at time zone ${APP_TIMEZONE}) at time zone ${APP_TIMEZONE})
      ))
    order by d.priority desc, a.priority desc, random()
    limit 1
  `);
  return rows[0] ?? null;
}

async function invalidateAccount(accountId: number, currentCookie: string) {
  await db
    .update(client_device_accounts)
    .set({
      login_status: false,
      cookie: null,
      last_check_at: new Date(),
      updated_at: new Date(),
    })
    .where(
      and(
        eq(client_device_accounts.id, accountId),
        eq(client_device_accounts.cookie, currentCookie),
        isNull(client_device_accounts.deleted_at),
      ),
    );
}
