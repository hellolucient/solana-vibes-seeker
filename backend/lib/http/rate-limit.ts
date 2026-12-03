/**
 * Rate limit public routes.
 * Prefer the consume_rate_limit database function when it exists, so the
 * limit holds across Vercel instances. Until that function is installed,
 * fall back to a per-instance memory window. That fallback is not enough
 * on its own; Helius dashboard limits are the backstop for RPC spend.
 */

import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { clientIp, consumeMemoryLimit, type LimitState } from "@/lib/http/rate-limit-memory";

export { clientIp, consumeMemoryLimit, type LimitState };

const memory: LimitState = new Map();

export async function allowRequest(bucket: string, limit: number, windowMs: number): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseAdmin().rpc("consume_rate_limit", {
      p_bucket: bucket,
      p_limit: limit,
      p_window_seconds: Math.max(1, Math.ceil(windowMs / 1000)),
    });
    if (!error && typeof data === "boolean") return data;
  } catch {
    // Secret key or the function is not available. Use the instance window.
  }
  return consumeMemoryLimit(memory, bucket, limit, windowMs);
}
