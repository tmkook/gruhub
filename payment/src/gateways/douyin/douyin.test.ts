import { describe, expect, test } from "bun:test";
import { loadAdapter } from "../factory";
import {
  createDouyinOrder,
  DouyinApiError,
  DouyinAuthExpiredError,
  fetchDouyinUserInfo,
  queryDouyinOrder,
} from "./client";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("douyin gateway client", () => {
  test("fetchDouyinUserInfo validates cookie and enriches nickname", async () => {
    const mockFetch = async (input: string | URL) => {
      const url = String(input);
      if (url.includes("/webcast/wallet/info/")) {
        return jsonResponse({
          status_code: 0,
          data: { user_id: 123456789, diamond: 520, money: 0 },
        });
      }
      if (url.includes("recharge_external_user_info_cache/list")) {
        return jsonResponse({
          status_code: 0,
          data: {
            user_info: [
              { is_current_user: true, nick_name: "抖音测试号", avatar_url: "https://example.com/a.png" },
            ],
          },
        });
      }
      return jsonResponse({ status_code: 1 }, 404);
    };

    const info = await fetchDouyinUserInfo("sessionid=abc", {}, mockFetch);
    expect(info).toEqual({
      externalId: "123456789",
      nickname: "抖音测试号",
      balance: 520,
      avatar: "https://example.com/a.png",
    });
  });

  test("fetchDouyinUserInfo returns null on expired cookie (20003)", async () => {
    const mockFetch = async () =>
      jsonResponse({ status_code: 20003, data: { message: "未登录" } });

    const info = await fetchDouyinUserInfo("sessionid=expired", {}, mockFetch);
    expect(info).toBeNull();
  });

  test("fetchDouyinUserInfo throws on HTTP 500 transport failure", async () => {
    const mockFetch = async () => new Response("server error", { status: 500 });
    await expect(
      fetchDouyinUserInfo("sessionid=abc", {}, mockFetch),
    ).rejects.toThrow("HTTP 500");
  });

  test("createDouyinOrder extracts direct mweb_url from JSON params", async () => {
    const mockFetch = async (input: string | URL) => {
      const url = new URL(String(input));
      expect(url.pathname).toBe("/webcast/wallet_api/diamond_buy/");
      expect(url.searchParams.get("customized_price")).toBe("1000");
      expect(url.searchParams.get("currency")).toBe("cny");
      return jsonResponse({
        status_code: 0,
        data: {
          order_id: "7399000111222333444",
          pay_type: "wx",
          params: JSON.stringify({
            ptcode: "wx",
            data: JSON.stringify({ mweb_url: "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=1" }),
          }),
        },
      });
    };

    const res = await createDouyinOrder(
      { amount: 1000, cookie: "sessionid=ok" },
      { diamond_id: 666666 },
      mockFetch,
    );
    expect(res.orderId).toBe("7399000111222333444");
    expect(res.payUrl).toBe(
      "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=1",
    );
    expect(res.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  test("createDouyinOrder falls back to snssdk1128 scheme for raw params", async () => {
    const mockFetch = async () =>
      jsonResponse({
        status_code: 0,
        data: { order_id: "1900000000000000001", pay_type: "cjpay", params: "raw_sdk_payload" },
      });

    const res = await createDouyinOrder(
      { amount: 500, cookie: "sessionid=ok" },
      {},
      mockFetch,
    );
    expect(res.payUrl).toBe("snssdk1128://cjpay?params=raw_sdk_payload");
  });

  test("createDouyinOrder throws DouyinAuthExpiredError on 20003 and DouyinApiError on other errors", async () => {
    await expect(
      createDouyinOrder(
        { amount: 100, cookie: "bad" },
        {},
        async () => jsonResponse({ status_code: 20003, data: { message: "未登录" } }),
      ),
    ).rejects.toBeInstanceOf(DouyinAuthExpiredError);

    await expect(
      createDouyinOrder(
        { amount: 100, cookie: "ok" },
        {},
        async () => jsonResponse({ status_code: 4005136, data: { prompts: "操作频繁" } }),
      ),
    ).rejects.toBeInstanceOf(DouyinApiError);
  });

  test("queryDouyinOrder maps paid, amount mismatch, pending, failed, and error", async () => {
    const paid = await queryDouyinOrder(
      { orderId: "1001", cookie: "ok", expectedAmount: 1000 },
      {},
      async () => jsonResponse({ status_code: 0, data: { status: 1, money: 1000 } }),
    );
    expect(paid.status).toBe("paid");
    expect(paid.paidAt).toBeInstanceOf(Date);

    const mismatch = await queryDouyinOrder(
      { orderId: "1001", cookie: "ok", expectedAmount: 1000 },
      {},
      async () => jsonResponse({ status_code: 0, data: { status: 1, money: 999 } }),
    );
    expect(mismatch.status).toBe("unknown");

    const pending = await queryDouyinOrder(
      { orderId: "1001", cookie: "ok" },
      {},
      async () => jsonResponse({ status_code: 0, data: { status: 0 } }),
    );
    expect(pending.status).toBe("pending");

    const failed = await queryDouyinOrder(
      { orderId: "1001", cookie: "ok" },
      {},
      async () => jsonResponse({ status_code: 0, data: { status: 2 } }),
    );
    expect(failed.status).toBe("failed");

    const expired = await queryDouyinOrder(
      { orderId: "1001", cookie: "bad" },
      {},
      async () => jsonResponse({ status_code: 20003 }),
    );
    expect(expired.status).toBe("unknown");
  });

  test("factory loads registered douyin adapter", () => {
    const adapter = loadAdapter("douyin");
    expect(adapter.uri).toBe("douyin");
    expect(typeof adapter.getUserInfo).toBe("function");
    expect(typeof adapter.createPreorder).toBe("function");
    expect(typeof adapter.createPayin).toBe("function");
    expect(typeof adapter.query).toBe("function");
  });
});
