/**
 * Same-origin Solana JSON-RPC proxy.
 * The browser claim page uses this so a provider URL with an API key stays
 * in server env (SOLANA_RPC_URL) and is not inlined into client JavaScript.
 */

import { NextRequest, NextResponse } from "next/server";
import { getRpcUrl } from "@/lib/solana/config";
import { isAllowedRpcMethod } from "@/lib/solana/rpc-allowlist";
import { allowRequest, clientIp } from "@/lib/http/rate-limit";

export const dynamic = "force-dynamic";

const WINDOW_MS = 60_000;
const MAX_REQUESTS = 60;
const MAX_BATCH = 5;
const MAX_BODY_BYTES = 20_000;

export async function POST(req: NextRequest) {
  const allowed = await allowRequest(`rpc:${clientIp(req.headers)}`, MAX_REQUESTS, WINDOW_MS);
  if (!allowed) {
    return NextResponse.json({ error: "Too many RPC requests" }, { status: 429 });
  }

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) {
    return NextResponse.json({ error: "RPC request is too large" }, { status: 413 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const calls = Array.isArray(payload) ? payload : [payload];
  if (calls.length === 0 || calls.length > MAX_BATCH) {
    return NextResponse.json({ error: "Invalid RPC batch" }, { status: 400 });
  }
  for (const call of calls) {
    const method = (call as { method?: unknown })?.method;
    if (!isAllowedRpcMethod(method)) {
      return NextResponse.json({ error: "RPC method is not allowed" }, { status: 403 });
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(getRpcUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw,
      cache: "no-store",
    });
  } catch {
    return NextResponse.json({ error: "RPC upstream unavailable" }, { status: 502 });
  }

  const text = await upstream.text();
  return new NextResponse(text, {
    status: upstream.status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}
