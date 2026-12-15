import { expect, test } from "bun:test";
import { gatewayAdapterSchema, gatewayCreateSchema } from "../../routes/admin/schema";
import { adapterConfig } from "./config";
import { getAdapter } from "../registry";
import { AdapterUnsupportedError, GatewayRejectedError, gatewayPayTypes, payTypeLabel } from "../types";
import { segment } from "../../clients/client-server";
import { buildSignString } from "#library/signature";
import schedules from "../../../schedules.json";

test("网关协议、币种和动作在调用前校验", async () => {
  const adapter = getAdapter("client-server", "wechat");
  for (const channel of ["unknown", "wx", "qrcode"]) {
    expect(() => getAdapter("client-server", channel)).toThrow();
  }
  expect(() => getAdapter("unknown", "wechat")).toThrow();
  await expect(
    adapter.createPayin({ orderNo: "T", amount: 100, currency: "USD" }),
  ).rejects.toBeInstanceOf(GatewayRejectedError);
  await expect(
    adapter.createPayout({ orderNo: "T", merchantNo: "M", amount: 100, currency: "CNY" }),
  ).rejects.toBeInstanceOf(AdapterUnsupportedError);
});
test("资源标识与签名编码", () => {
  expect(() => segment("..")).toThrow();
  expect(segment("a/b")).toBe("a%2Fb");
  expect(buildSignString("post", "/api/payin", { b: 0, a: "a b", c: "" })).toBe(
    "POST\n/api/payin\na=a%20b&b=0",
  );
});
test("所有计划任务都有有效周期和独立入口", async () => {
  for (const [name, period] of Object.entries(schedules)) {
    expect(Bun.cron.parse(period)).toBeInstanceOf(Date);
    expect(
      await Bun.file(new URL("../../commands/" + name + ".ts", import.meta.url)).exists(),
    ).toBeTrue();
  }
});

test("手填适配器与 JSON 对象，拒绝旧键、错误类型及非法超时", () => {
  const parse = (text: string) => gatewayAdapterSchema.parse({
    adapter_uri: " client-server ", adapter_config: text,
  });
  expect(gatewayAdapterSchema.safeParse({ adapter_uri: " " }).success).toBeFalse();
  expect(parse(" ")).toEqual({ adapter_uri: "client-server", adapter_config: {} });
  for (const text of ["{", "[]", "null", "false", '"douyin"']) expect(() => parse(text)).toThrow();
  const raw = parse('{"product":"douyin","scheme":true,"timeout":1500}').adapter_config;
  expect(getAdapter("client-server", "wechat", raw).config).toEqual({ scheme: true, timeout: 1500 });
  expect(getAdapter("client-server", "cashier", raw).config).toEqual({ timeout: 1500 });
  expect(adapterConfig.parse({})).toEqual({ product: "douyin", scheme: false, timeout: 25000 });
  for (const key of ["product_name", "timeout_ms", "extract_schema", "gatewayPayType", "ptcode"]) {
    expect(() => getAdapter("client-server", "wechat", { [key]: "invalid" })).toThrow();
  }
  for (const timeout of [999, 60001, 1500.5, "25000"]) {
    expect(() => getAdapter("client-server", "wechat", { timeout })).toThrow();
  }
});

test("网关支持十一种支付方式并按中文名称长度排序，核销适配器仅接受已实现的渠道", () => {
  const form = { name: "local", currency: "CNY", direction: "payin", fee_rate: "0", fee_fixed: "0",
    adapter_uri: "client-server", adapter_config: "{}" };
  expect(gatewayPayTypes).toHaveLength(11);
  const lengths = gatewayPayTypes.map((type) => payTypeLabel(type).length);
  expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
  for (const pay_type of gatewayPayTypes) {
    expect(gatewayCreateSchema.safeParse({ ...form, pay_type }).success).toBeTrue();
  }
  expect(gatewayCreateSchema.safeParse({ ...form, pay_type: "wx" }).success).toBeFalse();
  for (const type of ["bank", "card", "unionpay", "transfer", "crypto", "other", "wallet", "ecny"]) {
    expect(() => getAdapter("client-server", type)).toThrow(`不支持 ${type}`);
  }
  for (const icon_url of ["javascript:alert(1)", "//example.com/icon"]) {
    expect(gatewayCreateSchema.safeParse({ ...form, pay_type: "wechat", icon_url }).success).toBeFalse();
  }
});
