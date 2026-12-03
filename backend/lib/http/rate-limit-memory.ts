export type LimitState = Map<string, { count: number; resetAt: number }>;

export function consumeMemoryLimit(
  state: LimitState,
  key: string,
  limit: number,
  windowMs: number,
  now = Date.now()
): boolean {
  const current = state.get(key);
  if (!current || current.resetAt <= now) {
    state.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (current.count >= limit) return false;
  current.count += 1;
  return true;
}

export function clientIp(headers: { get(name: string): string | null }): string {
  const forwarded = headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}
