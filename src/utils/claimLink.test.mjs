import test from "node:test";
import assert from "node:assert/strict";
import { normalizeClaimPath } from "./claimLink.mjs";

test("claim scheme and https path both address the claim screen", () => {
  assert.equal(normalizeClaimPath("claim/t36yphcq"), "v/t36yphcq");
  assert.equal(normalizeClaimPath("/claim/t36yphcq"), "v/t36yphcq");
  assert.equal(normalizeClaimPath("claim/t36yphcq/"), "v/t36yphcq");
  assert.equal(normalizeClaimPath("v/t36yphcq"), "v/t36yphcq");
  assert.equal(normalizeClaimPath("claim/t36yphcq?x=1"), "v/t36yphcq?x=1");
  assert.equal(normalizeClaimPath("home"), "home");
  assert.equal(normalizeClaimPath("auth/x"), "auth/x");
});
