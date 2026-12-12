import { describe, expect, test } from "bun:test";
import { loadAdapter, UnsupportedAdapterError } from "../factory";
import { DouyinAdapter, resetDouyinModeCursors } from "./index";
import {
  createDouyinOrder,
  DEFAULT_DOUYIN_H5_UA,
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

function headCsrfResponse(token = "0,csrf_token_test"): Response {
  return new Response(null, {
    status: 200,
    headers: { "x-ware-csrf-token": token },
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
              { is_current_user: true, short_id: 987654321, nick_name: "抖音测试号", avatar_url: "https://example.com/a.png" },
            ],
          },
        });
      }
      return jsonResponse({ status_code: 1 }, 404);
    };

    const info = await fetchDouyinUserInfo("sessionid=abc", {}, mockFetch);
    expect(info).toEqual({
      externalId: "987654321",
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

  test("createDouyinOrder fetches CSRF via HEAD then creates order via POST", async () => {
    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === "HEAD") {
        expect(url.pathname).toBe("/webcast/wallet_api/diamond_buy_external_safe");
        return headCsrfResponse("0,tok_abc123");
      }
      expect(init?.method).toBe("POST");
      expect(url.pathname).toBe("/webcast/wallet_api/diamond_buy_external_safe/");
      expect(url.searchParams.get("customized_price")).toBe("1000");
      expect(url.searchParams.get("customized_diamond_count_x_10")).toBe("1000");
      expect(url.searchParams.get("diamond_id")).toBe("888888");
      const headers = init?.headers as Record<string, string>;
      expect(headers["x-secsdk-csrf-token"]).toBe("tok_abc123");
      return jsonResponse({
        status_code: 0,
        data: {
          order_id: "10000017717988720560952361",
          pay_type: "0",
          params: "https://tp-pay.snssdk.com/cashdesk_pc?papi_id=test123",
        },
      });
    };

    const res = await createDouyinOrder(
      { amount: 1000, cookie: "sessionid=ok" },
      {},
      mockFetch,
    );
    expect(res.orderId).toBe("10000017717988720560952361");
    expect(res.payUrl).toBe("https://tp-pay.snssdk.com/cashdesk_pc?papi_id=test123");
    expect(res.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  test("createDouyinOrder falls back to snssdk1128 scheme for raw params", async () => {
    const mockFetch = async (_input: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") return headCsrfResponse();
      return jsonResponse({
        status_code: 0,
        data: { order_id: "1900000000000000001", pay_type: "cjpay", params: "raw_sdk_payload" },
      });
    };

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
        async (_u, init) =>
          init?.method === "HEAD"
            ? headCsrfResponse()
            : jsonResponse({ status_code: 20003, data: { message: "未登录" } }),
      ),
    ).rejects.toBeInstanceOf(DouyinAuthExpiredError);

    await expect(
      createDouyinOrder(
        { amount: 100, cookie: "ok" },
        {},
        async (_u, init) =>
          init?.method === "HEAD"
            ? headCsrfResponse()
            : jsonResponse({ status_code: 4005136, data: { prompts: "操作频繁" } }),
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

  test("createDouyinH5Order sends H5 caijing_pay_params and extracts WeChat mweb_url", async () => {
    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      if (init?.method === "HEAD") {
        expect(url.pathname).toBe("/webcast/wallet_api/diamond_buy_external_safe");
        return headCsrfResponse("0,tok_h5_wx");
      }
      expect(init?.method).toBe("POST");
      expect(url.pathname).toBe("/webcast/wallet_api/diamond_buy_external_safe/");
      expect(url.searchParams.get("diamond_id")).toBe("666666");
      expect(url.searchParams.get("source")).toBe("5");
      expect(url.searchParams.get("platform")).toBe("iphone");
      expect(url.searchParams.get("customized_price")).toBe("500");
      expect(url.searchParams.get("customized_diamond_count_x_10")).toBe("500");
      expect(JSON.parse(url.searchParams.get("recharge_channel") ?? "{}")).toEqual({
        l1: "web",
        l2: "h5",
        l3: "browser",
      });
      const extra = JSON.parse(url.searchParams.get("extra") ?? "{}");
      expect(extra.create_pay_type).toBe("1");
      expect(extra.domin_type).toBe(1);
      const caijing = JSON.parse(extra.caijing_pay_params);
      expect(caijing.ptcode).toBe("wx");
      expect(caijing.channel_support_scene).toBe("WX_H5");
      const headers = init?.headers as Record<string, string>;
      expect(headers["User-Agent"]).toBe(DEFAULT_DOUYIN_H5_UA);
      expect(headers["x-secsdk-csrf-token"]).toBe("tok_h5_wx");

      return jsonResponse({
        status_code: 0,
        data: {
          order_id: "10000017718267521652347954",
          pay_type: "2",
          params: JSON.stringify({
            ptcode: "wx",
            trade_type: "MWEB",
            data: JSON.stringify({
              app_id: "wx022be1e720bdab28",
              mweb_url:
                "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx123&package=456",
            }),
            trade_no: "2001002612120704327540892239",
            cashdesk_url: "https://tp-pay.snssdk.com/cashdesk?papi_id=abc",
            url_type: "h5",
          }),
        },
      });
    };

    const res = await createDouyinOrder(
      { amount: 500, cookie: "sessionid=ok", mode: "h5", payChannel: "wechat" },
      {},
      mockFetch,
    );
    expect(res.orderId).toBe("10000017718267521652347954");
    expect(res.payChannel).toBe("wx");
    expect(res.payUrl).toBe(
      "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=wx123&package=456",
    );
    expect(res.cashdeskUrl).toBe("https://tp-pay.snssdk.com/cashdesk?papi_id=abc");
    expect(res.tradeNo).toBe("2001002612120704327540892239");
  });

  test("createDouyinH5Order extracts Alipay url and supports input payChannel override", async () => {
    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") return headCsrfResponse("0,tok_h5_ali");
      const url = new URL(String(input));
      const extra = JSON.parse(url.searchParams.get("extra") ?? "{}");
      const caijing = JSON.parse(extra.caijing_pay_params);
      expect(caijing.ptcode).toBe("alipay");
      expect(caijing.channel_support_scene).toBe("ALI_H5");

      return jsonResponse({
        status_code: 0,
        data: {
          order_id: "10000017718267401112392754",
          pay_type: "2",
          params: JSON.stringify({
            ptcode: "alipay",
            trade_type: "ALI_WAP",
            data: JSON.stringify({
              url: "https://mclient.alipay.com/cashier/mobilepay.htm?alipay_exterface_invoke_assign_target=invoke_123",
              alipay_url: "",
            }),
            trade_no: "2001002612120704321700794381",
            cashdesk_url: "https://tp-pay.snssdk.com/cashdesk?papi_id=ali",
            url_type: "h5",
          }),
        },
      });
    };

    const res = await createDouyinOrder(
      { amount: 100, cookie: "sessionid=ok", mode: "h5", payChannel: "alipay" },
      {},
      mockFetch,
    );
    expect(res.payChannel).toBe("alipay");
    expect(res.payUrl).toBe(
      "https://mclient.alipay.com/cashier/mobilepay.htm?alipay_exterface_invoke_assign_target=invoke_123",
    );
  });

  test("createDouyinOrder H5 rejects missing direct channel url, channel mismatch, or invalid channel", async () => {
    await expect(
      createDouyinOrder(
        { amount: 100, cookie: "sessionid=ok", mode: "h5", payChannel: "bank" },
        {},
        async () => headCsrfResponse(),
      ),
    ).rejects.toBeInstanceOf(DouyinApiError);

    await expect(
      createDouyinOrder(
        { amount: 100, cookie: "sessionid=ok", mode: "h5", payChannel: "wx" },
        {},
        async (_u, init) =>
          init?.method === "HEAD"
            ? headCsrfResponse()
            : jsonResponse({
                status_code: 0,
                data: {
                  order_id: "1002",
                  pay_type: "2",
                  params: JSON.stringify({
                    ptcode: "wx",
                    data: "{}",
                    cashdesk_url: "https://tp-pay.snssdk.com/cashdesk?papi_id=only_cashdesk",
                  }),
                },
              }),
      ),
    ).rejects.toThrow("微信 mweb_url");

    await expect(
      createDouyinOrder(
        { amount: 100, cookie: "sessionid=ok", mode: "h5", payChannel: "wx" },
        {},
        async (_u, init) =>
          init?.method === "HEAD"
            ? headCsrfResponse()
            : jsonResponse({
                status_code: 0,
                data: {
                  order_id: "1003",
                  pay_type: "2",
                  params: JSON.stringify({
                    ptcode: "alipay",
                    data: JSON.stringify({ url: "https://mclient.alipay.com/cashier/mobilepay.htm" }),
                  }),
                },
              }),
      ),
    ).rejects.toThrow("渠道不匹配");
  });

  test("createDouyinOrder PC mode confirms via tp-pay cashdesk to extract wx mweb_url, alipay url, or qrcode", async () => {
    const createPcConfirmMock = (expectedChannel: "wx" | "alipay" | "qrcode") => {
      const steps: string[] = [];
      const mockFetch = async (input: string | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (init?.method === "HEAD") {
          steps.push("head");
          return headCsrfResponse("0,tok_pc");
        }
        if (url.pathname === "/webcast/wallet_api/diamond_buy_external_safe/") {
          steps.push("create");
          return jsonResponse({
            status_code: 0,
            data: {
              order_id: "10000017718273121916294194",
              pay_type: "0",
              params: "https://tp-pay.snssdk.com/cashdesk_pc?papi_id=pc_papi_1",
            },
          });
        }
        const form = new URLSearchParams(String(init?.body ?? ""));
        const scene = form.get("scene");
        if (url.pathname === "/gateway-cashier/tp.cashier.trade_create" && scene === "pc") {
          steps.push("tp_create_pc");
          expect(JSON.parse(form.get("biz_content") ?? "{}")).toEqual({
            params: { papi_id: "pc_papi_1" },
          });
          return jsonResponse({
            code: "CA0000",
            error: null,
            process: "pc_proc_1",
            data: { trade_info: { trade_no: "2001002612120704324861051458" } },
          });
        }
        if (url.pathname === "/gateway-cashier/tp.cashier.trade_confirm" && scene === "pc") {
          steps.push("tp_confirm_pc_qr");
          const biz = JSON.parse(form.get("biz_content") ?? "{}");
          expect(biz.ptcode).toBe("qrcode");
          expect(form.get("process")).toBe("pc_proc_1");
          return jsonResponse({
            code: "CA0000",
            error: null,
            data: {
              pay_params: {
                ptcode: "qrcode",
                data: JSON.stringify({
                  data: "https://tp-pay.snssdk.com/caijing/qrcode/redirect?amount=&papi_id=qr_papi_1&use_native=1",
                }),
              },
            },
          });
        }
        if (url.pathname === "/gateway-cashier/tp.cashier.trade_create" && scene === "h5") {
          steps.push("tp_create_h5");
          expect(JSON.parse(form.get("biz_content") ?? "{}")).toEqual({
            params: { papi_id: "qr_papi_1" },
          });
          return jsonResponse({
            code: "CA0000",
            error: null,
            process: "h5_proc_1",
            data: { trade_info: { trade_no: "2001002612120704324861051458" } },
          });
        }
        if (url.pathname === "/gateway-cashier/tp.cashier.trade_confirm" && scene === "h5") {
          steps.push(`tp_confirm_h5_${expectedChannel}`);
          const biz = JSON.parse(form.get("biz_content") ?? "{}");
          expect(biz.ptcode).toBe(expectedChannel);
          expect(form.get("process")).toBe("h5_proc_1");
          return jsonResponse({
            code: "CA0000",
            error: null,
            data: {
              pay_params:
                expectedChannel === "wx"
                  ? {
                      ptcode: "wx",
                      trade_type: "MWEB",
                      data: JSON.stringify({
                        mweb_url:
                          "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=pc_wx_1",
                      }),
                    }
                  : {
                      ptcode: "alipay",
                      trade_type: "ALI_WAP",
                      data: JSON.stringify({
                        url: "https://mclient.alipay.com/cashier/mobilepay.htm?invoke=pc_ali_1",
                      }),
                    },
            },
          });
        }
        throw new Error(`unexpected request: ${url.href} scene=${scene}`);
      };
      return { mockFetch, steps };
    };

    const wxMock = createPcConfirmMock("wx");
    const wxRes = await createDouyinOrder(
      { amount: 100, cookie: "sessionid=ok", mode: "pc", payChannel: "wx" },
      {},
      wxMock.mockFetch,
    );
    expect(wxRes.payChannel).toBe("wx");
    expect(wxRes.payUrl).toBe(
      "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=pc_wx_1",
    );
    expect(wxRes.cashdeskUrl).toBe("https://tp-pay.snssdk.com/cashdesk_pc?papi_id=pc_papi_1");
    expect(wxRes.tradeNo).toBe("2001002612120704324861051458");
    expect(wxMock.steps).toEqual([
      "head",
      "create",
      "tp_create_pc",
      "tp_confirm_pc_qr",
      "tp_create_h5",
      "tp_confirm_h5_wx",
    ]);

    const aliMock = createPcConfirmMock("alipay");
    const aliRes = await createDouyinOrder(
      { amount: 100, cookie: "sessionid=ok", payChannel: "alipay" },
      {},
      aliMock.mockFetch,
    );
    expect(aliRes.payChannel).toBe("alipay");
    expect(aliRes.payUrl).toBe(
      "https://mclient.alipay.com/cashier/mobilepay.htm?invoke=pc_ali_1",
    );

    const qrMock = createPcConfirmMock("qrcode");
    const qrRes = await createDouyinOrder(
      { amount: 100, cookie: "sessionid=ok", payChannel: "qrcode" },
      {},
      qrMock.mockFetch,
    );
    expect(qrRes.payChannel).toBe("qrcode");
    expect(qrRes.payUrl).toBe(
      "https://tp-pay.snssdk.com/caijing/qrcode/redirect?amount=&papi_id=qr_papi_1&use_native=1",
    );
    expect(qrMock.steps).toEqual(["head", "create", "tp_create_pc", "tp_confirm_pc_qr"]);
  });

  test("factory loads only unified douyin adapter", () => {
    const adapter = loadAdapter("douyin");
    expect(adapter.uri).toBe("douyin");
    expect(typeof adapter.getUserInfo).toBe("function");
    expect(typeof adapter.createPreorder).toBe("function");
    expect(typeof adapter.createPayin).toBe("function");
    expect(typeof adapter.query).toBe("function");

    expect(() => loadAdapter("douyin_pc")).toThrow(UnsupportedAdapterError);
    expect(() => loadAdapter("douyin_h5")).toThrow(UnsupportedAdapterError);
  });

  test("DouyinAdapter dispatches channel from gatewayPayType and round-robins h5/pc", async () => {
    resetDouyinModeCursors();
    const seenModes: string[] = [];

    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "HEAD") return headCsrfResponse();
      if (url.includes("/diamond_buy_external_safe/")) {
        const isH5 = new URL(url).searchParams.get("platform") === "iphone";
        seenModes.push(isH5 ? "h5" : "pc");
        if (isH5) {
          return jsonResponse({
            status_code: 0,
            data: {
              order_id: "dy_h5_rr",
              pay_type: "2",
              params: JSON.stringify({
                ptcode: "wx",
                data: JSON.stringify({
                  mweb_url: "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=rr_h5",
                }),
              }),
            },
          });
        }
        return jsonResponse({
          status_code: 0,
          data: {
            order_id: "dy_pc_rr",
            pay_type: "1",
            params: "https://tp-pay.snssdk.com/cashdesk_pc?papi_id=pc_papi_rr",
          },
        });
      }
      if (url.includes("/tp.cashier.trade_create")) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        const scene = body.get("scene");
        return jsonResponse({
          code: "CA0000",
          error: null,
          process: scene === "pc" ? "proc_pc" : "proc_h5",
          data: { trade_info: { trade_no: "trade_rr" } },
        });
      }
      if (url.includes("/tp.cashier.trade_confirm")) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        if (body.get("scene") === "pc") {
          return jsonResponse({
            code: "CA0000",
            error: null,
            data: {
              pay_params: {
                ptcode: "qrcode",
                data: JSON.stringify({
                  data: "https://tp-pay.snssdk.com/caijing/qrcode/redirect?papi_id=qr_rr&use_native=1",
                }),
              },
            },
          });
        }
        return jsonResponse({
          code: "CA0000",
          error: null,
          data: {
            pay_params: {
              ptcode: "wx",
              trade_type: "MWEB",
              data: JSON.stringify({
                mweb_url: "https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb?prepay_id=rr_pc",
              }),
            },
          },
        });
      }
      throw new Error(`unexpected url: ${url}`);
    };

    const adapter = new DouyinAdapter({
      gatewayId: 101,
      gatewayPayType: "wechat",
    });

    const r1 = await adapter.createOrder({
      amount: 100,
      cookie: "sessionid=ok",
      orderExpirySeconds: 300,
      fetchImpl: mockFetch,
    });
    const r2 = await adapter.createOrder({
      amount: 100,
      cookie: "sessionid=ok",
      orderExpirySeconds: 300,
      fetchImpl: mockFetch,
    });

    expect(seenModes).toEqual(["h5", "pc"]);
    expect(r1.mode).toBe("h5");
    expect(r1.payChannel).toBe("wx");
    expect(r1.payUrl).toContain("prepay_id=rr_h5");
    expect(r2.mode).toBe("pc");
    expect(r2.payChannel).toBe("wx");
    expect(r2.payUrl).toContain("prepay_id=rr_pc");
  });

  test("DouyinAdapter fails over to alternate mode on api error, but stops on auth expired", async () => {
    resetDouyinModeCursors();
    const attempts: string[] = [];

    const failoverFetch = async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.method === "HEAD") return headCsrfResponse();
      if (url.includes("/diamond_buy_external_safe/")) {
        const isH5 = new URL(url).searchParams.get("platform") === "iphone";
        attempts.push(isH5 ? "h5" : "pc");
        if (isH5) {
          return jsonResponse({ status_code: 99999, data: { prompts: "h5 risk blocked" } });
        }
        return jsonResponse({
          status_code: 0,
          data: {
            order_id: "dy_pc_fo",
            pay_type: "1",
            params: "https://tp-pay.snssdk.com/cashdesk_pc?papi_id=pc_papi_fo",
          },
        });
      }
      if (url.includes("/tp.cashier.trade_create")) {
        return jsonResponse({
          code: "CA0000",
          error: null,
          process: "proc_fo",
          data: { trade_info: { trade_no: "trade_fo" } },
        });
      }
      if (url.includes("/tp.cashier.trade_confirm")) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        if (body.get("scene") === "pc") {
          return jsonResponse({
            code: "CA0000",
            error: null,
            data: {
              pay_params: {
                ptcode: "qrcode",
                data: JSON.stringify({
                  data: "https://tp-pay.snssdk.com/caijing/qrcode/redirect?papi_id=qr_fo&use_native=1",
                }),
              },
            },
          });
        }
        return jsonResponse({
          code: "CA0000",
          error: null,
          data: {
            pay_params: {
              ptcode: "alipay",
              trade_type: "ALI_WAP",
              data: JSON.stringify({
                url: "https://mclient.alipay.com/cashier/mobilepay.htm?invoke=fo_ali",
              }),
            },
          },
        });
      }
      throw new Error(`unexpected url: ${url}`);
    };

    const adapter = new DouyinAdapter({
      gatewayId: 102,
      gatewayPayType: "alipay",
    });
    const res = await adapter.createOrder({
      amount: 100,
      cookie: "sessionid=ok",
      orderExpirySeconds: 300,
      fetchImpl: failoverFetch,
    });
    expect(attempts).toEqual(["h5", "pc"]);
    expect(res.mode).toBe("pc");
    expect(res.payChannel).toBe("alipay");
    expect(res.payUrl).toBe("https://mclient.alipay.com/cashier/mobilepay.htm?invoke=fo_ali");

    // Auth expired should NOT fail over to the other mode
    const authAttempts: string[] = [];
    const authExpiredFetch = async (input: string | URL, init?: RequestInit) => {
      if (init?.method === "HEAD") return headCsrfResponse();
      authAttempts.push(new URL(String(input)).searchParams.get("platform") === "iphone" ? "h5" : "pc");
      return jsonResponse({ status_code: 20003, data: { prompts: "请重新登录" } });
    };
    await expect(
      adapter.createOrder({
        amount: 100,
        cookie: "sessionid=expired",
        orderExpirySeconds: 300,
        fetchImpl: authExpiredFetch,
      }),
    ).rejects.toBeInstanceOf(DouyinAuthExpiredError);
    expect(authAttempts.length).toBe(1);
  });
});
