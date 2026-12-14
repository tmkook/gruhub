import { expect, test } from "bun:test";
import { getAdapter } from "../registry";
import { AdapterUnsupportedError, GatewayRejectedError } from "../types";
import { segment } from "../../clients/client-server";
import { buildSignString } from "#library/signature";
import schedules from "../../../schedules.json";

test("网关协议、币种和动作在调用前校验", async () => {
  const adapter = getAdapter("client-server", { product_name: "douyin", gatewayPayType: "wechat" });
  expect(() =>
    getAdapter("client-server", { product_name: "douyin", gatewayPayType: "unknown" }),
  ).toThrow();
  for (const gatewayPayType of ["wx", "qrcode"]) {
    expect(() => getAdapter("client-server", { product_name: "douyin", gatewayPayType })).toThrow();
  }
  expect(() => getAdapter("unknown")).toThrow();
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
