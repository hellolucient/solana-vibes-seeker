/**
 * Binds a partially signed mint transaction to the prepare that built it.
 * The memo is excluded from the fingerprint so it can carry the HMAC.
 */

import { createHash } from "crypto";
import { PublicKey, VersionedTransaction, type MessageHeader } from "@solana/web3.js";

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

type Compiled = {
  programIdIndex: number;
  accountIndexes: number[];
  data: Uint8Array;
};

function compiledInstructions(tx: VersionedTransaction): {
  header: MessageHeader;
  keys: PublicKey[];
  instructions: Compiled[];
} {
  const message = tx.message as {
    header: MessageHeader;
    staticAccountKeys?: PublicKey[];
    accountKeys?: PublicKey[];
    compiledInstructions?: { programIdIndex: number; accountKeyIndexes: number[]; data: Uint8Array }[];
    instructions?: { programIdIndex: number; accounts: number[]; data: Uint8Array }[];
  };
  const keys = message.staticAccountKeys ?? message.accountKeys ?? [];
  const raw = message.compiledInstructions ?? message.instructions ?? [];
  return {
    header: message.header,
    keys,
    instructions: raw.map((ix) => ({
      programIdIndex: ix.programIdIndex,
      accountIndexes: "accountKeyIndexes" in ix ? [...ix.accountKeyIndexes] : [...ix.accounts],
      data: ix.data,
    })),
  };
}

function accountFlags(header: MessageHeader, keyCount: number, index: number): string {
  const signers = header.numRequiredSignatures;
  const writableSigners = signers - header.numReadonlySignedAccounts;
  if (index < signers) {
    return index < writableSigners ? "sw" : "sr";
  }
  const writableUnsigned = keyCount - signers - header.numReadonlyUnsignedAccounts;
  return index - signers < writableUnsigned ? "w" : "r";
}

/** Stable hash of every non-memo instruction, including account mutability. */
export function fingerprintMintInstructions(tx: VersionedTransaction): string {
  const { header, keys, instructions } = compiledInstructions(tx);
  const lines: string[] = [];
  for (const ix of instructions) {
    const programId = keys[ix.programIdIndex]?.toBase58();
    if (!programId || programId === MEMO_PROGRAM_ID) continue;
    const accounts = ix.accountIndexes.map((index) => {
      const key = keys[index]?.toBase58() ?? "missing";
      return `${key}:${accountFlags(header, keys.length, index)}`;
    });
    lines.push(`${programId}|${accounts.join(",")}|${Buffer.from(ix.data).toString("base64")}`);
  }
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

export function nonMemoInstructionBytes(tx: VersionedTransaction): Buffer {
  const { keys, instructions } = compiledInstructions(tx);
  const chunks: Buffer[] = [];
  for (const ix of instructions) {
    const programId = keys[ix.programIdIndex]?.toBase58();
    if (programId === MEMO_PROGRAM_ID) continue;
    chunks.push(Buffer.from(ix.data));
  }
  return Buffer.concat(chunks);
}

export function memoText(tx: VersionedTransaction): string | null {
  const { keys, instructions } = compiledInstructions(tx);
  for (const ix of instructions) {
    if (keys[ix.programIdIndex]?.toBase58() === MEMO_PROGRAM_ID) {
      return Buffer.from(ix.data).toString("utf8");
    }
  }
  return null;
}

export function instructionDataContainsLamports(tx: VersionedTransaction, lamports: bigint): boolean {
  const needle = Buffer.alloc(8);
  needle.writeBigUInt64LE(lamports);
  return nonMemoInstructionBytes(tx).includes(needle);
}

export function accountKeys(tx: VersionedTransaction): string[] {
  return compiledInstructions(tx).keys.map((key) => key.toBase58());
}

export function requiredSigners(tx: VersionedTransaction): { pubkey: string; signature: Uint8Array }[] {
  const { header, keys } = compiledInstructions(tx);
  const count = Math.min(header.numRequiredSignatures, keys.length, tx.signatures.length);
  const signers = [];
  for (let i = 0; i < count; i++) {
    signers.push({ pubkey: keys[i].toBase58(), signature: tx.signatures[i] });
  }
  return signers;
}
