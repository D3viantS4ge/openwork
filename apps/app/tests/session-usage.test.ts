import { describe, expect, test } from "bun:test";

import {
  addSessionUsage,
  emptySessionUsage,
  hasSessionUsage,
  mergeSessionUsage,
} from "../src/app/lib/session-usage";

const tokens = {
  input: 100,
  output: 20,
  reasoning: 5,
  cache: { read: 40, write: 3 },
};

describe("session usage helpers", () => {
  test("adds cost and token fields without requiring every field", () => {
    const usage = emptySessionUsage();
    addSessionUsage(usage, { cost: 0.02, tokens });
    addSessionUsage(usage, { cost: 0.04, tokens: { input: 10, output: 2, reasoning: 1, cache: { read: 4, write: 1 } } });

    expect(usage.cost).toBeCloseTo(0.06);
    expect(usage.tokens).toEqual({
      input: 110,
      output: 22,
      reasoning: 6,
      cache: { read: 44, write: 4 },
    });
  });

  test("detects whether any usage was recorded", () => {
    expect(hasSessionUsage(emptySessionUsage())).toBe(false);
    expect(hasSessionUsage({ ...emptySessionUsage(), cost: 0.01 })).toBe(true);
    expect(hasSessionUsage({
      ...emptySessionUsage(),
      tokens: { input: 1, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    })).toBe(true);
  });

  test("merges subagent usage into the parent session totals", () => {
    const merged = mergeSessionUsage(
      { cost: 0.02, tokens: { input: 2_000, output: 100, reasoning: 50, cache: { read: 1_000, write: 10 } } },
      { cost: 0.11, tokens: { input: 1_100, output: 110, reasoning: 11, cache: { read: 110, write: 5 } } },
    );

    expect(merged?.cost).toBeCloseTo(0.13);
    expect(merged?.tokens).toEqual({
      input: 3_100,
      output: 210,
      reasoning: 61,
      cache: { read: 1_110, write: 15 },
    });
  });

  test("keeps the parent usage when there are no subagents", () => {
    const session = { cost: 0.02, tokens };
    expect(mergeSessionUsage(session, null)).toBe(session);
    expect(mergeSessionUsage(null, null)).toBeNull();
    expect(mergeSessionUsage(null, { cost: 0.04, tokens })).toEqual({ cost: 0.04, tokens });
  });
});
