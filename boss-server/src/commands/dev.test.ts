import { expect, test } from "bun:test";
import { createDevTick } from "./dev";

test("开发调度按整点触发，不重复或重叠执行", async () => {
  const calls: string[] = [];
  const pending = Promise.withResolvers<void>();
  const tick = createDevTick(new Date(2026, 0, 1, 9, 59, 30), async (job) => {
    calls.push(job);
    if (job === "notify-retry") await pending.promise;
  });
  tick(new Date(2026, 0, 1, 9, 59, 59));
  expect(calls).toEqual([]);
  tick(new Date(2026, 0, 1, 10, 0, 1));
  tick(new Date(2026, 0, 1, 10, 0, 2));
  expect(calls).toEqual(["order-expire", "notify-retry", "settlement"]);
  await Bun.sleep(0);
  tick(new Date(2026, 0, 1, 10, 1, 1));
  expect(calls.slice(3)).toEqual(["order-expire"]);
  pending.resolve();
  await Bun.sleep(0);
  tick(new Date(2026, 0, 1, 10, 2, 1));
  expect(calls.slice(4)).toEqual(["order-expire", "notify-retry"]);
});
