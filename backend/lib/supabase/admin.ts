/**
 * Server-only Supabase client. Uses the secret key, which bypasses RLS.
 * Never import this from a Client Component. There is no anon-key fallback:
 * a missing secret fails the request instead of writing as `anon`.
 */

import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let admin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (admin) return admin;

  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) are required"
    );
  }

  admin = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, options = {}) =>
        fetch(input, { ...options, cache: "no-store" as RequestCache }),
    },
  });
  return admin;
}
