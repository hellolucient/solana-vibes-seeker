/**
 * Confirm a vibe mint after the sender has signed the transaction.
 *
 * The APK posts { vibeId, signedTransaction, blockhash, lastValidBlockHeight }
 * and reads vibeId, vibeUrl, and mintAddress. On success it also accepts
 * error "metadata_upload_failed" with vibeId so it can call complete-metadata.
 *
 * The vibe row is inserted here, only after the signed transaction matches
 * the prepare token and the cluster has confirmed it. sender_wallet comes
 * from the verified fee payer.
 */

import { NextRequest, NextResponse } from "next/server";
import { Connection, PublicKey } from "@solana/web3.js";
import { vibeStore, getVibeBySenderAndUsername, getVibeByMintAddress, getNextRecipientVibeIndex } from "@/lib/storage/supabase";
import { maskWallet } from "@/lib/wallet";
import { generateVibeImageBuffer } from "@/lib/image/generate-vibe-image";
import { uploadVibeAssets, createVibeMetadata } from "@/lib/storage/upload";
import { updateVibeMetadata } from "@/lib/solana/mint";
import { getRpcUrl, isMainnet } from "@/lib/solana/config";
import { getServerBinding } from "@/lib/solana/binding";
import { confirmVibeRequest, metadataRecoveryBody, type VibeFlowStore } from "@/lib/vibe/flows";
import type { VibeRecord } from "@/lib/storage/types";
import { previewPrivilegedBlock } from "@/lib/http/preview-guard";
import { allowRequest, clientIp } from "@/lib/http/rate-limit";

export const maxDuration = 90;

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
  console.log("[vibe/confirm] Request start");

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const blocked = previewPrivilegedBlock();
  if (blocked) return NextResponse.json(blocked.body, { status: blocked.status });
  const allowed = await allowRequest(`confirm:${clientIp(req.headers)}`, 10, 60_000);
  if (!allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? req.nextUrl.origin;
  const connection = new Connection(getRpcUrl(), "confirmed");

  try {
    const result = await confirmVibeRequest(body, {
      baseUrl,
      binding: getServerBinding(),
      isMainnet: isMainnet(),
      store: store(),
      chain: {
        sendRawTransaction: (raw) =>
          connection.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 3 }),
        getSignatureStatus: async (signature) => {
          const status = await connection.getSignatureStatus(signature, { searchTransactionHistory: true });
          return status.value;
        },
        getBlockHeight: () => connection.getBlockHeight("confirmed"),
        accountExists: async (address) => {
          try {
            const info = await connection.getAccountInfo(new PublicKey(address));
            return info !== null;
          } catch {
            return null;
          }
        },
      },
    });

    if (result.status !== 200 || !result.vibe || !result.signature || result.body.alreadyRecorded) {
      return NextResponse.json(result.body, { status: result.status });
    }

    const finished = await finishMetadata(result.vibe, baseUrl);
    console.log(`[vibe/confirm] Complete in ${Date.now() - start}ms`);
    return NextResponse.json(
      {
        success: true,
        vibeId: result.vibe.id,
        vibeUrl: `${baseUrl}/v/${result.vibe.id}`,
        mintAddress: finished.mintAddress,
        signature: result.signature,
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[vibe/confirm] Error:", error instanceof Error ? error.message : "unknown");
    const vibeId = typeof (body as { vibeId?: unknown })?.vibeId === "string" ? (body as { vibeId: string }).vibeId : undefined;
    if (error instanceof MetadataUploadError) {
      return NextResponse.json(
        metadataRecoveryBody(
          { id: error.vibeId, mintAddress: error.mintAddress } as VibeRecord,
          error.message
        ),
        { status: 500 }
      );
    }
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to confirm vibe", vibeId },
      { status: 500 }
    );
  }
}

class MetadataUploadError extends Error {
  constructor(
    message: string,
    readonly vibeId: string,
    readonly mintAddress: string
  ) {
    super(message);
  }
}

async function finishMetadata(vibe: VibeRecord, baseUrl: string): Promise<{ mintAddress: string }> {
  if (!vibe.mintAddress) {
    throw new Error("Vibe has no mint address");
  }
  const timestamp = new Date().toISOString();
  const masked = maskWallet(vibe.senderWallet);

  try {
    const vibeIndexForRecipient = await getNextRecipientVibeIndex(vibe.targetUsername);
    await vibeStore.update(vibe.id, { vibeIndexForRecipient });

    const imageBuffer = await generateVibeImageBuffer({
      maskedWallet: masked,
      recipientHandle: vibe.targetUsername,
      mintAddress: vibe.mintAddress,
      timestamp,
      vibeNumber: vibe.vibeNumber,
      vibeIndexForRecipient,
    });

    const metadata = createVibeMetadata({
      vibeId: vibe.id,
      recipientHandle: vibe.targetUsername,
      senderWallet: vibe.senderWallet,
      maskedWallet: masked,
      mintAddress: vibe.mintAddress,
      timestamp,
      baseUrl,
      vibeNumber: vibe.vibeNumber,
      vibeIndexForRecipient,
    });

    const { imageUri, metadataUri } = await uploadVibeAssets({
      vibeId: vibe.id,
      imageBuffer,
      metadata,
      baseUrl,
    });

    try {
      await updateVibeMetadata(vibe.mintAddress, metadataUri);
    } catch (updateErr) {
      console.warn("[vibe/confirm] Could not update NFT metadata (non-fatal):", updateErr instanceof Error ? updateErr.message : "unknown");
    }

    await vibeStore.update(vibe.id, { metadataUri, imageUri });
    return { mintAddress: vibe.mintAddress };
  } catch (error) {
    throw new MetadataUploadError(
      error instanceof Error
        ? error.message
        : "Mint succeeded but image or metadata upload failed. You can retry from the app.",
      vibe.id,
      vibe.mintAddress
    );
  }
}
