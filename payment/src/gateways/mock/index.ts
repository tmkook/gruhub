import { createHash } from "node:crypto";
import type {
  CallbackEvent,
  GatewayAdapter,
  GatewayCallbackStatus,
  PayinParams,
  PayinResult,
  PayoutParams,
  PayoutResult,
  QueryResult,
  RefundParams,
  RefundResult,
} from "../base-adapter";
import { CallbackVerificationError, GatewayRejectedError } from "../base-adapter";
import { verifySignature } from "#library/signature";
import { zonedWallTimeToDate } from "#library/timezone";

interface MockConfig {
  simulateOutcomes?: boolean;
  demoAuthorization?: string;
  demoExternalId?: string;
  /** 模拟下单失败 */
  fail?: boolean;
  /** 模拟响应延迟（毫秒） */
  latencyMs?: number;
  queryStatus?: QueryResult["status"];
  payUrlBase?: string;
  /** 回调验签密钥，默认 "mock-callback-secret" */
  callbackSecret?: string;
}

/** 回调默认密钥：本地联调可直接用它计算 HMAC-SHA256(rawBody) */
const DEFAULT_CALLBACK_SECRET = "mock-callback-secret";

/**
 * 模拟网关：不调用任何上游，用于本地联调与自动化测试。
 *
 * adapter_config 配置模板：
 * ```json
 * {
 *   "fail": false,
 *   "latencyMs": 30,
 *   "payUrlBase": "https://mock.pay.local/pay",
 *   "callbackSecret": "mock-callback-secret",
 *   "queryStatus": "pending",
 *   "simulateOutcomes": false,
 *   "simulatePool": false,
 *   "authorizationUrl": "https://example.com/auth",
 *   "demoAuthorization": "demo-grant",
 *   "demoExternalId": "demo-user-1"
 * }
 * ```
 */
export class MockAdapter implements GatewayAdapter {
  readonly uri = "mock";
  private readonly config: MockConfig;

  constructor(config: Record<string, unknown> = {}) {
    this.config = config as MockConfig;
  }

  async getUserInfo(grant: string) {
    const { demoAuthorization, demoExternalId } = this.config;
    if (!demoAuthorization || !demoExternalId || grant !== demoAuthorization) return null;
    return { externalId: demoExternalId, nickname: demoExternalId, balance: 0 };
  }

  async createPreorder(input: { requestId: string; amount: number; currency: string }) {
    const ref = `PRE-${input.requestId}`;
    const result = await this.createPayin({ orderNo: ref, merchantNo: ref, amount: input.amount, currency: input.currency });
    return { payUrl: result.payUrl, expiresAt: new Date(Date.now() + 15 * 60_000) };
  }

  async createPayin(params: PayinParams): Promise<PayinResult> {
    await sleep(this.config.latencyMs ?? 30);
    if (this.config.fail) {
      throw new GatewayRejectedError("mock gateway rejected the order");
    }
    const gatewayNo = `MOCK-${params.orderNo}`;
    const base = this.config.payUrlBase ?? "https://mock.pay.local/pay";
    return {
      gatewayNo,
      payUrl: `${base}/${params.orderNo}`,
      raw: { mock: true, amount: params.amount, currency: params.currency },
    };
  }

  /** 模拟银行转账代付：校验收款要素后返回上游单号，不产生真实转账 */
  async createPayout(params: PayoutParams): Promise<PayoutResult> {
    await sleep(this.config.latencyMs ?? 30);
    if (this.config.fail) {
      throw new GatewayRejectedError("mock gateway rejected the payout");
    }

    const bank = params.payload ?? {};
    const bank_code = bank.bank_code;
    const bank_account = bank.bank_account;
    const account_name = bank.account_name;
    if (!bank_code || !bank_account || !account_name) {
      throw new GatewayRejectedError("mock gateway: incomplete bank account info");
    }

    return {
      gatewayNo: `MOCKPO-${params.orderNo}`,
      raw: {
        mock: true,
        channel: "bank_transfer",
        amount: params.amount,
        currency: params.currency,
        bank_code,
        bank_account,
        account_name,
      },
    };
  }

  async query(orderNo: string): Promise<QueryResult> {
    await sleep(this.config.latencyMs ?? 30);
    return { status: this.config.queryStatus ?? (this.config.simulateOutcomes ? queryMockOutcome(orderNo) : "pending"), raw: { mock: true, orderNo } };
  }

  async refund(params: RefundParams): Promise<RefundResult> {
    await sleep(this.config.latencyMs ?? 30);
    if (this.config.fail) {
      throw new Error("mock gateway rejected the refund");
    }
    return {
      refundNo: `MOCKRF-${params.orderNo}`,
      raw: {
        mock: true,
        amount: params.amount,
        currency: params.currency,
        gateway_no: params.gatewayNo,
      },
    };
  }

  /**
   * 模拟上游回调：X-Gateway-Signature = HMAC-SHA256(rawBody, callbackSecret)
   * Body 示例：{ "order_no": "ORD...", "status": "paid", "gateway_no": "MOCK-ORD..." }
   */
  async parseCallback(
    raw: string,
    headers: Record<string, string>,
  ): Promise<CallbackEvent> {
    const secret = this.config.callbackSecret ?? DEFAULT_CALLBACK_SECRET;
    const signature = headers["x-gateway-signature"];
    if (!signature || !verifySignature(secret, raw, signature)) {
      throw new CallbackVerificationError("mock gateway: invalid signature");
    }

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") throw new Error();
      body = parsed as Record<string, unknown>;
    } catch {
      throw new CallbackVerificationError("mock gateway: invalid JSON body");
    }

    if (typeof body.order_no !== "string" || body.order_no === "") {
      throw new CallbackVerificationError("mock gateway: missing order_no");
    }

    const status = mapCallbackStatus(body.status);
    if (status === "unknown") {
      throw new CallbackVerificationError("mock gateway: unknown status");
    }

    return {
      orderNo: body.order_no,
      gatewayNo: typeof body.gateway_no === "string" ? body.gateway_no : undefined,
      status,
      amount: typeof body.amount === "number" ? body.amount : undefined,
      paidAt:
        typeof body.paid_at === "string" ? new Date(body.paid_at) : undefined,
      raw: body,
    };
  }
}

function mapCallbackStatus(value: unknown): GatewayCallbackStatus {
  switch (value) {
    case "paid":
    case "failed":
    case "returned":
    case "expired":
    case "processing":
      return value;
    default:
      return "unknown";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


// A random request number produces an independent, repeatable outcome.
export function mockOutcome(requestNo: string): "paid" | "failed" {
  return createHash("sha256").update(requestNo).digest()[0]! < 184 ? "paid" : "failed";
}

function queryMockOutcome(requestNo: string): QueryResult["status"] {
  const parts = /^ORD(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})[0-9A-F]{8}$/.exec(requestNo);
  if (!parts) return "pending";
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number) as [number, number, number, number, number, number];
  return Date.now() - zonedWallTimeToDate(year, month, day, hour, minute, second).getTime() >= 8000 ? mockOutcome(requestNo) : "pending";
}
