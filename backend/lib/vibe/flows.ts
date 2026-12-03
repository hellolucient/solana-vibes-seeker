/**
 * Prepare and confirm flows. Routes stay thin so tests can run the same
 * contract the installed APK uses, without Next.js or a live database.
 *
 * Prepare does not insert. It returns the same JSON the APK already reads.
 * The binding token rides in a memo inside the transaction the APK signs
 * and posts back. Confirm inserts only after that signature checks out and
 * the chain accepts the transaction.
 */

import nacl from "tweetnacl";
import bs58 from "bs58";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { generateVibeId } from "@/lib/id";
import { maskWallet } from "@/lib/wallet";
import type { VibeRecord } from "@/lib/storage/types";
import { buildMintTransaction, deserializeSignedTransaction } from "@/lib/solana/mint-transaction";
import {
  accountKeys,
  fingerprintMintInstructions,
  instructionDataContainsLamports,
  memoText,
  nonMemoInstructionBytes,
  requiredSigners,
} from "@/lib/solana/tx-fingerprint";
import {
  openPrepareToken,
  sealPrepareToken,
  PREPARE_TOKEN_TTL_SECONDS,
  type PrepareClaims,
} from "@/lib/vibe/prepare-token";

export type FlowResult = {
  status: number;
  body: Record<string, unknown>;
  vibe?: VibeRecord;
  signature?: string;
};

export type VibeFlowStore = {
  findBySenderAndUsername(senderWallet: string, username: string): Promise<VibeRecord | null>;
  findByMint(mintAddress: string): Promise<VibeRecord | null>;
  findById(id: string): Promise<VibeRecord | null>;
  nextVibeNumber(): Promise<number>;
  delete(id: string): Promise<void>;
  create(vibe: Omit<VibeRecord, "createdAt" | "claimStatus">): Promise<VibeRecord>;
};

export type ChainGateway = {
  sendRawTransaction(raw: Uint8Array): Promise<string>;
  getSignatureStatus(signature: string): Promise<{
    confirmationStatus?: string | null;
    err?: unknown;
  } | null>;
  getBlockHeight(): Promise<number>;
  /** True when the mint account exists. Null when the lookup itself failed. */
  accountExists?(address: string): Promise<boolean | null>;
};

export type ServerBinding = {
  feeLamports: string;
  treasury: string;
  authority: string;
};

function alreadyVibed(username: string, masked: string | undefined): FlowResult {
  return {
    status: 409,
    body: {
      error: "already_vibed",
      message: `You have already sent a vibe to @${username}`,
      senderWallet: masked,
    },
  };
}

function recorded(vibe: VibeRecord): boolean {
  return Boolean(vibe.metadataUri || vibe.imageUri || vibe.claimStatus === "claimed");
}

export function metadataRecoveryBody(vibe: VibeRecord, message: string): Record<string, unknown> {
  return {
    error: "metadata_upload_failed",
    message,
    vibeId: vibe.id,
    mintAddress: vibe.mintAddress,
  };
}

function idempotentSuccess(existing: VibeRecord, baseUrl: string, signature?: string): FlowResult {
  return {
    status: 200,
    vibe: existing,
    signature,
    body: {
      success: true,
      vibeId: existing.id,
      vibeUrl: `${baseUrl}/v/${existing.id}`,
      mintAddress: existing.mintAddress,
      signature,
      alreadyRecorded: true,
    },
  };
}

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  const message = error instanceof Error ? error.message : "";
  return code === "23505" || /duplicate key|unique constraint/i.test(message);
}

function signatureValid(message: Uint8Array, signature: Uint8Array, pubkey: string): boolean {
  if (signature.length !== 64 || signature.every((byte) => byte === 0)) return false;
  try {
    return nacl.sign.detached.verify(message, signature, new PublicKey(pubkey).toBytes());
  } catch {
    return false;
  }
}

export function assessPreparedTransaction(
  tx: VersionedTransaction,
  request: { vibeId: string; blockhash: string; lastValidBlockHeight: number },
  expected: ServerBinding,
  nowSec: number,
  baseUrl: string
): { ok: true; claims: PrepareClaims; feePayer: string } | { ok: false; status: number; body: Record<string, unknown> } {
  if ("addressTableLookups" in tx.message && tx.message.addressTableLookups.length > 0) {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  const memo = memoText(tx);
  const claims = memo ? openPrepareToken(memo) : null;
  if (!claims) {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  if (
    claims.vibeId !== request.vibeId ||
    claims.blockhash !== request.blockhash ||
    claims.blockhash !== tx.message.recentBlockhash ||
    claims.lastValidBlockHeight !== request.lastValidBlockHeight
  ) {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  if (nowSec > claims.exp) {
    return reject(400, "expired", "This vibe expired before it was signed. Please try again.");
  }

  if (fingerprintMintInstructions(tx) !== claims.ixHash) {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  const instructionText = nonMemoInstructionBytes(tx).toString("utf8");
  const metadataUri = `${baseUrl}/api/vibe/${claims.vibeId}/metadata`;
  let fee: bigint;
  try {
    fee = BigInt(expected.feeLamports);
  } catch {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }
  if (
    !instructionText.includes(claims.targetUsername) ||
    !instructionText.includes(claims.senderWallet) ||
    !instructionText.includes(metadataUri) ||
    !instructionDataContainsLamports(tx, fee)
  ) {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  const keys = accountKeys(tx);
  if (!keys.includes(expected.treasury) || !keys.includes(expected.authority)) {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  const feePayer = keys[0];
  if (!feePayer || feePayer !== claims.senderWallet) {
    return reject(
      400,
      "wrong_wallet",
      "This transaction was prepared for a different wallet. Please use the same wallet that is connected in the app when you sign."
    );
  }

  const message = tx.message.serialize();
  const signers = requiredSigners(tx);
  const payerSig = signers.find((signer) => signer.pubkey === feePayer);
  const mintSig = signers.find((signer) => signer.pubkey === claims.mintAddress);
  if (
    !payerSig ||
    !mintSig ||
    !signatureValid(message, payerSig.signature, feePayer) ||
    !signatureValid(message, mintSig.signature, claims.mintAddress)
  ) {
    return reject(
      400,
      "wrong_wallet",
      "This transaction was prepared for a different wallet. Please use the same wallet that is connected in the app when you sign."
    );
  }

  return { ok: true, claims, feePayer };
}

function reject(status: number, error: string, message: string): { ok: false; status: number; body: Record<string, unknown> } {
  return { ok: false, status, body: { error, message } };
}

export async function prepareVibeRequest(
  body: unknown,
  deps: {
    baseUrl: string;
    binding: ServerBinding;
    now?: () => number;
    store: VibeFlowStore;
    buildTransaction?: typeof buildMintTransaction;
    onUsername?: (username: string) => void;
    mintLanded?: (mintAddress: string) => Promise<boolean | null>;
  }
): Promise<FlowResult> {
  const input = body as { targetUsername?: unknown; senderWallet?: unknown };
  if (!input || typeof input.targetUsername !== "string" || typeof input.senderWallet !== "string") {
    return { status: 400, body: { error: "Missing targetUsername or senderWallet" } };
  }

  const username = input.targetUsername.replace(/^@/, "").trim().toLowerCase();
  if (!username) return { status: 400, body: { error: "Invalid username" } };
  deps.onUsername?.(username);

  const senderWallet = input.senderWallet;
  const nowMs = deps.now?.() ?? Date.now();
  const existing = await deps.store.findBySenderAndUsername(senderWallet, username);
  if (existing) {
    if (recorded(existing)) {
      const link = `${deps.baseUrl}/v/${existing.id}`;
      return {
        status: 409,
        body: {
          error: "already_vibed",
          message: `You have already sent a vibe to @${username}. Claim: ${link}`,
          senderWallet: existing.maskedWallet,
          vibeId: existing.id,
          vibeUrl: link,
        },
      };
    }
    if (existing.mintAddress) {
      const landed = (await deps.mintLanded?.(existing.mintAddress)) ?? null;
      const ageMs = nowMs - new Date(existing.createdAt).getTime();
      if (landed === false && ageMs > 3 * 60 * 1000) {
        console.log(`[vibe/prepare] Dropping expired unconfirmed reservation for @${username}`);
        await deps.store.delete(existing.id);
      } else {
        return alreadyVibed(username, existing.maskedWallet);
      }
    } else if (existing.claimStatus === "pending") {
      const ageMs = nowMs - new Date(existing.createdAt).getTime();
      if (ageMs > 10 * 60 * 1000) {
        await deps.store.delete(existing.id);
      } else {
        return alreadyVibed(username, existing.maskedWallet);
      }
    } else {
      return alreadyVibed(username, existing.maskedWallet);
    }
  }

  const vibeId = generateVibeId();
  const vibeNumber = await deps.store.nextVibeNumber();
  const metadataUri = `${deps.baseUrl}/api/vibe/${vibeId}/metadata`;
  const nowSec = Math.floor((deps.now?.() ?? Date.now()) / 1000);
  const build = deps.buildTransaction ?? buildMintTransaction;

  const built = await build({
    senderWallet,
    recipientHandle: username,
    metadataUri,
    memo: (draft) =>
      sealPrepareToken({
        vibeId,
        vibeNumber,
        targetUsername: username,
        senderWallet,
        mintAddress: draft.mintAddress,
        blockhash: draft.blockhash,
        lastValidBlockHeight: draft.lastValidBlockHeight,
        ixHash: draft.ixHash,
        exp: nowSec + PREPARE_TOKEN_TTL_SECONDS,
      }),
  });

  if (built.feeLamports !== deps.binding.feeLamports) {
    throw new Error("Mint fee changed while the transaction was built");
  }

  console.log(`[vibe/prepare] Prepared ${vibeId} for @${username} without inserting`);

  return {
    status: 200,
    body: {
      vibeId,
      transaction: built.serializedTransaction,
      blockhash: built.blockhash,
      lastValidBlockHeight: built.lastValidBlockHeight,
      mintAddress: built.mintAddress,
      feeLamports: built.feeLamports,
      feeSol: built.feeSol,
    },
  };
}

function alreadyOnChain(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /already been processed|AlreadyProcessed|already processed/i.test(message);
}

async function waitForConfirmation(
  chain: ChainGateway,
  signature: string,
  poll: { maxAttempts: number; delayMs: number }
): Promise<"confirmed" | "failed" | "timeout"> {
  for (let attempt = 0; attempt < poll.maxAttempts; attempt++) {
    try {
      const status = await chain.getSignatureStatus(signature);
      if (status?.err) return "failed";
      if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
        return "confirmed";
      }
    } catch (error) {
      console.warn(`[vibe/confirm] Status check failed:`, error instanceof Error ? error.message : "unknown");
    }
    if (poll.delayMs > 0 && attempt < poll.maxAttempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, poll.delayMs));
    }
  }
  try {
    const status = await chain.getSignatureStatus(signature);
    if (status && !status.err && (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized")) {
      return "confirmed";
    }
  } catch {
    // The timeout response still includes the signature.
  }
  return "timeout";
}

export async function confirmVibeRequest(
  body: unknown,
  deps: {
    baseUrl: string;
    binding: ServerBinding;
    isMainnet: boolean;
    now?: () => number;
    store: VibeFlowStore;
    chain: ChainGateway;
    poll?: { maxAttempts: number; delayMs: number };
  }
): Promise<FlowResult> {
  const input = body as {
    vibeId?: unknown;
    signedTransaction?: unknown;
    blockhash?: unknown;
    lastValidBlockHeight?: unknown;
  };
  if (
    !input ||
    typeof input.vibeId !== "string" ||
    typeof input.signedTransaction !== "string" ||
    typeof input.blockhash !== "string" ||
    typeof input.lastValidBlockHeight !== "number"
  ) {
    return { status: 400, body: { error: "Missing required fields" } };
  }

  let tx: VersionedTransaction;
  try {
    tx = deserializeSignedTransaction(input.signedTransaction);
  } catch {
    return reject(400, "invalid_transaction", "The signed transaction does not match the vibe that was prepared.");
  }

  const nowSec = Math.floor((deps.now?.() ?? Date.now()) / 1000);
  const assessed = assessPreparedTransaction(
    tx,
    {
      vibeId: input.vibeId,
      blockhash: input.blockhash,
      lastValidBlockHeight: input.lastValidBlockHeight,
    },
    deps.binding,
    nowSec,
    deps.baseUrl
  );
  if (!assessed.ok) return { status: assessed.status, body: assessed.body };
  const { claims, feePayer } = assessed;

  let blockHeight: number;
  try {
    blockHeight = await deps.chain.getBlockHeight();
  } catch (error) {
    console.error("[vibe/confirm] Block height lookup failed:", error instanceof Error ? error.message : "unknown");
    return { status: 503, body: { error: "Could not check whether the prepared transaction is still valid" } };
  }
  const expired = blockHeight > claims.lastValidBlockHeight;
  const prior = await findExisting(deps.store, claims, feePayer);
  if (expired && (!prior || prior.mintAddress !== claims.mintAddress)) {
    return reject(400, "expired", "This vibe expired before it was signed. Please try again.");
  }

  const reserved = await reserveVibe(deps.store, claims, feePayer, deps.baseUrl);
  if ("status" in reserved) return reserved;
  const { row, created } = reserved;
  if (recorded(row) && row.mintAddress === claims.mintAddress) {
    return idempotentSuccess(row, deps.baseUrl, bs58.encode(tx.signatures[0]));
  }

  const knownSignature = bs58.encode(tx.signatures[0]);
  if (!created && row.mintAddress === claims.mintAddress) {
    const priorStatus = await deps.chain.getSignatureStatus(knownSignature);
    if (
      priorStatus &&
      !priorStatus.err &&
      (priorStatus.confirmationStatus === "confirmed" || priorStatus.confirmationStatus === "finalized")
    ) {
      return idempotentSuccess(row, deps.baseUrl, knownSignature);
    }
  }

  const raw = tx.serialize();
  let signature = knownSignature;
  try {
    signature = await deps.chain.sendRawTransaction(raw);
  } catch (error) {
    if (alreadyOnChain(error)) {
      console.log("[vibe/confirm] Transaction was already processed; checking status");
    } else {
      console.error("[vibe/confirm] Failed to send transaction:", error instanceof Error ? error.message : "unknown");
      const landed = (await deps.chain.accountExists?.(claims.mintAddress)) ?? null;
      if (landed === false && created) {
        await deps.store.delete(row.id);
      }
      return {
        status: 500,
        body: { error: `Failed to send transaction: ${error instanceof Error ? error.message : "Unknown error"}` },
      };
    }
  }

  const outcome = await waitForConfirmation(deps.chain, signature || knownSignature, deps.poll ?? { maxAttempts: 90, delayMs: 1000 });
  if (outcome === "failed") {
    const landed = (await deps.chain.accountExists?.(claims.mintAddress)) ?? null;
    if (landed !== true) await deps.store.delete(row.id);
    return { status: 500, body: { error: "Transaction failed on-chain", signature } };
  }
  if (outcome === "timeout") {
    return {
      status: 500,
      vibe: row,
      signature,
      body: metadataRecoveryBody(
        row,
        "The mint was submitted and may still confirm. Tap Retry. You will not be charged again."
      ),
    };
  }

  return {
    status: 200,
    vibe: row,
    signature,
    body: {
      success: true,
      vibeId: row.id,
      vibeUrl: `${deps.baseUrl}/v/${row.id}`,
      mintAddress: row.mintAddress,
      signature,
    },
  };
}

async function reserveVibe(
  store: VibeFlowStore,
  claims: PrepareClaims,
  feePayer: string,
  baseUrl: string
): Promise<{ row: VibeRecord; created: boolean } | FlowResult> {
  const existing = await findExisting(store, claims, feePayer);
  if (existing) {
    if (existing.mintAddress && existing.mintAddress !== claims.mintAddress) {
      return alreadyVibed(claims.targetUsername, existing.maskedWallet);
    }
    if (recorded(existing) && existing.mintAddress === claims.mintAddress) {
      return idempotentSuccess(existing, baseUrl);
    }
    return { row: existing, created: false };
  }

  let vibeNumber = claims.vibeNumber;
  try {
    vibeNumber = await store.nextVibeNumber();
  } catch (error) {
    console.warn("[vibe/confirm] Vibe number allocation failed:", error instanceof Error ? error.message : "unknown");
  }

  try {
    const row = await store.create({
      id: claims.vibeId,
      targetUserId: claims.targetUsername,
      targetUsername: claims.targetUsername,
      senderWallet: feePayer,
      maskedWallet: maskWallet(feePayer),
      vibeNumber,
      mintAddress: claims.mintAddress,
    });
    return { row, created: true };
  } catch (error) {
    if (!isUniqueViolation(error)) {
      const message = error instanceof Error ? error.message : "Failed to confirm vibe";
      return { status: 500, body: { error: message } };
    }
    const raced = await findExisting(store, claims, feePayer);
    if (!raced) return alreadyVibed(claims.targetUsername, maskWallet(feePayer));
    if (raced.mintAddress && raced.mintAddress !== claims.mintAddress) {
      return alreadyVibed(claims.targetUsername, raced.maskedWallet);
    }
    if (recorded(raced) && raced.mintAddress === claims.mintAddress) {
      return idempotentSuccess(raced, baseUrl);
    }
    return { row: raced, created: false };
  }
}

async function findExisting(
  store: VibeFlowStore,
  claims: PrepareClaims,
  feePayer: string
): Promise<VibeRecord | null> {
  return (
    (await store.findByMint(claims.mintAddress)) ??
    (await store.findById(claims.vibeId)) ??
    (await store.findBySenderAndUsername(feePayer, claims.targetUsername))
  );
}
