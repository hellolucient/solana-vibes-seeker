import assert from "node:assert/strict";
import test from "node:test";
import { createSupabaseFetch, isNonJwtSupabaseKey } from "./supabase-key.mjs";

const FAKE_SECRET = "sb_secret_unit_test";
const FAKE_PUBLISHABLE = "sb_publishable_unit_test";
const FAKE_JWT = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.unit.test";

test("new Supabase keys are recognized as non-JWT", () => {
  assert.equal(isNonJwtSupabaseKey(FAKE_SECRET), true);
  assert.equal(isNonJwtSupabaseKey(FAKE_PUBLISHABLE), true);
  assert.equal(isNonJwtSupabaseKey(FAKE_JWT), false);
});

test("sb_secret_ is sent only as apikey, not as a Bearer token", async () => {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    seen.push(new Headers(init.headers));
    return new Response("{}", { status: 200 });
  };
  try {
    await createSupabaseFetch(FAKE_SECRET)("https://example.test/rest/v1/vibes", {
      headers: {
        apikey: FAKE_SECRET,
        Authorization: `Bearer ${FAKE_SECRET}`,
      },
    });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen.length, 1);
  assert.equal(seen[0].get("apikey"), FAKE_SECRET);
  assert.equal(seen[0].get("Authorization"), null);
});

test("legacy JWT keys keep the Authorization bearer", async () => {
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    seen.push(new Headers(init.headers));
    return new Response("{}", { status: 200 });
  };
  try {
    await createSupabaseFetch(FAKE_JWT)("https://example.test/rest/v1/vibes", {
      headers: {
        apikey: FAKE_JWT,
        Authorization: `Bearer ${FAKE_JWT}`,
      },
    });
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen[0].get("Authorization"), `Bearer ${FAKE_JWT}`);
  assert.equal(seen[0].get("apikey"), FAKE_JWT);
});
