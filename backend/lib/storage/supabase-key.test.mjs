import assert from "node:assert/strict";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";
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

test("insert and update with sb_secret_ keep return=representation and return the row", async () => {
  const inserted = { id: "vibe1", claim_status: "pending" };
  const updated = { id: "vibe1", mint_address: "mint1" };
  const seen = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    seen.push({ url, headers: new Headers(init?.headers) });
    const row = url.includes("id=eq.") ? updated : inserted;
    return new Response(JSON.stringify(row), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  try {
    const client = createClient("https://example.test", FAKE_SECRET, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: createSupabaseFetch(FAKE_SECRET) },
    });
    const created = await client.from("vibes").insert({ id: "vibe1" }).select().single();
    const changed = await client.from("vibes").update({ mint_address: "mint1" }).eq("id", "vibe1").select().single();
    assert.equal(created.error, null);
    assert.deepEqual(created.data, inserted);
    assert.equal(changed.error, null);
    assert.deepEqual(changed.data, updated);
  } finally {
    globalThis.fetch = original;
  }
  const writes = seen.filter((call) => call.url.includes("/rest/v1/vibes"));
  assert.equal(writes.length, 2);
  for (const call of writes) {
    assert.equal(call.headers.get("apikey"), FAKE_SECRET);
    assert.equal(call.headers.get("Authorization"), null);
    assert.match(call.headers.get("prefer") ?? "", /return=representation/);
  }
});
