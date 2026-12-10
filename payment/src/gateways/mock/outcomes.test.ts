import { expect, test } from "bun:test";
import { generateOrderNo } from "#library/random-ids";
import { MockAdapter, mockOutcome } from ".";

test("the mock remains opt-in and keeps a stable outcome for the same gateway request", async () => {
  const adapter = new MockAdapter();
  await adapter.init({ latencyMs: 0 });
  expect((await adapter.query("ORD2026010100000000000000")).status).toBe("pending");

  await adapter.init({ latencyMs: 0, simulateOutcomes: true });
  expect((await adapter.query(generateOrderNo())).status).toBe("pending");
  const outcomes = new Set();
  for (let i = 0; i < 64; i++) {
    const ref = "ORD20260101000000" + i.toString(16).toUpperCase().padStart(8, "0");
    const result = await adapter.query(ref);
    expect(result.status).toBe(mockOutcome(ref));
    outcomes.add(result.status);
  }
  expect(outcomes).toEqual(new Set(["paid", "failed"]));
});
