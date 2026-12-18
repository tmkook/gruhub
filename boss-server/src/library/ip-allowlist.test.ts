import { expect, test } from "bun:test";
import { callbackIp, isIpAllowed } from "./ip-allowlist";

test("回调来源只采用直连地址或已指定代理覆盖的单一来源地址", () => {
  const headers = new Headers({ "x-real-ip": "192.0.2.5", "x-forwarded-for": "192.0.2.6" });
  expect(callbackIp("::ffff:127.0.0.1", headers)).toBe("127.0.0.1");
  expect(callbackIp("203.0.113.9", headers, "127.0.0.1")).toBe("203.0.113.9");
  expect(callbackIp("127.0.0.1", headers, "127.0.0.1")).toBe("192.0.2.5");
  expect(callbackIp(undefined, headers)).toBe("");
  headers.set("x-real-ip", "192.0.2.5, 192.0.2.6");
  expect(callbackIp("127.0.0.1", headers, "127.0.0.1")).toBe("");
  headers.delete("x-real-ip");
  expect(callbackIp("127.0.0.1", headers, "127.0.0.1")).toBe("");
});

test("网关白名单支持 IPv4、IPv6、单地址与网段，留空不限制", () => {
  const rules = ["192.0.2.5/32", "203.0.113.0/24", "2001:db8::/32", "::1"];
  for (const ip of ["192.0.2.5", "203.0.113.54", "2001:db8::2", "::1"]) {
    expect(isIpAllowed(ip, rules)).toBeTrue();
  }
  for (const ip of ["192.0.2.4", "203.0.112.255", "2001:db9::1", ""]) {
    expect(isIpAllowed(ip, rules)).toBeFalse();
  }
  expect(isIpAllowed("", [])).toBeTrue();
});
