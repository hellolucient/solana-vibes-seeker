/**
 * Checks a claim transaction before it is submitted.
 * The installed app does not send a new field: the signed transaction must
 * already contain the mint, the claimer as fee payer, and the vault signature
 * that prepare-claim created.
 */

import nacl from "tweetnacl";
import bs58 from "bs58";
import { PublicKey, VersionedTransaction } from "@solana/web3.js";

export function assessClaimTransaction(
  tx: VersionedTransaction,
  expected: { mint: string; claimer: string; authority: string }
): { ok: true; signature: string } | { ok: false; message: string } {
  const message = tx.message as {
    header: { numRequiredSignatures: number };
    staticAccountKeys?: { toBase58(): string }[];
    accountKeys?: { toBase58(): string }[];
    serialize(): Uint8Array;
  };
  const keys = message.staticAccountKeys ?? message.accountKeys ?? [];
  const keyStrs = keys.map((key) => key.toBase58());
  if (keyStrs[0] !== expected.claimer) {
    return { ok: false, message: "Claim transaction fee payer does not match the claimer wallet." };
  }
  if (!keyStrs.includes(expected.mint) || !keyStrs.includes(expected.authority)) {
    return { ok: false, message: "Claim transaction does not match this vibe." };
  }

  const serialized = tx.message.serialize();
  const required = tx.message.header.numRequiredSignatures;
  let claimerOk = false;
  let authorityOk = false;
  for (let i = 0; i < required && i < tx.signatures.length; i++) {
    const signature = tx.signatures[i];
    const pubkey = keyStrs[i];
    if (!signature || signature.length !== 64 || signature.every((byte) => byte === 0)) continue;
    let valid = false;
    try {
      valid = nacl.sign.detached.verify(serialized, signature, new PublicKey(pubkey).toBytes());
    } catch {
      valid = false;
    }
    if (pubkey === expected.claimer && valid) claimerOk = true;
    if (pubkey === expected.authority && valid) authorityOk = true;
  }
  if (!claimerOk || !authorityOk) {
    return { ok: false, message: "Claim transaction signatures do not match the claimer and vault." };
  }
  return { ok: true, signature: bs58.encode(tx.signatures[0]) };
}
