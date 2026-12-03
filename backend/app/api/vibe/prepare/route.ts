/**
 * Prepare a vibe mint transaction for the sender to sign.
 *
 * The installed APK posts { targetUsername, senderWallet } and reads
 * vibeId, transaction, blockhash, and lastValidBlockHeight. This route
 * keeps that contract and does not insert a row. The row is created in
 * /api/vibe/confirm after the wallet signature is verified.
 */

import { NextRequest, NextResponse } from "next/server";
import { getVibeBySenderAndUsername, vibeStore, recordUsernameCheck, getVibeByMintAddress } from "@/lib/storage/supabase";
import { prepareVibeRequest, type VibeFlowStore } from "@/lib/vibe/flows";
import { getServerBinding } from "@/lib/solana/binding";
import { previewPrivilegedBlock } from "@/lib/http/preview-guard";
import { allowRequest, clientIp } from "@/lib/http/rate-limit";

function store(): VibeFlowStore {
  return {
    findBySenderAndUsername: getVibeBySenderAndUsername,
    findByMint: getVibeByMintAddress,
    findById: (id) => vibeStore.getById(id),
    nextVibeNumber: () => vibeStore.getNextVibeNumber(),
    delete: (id) => vibeStore.delete(id),
    create: (vibe) => vibeStore.create(vibe),
  };
}

export async function POST(req: NextRequest) {
  const start = Date.now();
  console.log("[vibe/prepare] Request start");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const blocked = previewPrivilegedBlock();
  if (blocked) return NextResponse.json(blocked.body, { status: blocked.status });
  const allowed = await allowRequest(`prepare:${clientIp(req.headers)}`, 10, 60_000);
  if (!allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;

  try {
    const result = await prepareVibeRequest(body, {
      baseUrl,
      binding: getServerBinding(),
      store: store(),
      onUsername: (username) => {
        recordUsernameCheck(username).catch(() => {});
      },
    });
    console.log(`[vibe/prepare] Complete in ${Date.now() - start}ms`);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    console.error("[vibe/prepare] Error:", error instanceof Error ? error.message : "unknown");
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to prepare vibe" },
      { status: 500 }
    );
  }
}
