import { expect, test } from "bun:test";
import { Hono } from "hono";
import { errorHandler, notFoundHandler } from "./error-handler";

const app = new Hono();
app.onError(errorHandler);
app.notFound(notFoundHandler);
app.use("/admin/*", async (_c, next) => { await next(); });
app.get("/static/missing", (c) => c.notFound());

test("不存在的页面返回普通文本 404", async () => {
  for (const path of ["/missing", "/admin/missing", "/static/missing"]) {
    const response = await app.request(path);
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(await response.text()).toBe("Not Found");
  }
});

test("不存在的 API 路径保留 JSON 404", async () => {
  const response = await app.request("/api/missing");
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ code: 40101, message: "NOT_FOUND", data: null });
});
