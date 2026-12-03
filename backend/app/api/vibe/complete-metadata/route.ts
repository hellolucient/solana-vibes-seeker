/**
 * Complete metadata and image for a vibe that was minted but had image/upload fail.
 * Used when confirm returned metadata_upload_failed so the client can retry.
 */

import { NextRequest, NextResponse } from "next/server";
import { vibeStore } from "@/lib/storage/supabase";
import { maskWallet } from "@/lib/wallet";
import { generateVibeImageBuffer } from "@/lib/image/generate-vibe-image";
import { uploadVibeAssets, createVibeMetadata } from "@/lib/storage/upload";
import { updateVibeMetadata } from "@/lib/solana/mint";
import { getRpcUrl } from "@/lib/solana/config";
import { previewPrivilegedBlock } from "@/lib/http/preview-guard";
import { allowRequest, clientIp } from "@/lib/http/rate-limit";
import { Connection, PublicKey } from "@solana/web3.js";
import { metadataRecoveryBody } from "@/lib/vibe/flows";

export async function POST(req: NextRequest) {
  let body: { vibeId: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const blocked = previewPrivilegedBlock();
  if (blocked) return NextResponse.json(blocked.body, { status: blocked.status });
  const allowed = await allowRequest(`metadata:${clientIp(req.headers)}`, 10, 60_000);
  if (!allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const { vibeId } = body;
  if (!vibeId) {
    return NextResponse.json({ error: "Missing vibeId" }, { status: 400 });
  }

  const vibe = await vibeStore.getById(vibeId);
  if (!vibe) {
    return NextResponse.json({ error: "Vibe not found" }, { status: 404 });
  }

  if (!vibe.mintAddress) {
    return NextResponse.json(
      { error: "Vibe has no mint address; cannot complete metadata" },
      { status: 400 }
    );
  }

  try {
    const info = await new Connection(getRpcUrl(), "confirmed").getAccountInfo(new PublicKey(vibe.mintAddress));
    if (!info) {
      return NextResponse.json(
        metadataRecoveryBody(
          vibe,
          "The mint is still confirming on Solana. Tap Retry in a moment. You will not be charged again."
        ),
        { status: 500 }
      );
    }
  } catch (error) {
    console.warn("[complete-metadata] Mint lookup failed:", error instanceof Error ? error.message : "unknown");
  }

  if (vibe.metadataUri && vibe.imageUri) {
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
    return NextResponse.json({
      success: true,
      vibeId,
      vibeUrl: `${baseUrl}/v/${vibeId}`,
      message: "Metadata already complete",
    });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
  const timestamp = vibe.createdAt ?? new Date().toISOString();
  const maskedWallet = maskWallet(vibe.senderWallet);
  const vibeIndexForRecipient = vibe.vibeIndexForRecipient ?? 1;

  try {
    const imageBuffer = await generateVibeImageBuffer({
      maskedWallet,
      recipientHandle: vibe.targetUsername,
      mintAddress: vibe.mintAddress,
      timestamp,
      vibeNumber: vibe.vibeNumber ?? 0,
      vibeIndexForRecipient,
    });

    const metadata = createVibeMetadata({
      vibeId,
      recipientHandle: vibe.targetUsername,
      senderWallet: vibe.senderWallet,
      maskedWallet,
      mintAddress: vibe.mintAddress,
      timestamp,
      baseUrl,
      vibeNumber: vibe.vibeNumber ?? 0,
      vibeIndexForRecipient,
    });

    const { imageUri, metadataUri } = await uploadVibeAssets({
      vibeId,
      imageBuffer,
      metadata,
      baseUrl,
    });

    try {
      await updateVibeMetadata(vibe.mintAddress, metadataUri);
    } catch (updateErr) {
      console.warn("[complete-metadata] Could not update NFT on-chain (non-fatal):", updateErr);
    }

    await vibeStore.update(vibeId, {
      metadataUri,
      imageUri,
    });

    const vibeUrl = `${baseUrl}/v/${vibeId}`;
    return NextResponse.json({
      success: true,
      vibeId,
      vibeUrl,
      mintAddress: vibe.mintAddress,
    });
  } catch (e) {
    console.error("[complete-metadata] Error:", e);
    return NextResponse.json(
      {
        error: "complete_metadata_failed",
        message: e instanceof Error ? e.message : "Failed to complete metadata",
      },
      { status: 500 }
    );
  }
}
