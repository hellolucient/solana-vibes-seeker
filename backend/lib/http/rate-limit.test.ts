import assert from "node:assert/strict";
import test from "node:test";
import { consumeMemoryLimit, type LimitState } from "./rate-limit-memory";

test("memory rate limit blocks the request after the window fills", () => {
  const state: LimitState = new Map();
  assert.equal(consumeMemoryLimit(state, "rpc:1", 2, 60_000, 1_000), true);
  assert.equal(consumeMemoryLimit(state, "rpc:1", 2, 60_000, 1_100), true);
  assert.equal(consumeMemoryLimit(state, "rpc:1", 2, 60_000, 1_200), false);
  assert.equal(consumeMemoryLimit(state, "rpc:1", 2, 60_000, 61_000), true);
});
