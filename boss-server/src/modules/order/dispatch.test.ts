import { expect, test } from "bun:test";
import { GatewayRejectedError } from "../../adapters/types";
import { formatGatewayError, formatRouteFailures } from "./dispatch";

test("formatGatewayError 提取网关拒绝与嵌套 cause 错误信息", () => {
  expect(formatGatewayError(new GatewayRejectedError("暂无可用核销设备"))).toBe("暂无可用核销设备");
  expect(
    formatGatewayError(
      new Error("建单超时，结果待确认", {
        cause: new Error("The operation timed out."),
      }),
    ),
  ).toBe("建单超时，结果待确认: The operation timed out.");
  expect(formatGatewayError(new Error("  第一行\n  第二行  "))).toBe("第一行 第二行");
  expect(formatGatewayError(new Error(""))).toBe("网关调用失败");
});

test("formatGatewayError 与 formatRouteFailures 处理超长截断和多路由失败", () => {
  const longMessage = "a".repeat(600);
  const formatted = formatGatewayError(new Error(longMessage), 50);
  expect(formatted).toHaveLength(50);
  expect(formatted.endsWith("…")).toBeTrue();

  expect(formatRouteFailures([{ gateway: "核销A", reason: "无可用账号" }])).toBe("无可用账号");
  expect(
    formatRouteFailures([
      { gateway: "核销A", reason: "无可用账号" },
      { gateway: "核销B", reason: "通道限额" },
    ]),
  ).toBe("[核销A] 无可用账号；[核销B] 通道限额");
});
