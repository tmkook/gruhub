import { expect, test } from "bun:test";
import { adapterDefinition, getAdapter } from "../registry";
import { CallbackVerificationError, GatewayRejectedError } from "../types";
import { signPgpay } from "./index";

test("pgpay 官方签名向量，忽略空值和旧签名", () => {
  expect(signPgpay({
    Timestamp: 1655997727, Payer: "特朗普", PayChannelId: "wxys", Sign: "old",
    OrderNo: "39a49dfd9aad48d8b24637b072400e38", GoodsName: "", Ext: "ext", Comment: null,
    CallbackUrl: "https://webhook.site/9084d2b8-9602-473f-925c-1f78b7319ff7",
    Amount: "100", AccessKey: "BlVnlKWzllSGLm47BkWahzRq",
  }, "0r3W6Br2y8HK9VGzm5J9HXDwopY0J7SqeN6yzYqM")).toBe("5b2955c438e997ee3c2e1dbd92689f47");
});

test("pgpay 下单、余额、查单、验签与不确定响应", async () => {
  const credentials = { key: "test-merchant", secret: "test-secret" };
  const adapter = getAdapter("pgpay", "cashier", credentials);
  expect(() => getAdapter("pgpay", "cashier", { channel: "8008" })).toThrow();
  const def = adapterDefinition("pgpay")!;
  expect(adapter.config).toEqual({ ...credentials, channel: "8008" });
  expect(() => getAdapter("pgpay", "cashier", { SecretKey: "no" })).toThrow();
  expect(def.supports({ direction: "payout", currency: "CNY", pay_type: "cashier" })).toBeFalse();
  const originalFetch = fetch;
  let code = 0;
  let status = "4";
  globalThis.fetch = Object.assign(async (url: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body));
    expect(body.AccessKey).toBe(credentials.key);
    expect(body.Sign).toBe(signPgpay(body, "test-secret"));
    expect(body.SecretKey).toBeUndefined();
    expect(init?.redirect).toBe("error");
    if (String(url).endsWith("/querybalance")) return Response.json({ Code: 0, Data: { Balance: "9711.36" } });
    expect(body.OrderNo).toBe("ORDER_1");
    if (String(url).endsWith("/queryorder")) return Response.json({ Code: 0, Data: { Status: status, Amount: "10.01" } });
    expect(body.Amount).toBe("10.01");
    expect(body.PayChannelId).toBe("8008");
    expect(new URL(body.CallbackUrl).pathname).toBe("/api/callback/pgpay");
    return Response.json({ Code: code, Data: {
      OrderNo: "UP", MerchantOrderNo: body.OrderNo, PayeeInfo: { Type: "DirectUrl", CashUrl: "https://example.test/pay" },
    } });
  }, { preconnect: fetch.preconnect });
  try {
    const create = () => adapter.createPayin({ orderNo: "ORDER_1", amount: 1001, currency: "CNY" });
    expect(await create()).toEqual({ gatewayNo: "UP", payUrl: "https://example.test/pay" });
    expect(await def.balance!(credentials)).toBe(971136);
    for (const [key, value] of Object.entries({ 1: "pending", 2: "pending", 4: "paid", 8: "failed", 16: "reversed" } as const)) {
      status = key;
      expect(await adapter.query("ORDER_1")).toEqual({ status: value, amount: 1001 });
    }
    code = -6;
    await expect(create()).rejects.toBeInstanceOf(GatewayRejectedError);
    code = -2;
    await expect(create()).rejects.toThrow("返回 -2");
    await expect(create()).rejects.not.toBeInstanceOf(GatewayRejectedError);
    const data = { Timestamp: 1655997847, AccessKey: "test-merchant", OrderNo: "ORDER_1", Amount: "10.00", Status: 4, Extra: "含空格 a" };
    const raw = JSON.stringify({ ...data, Sign: signPgpay(data, "test-secret") }).replace('"10.00"', "10.00");
    expect(await adapter.parseCallback(raw, {})).toEqual({ amount: 1000, status: "paid", orderNo: "ORDER_1" });
    const other = getAdapter("pgpay", "cashier", { ...credentials, secret: "other-secret" });
    await expect(other.parseCallback(raw, {})).rejects.toBeInstanceOf(CallbackVerificationError);
    await expect(adapter.parseCallback(raw.replace("10.00", "10.01"), {})).rejects.toBeInstanceOf(CallbackVerificationError);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
