/**
 * Solana configuration for fees, treasury, and network settings.
 */

import { publicKey, PublicKey } from "@metaplex-foundation/umi";

/**
 * Get the treasury wallet public key.
 * This is where micro-fees are collected.
 */
export function getTreasuryWallet(): PublicKey {
  const treasury = process.env.TREASURY_WALLET;
  if (!treasury) {
    throw new Error("TREASURY_WALLET env var required");
  }
  return publicKey(treasury);
}

/**
 * Get the mint fee in lamports.
 * Default: 0.002 SOL (2,000,000 lamports) ≈ $0.30
 */
export function getMintFeeLamports(): bigint {
  const fee = process.env.MINT_FEE_LAMPORTS;
  return BigInt(fee || "2000000");
}

/**
 * Get the claim fee in lamports.
 * Default: 0.001 SOL (1,000,000 lamports) ≈ $0.15
 */
export function getClaimFeeLamports(): bigint {
  const fee = process.env.CLAIM_FEE_LAMPORTS;
  return BigInt(fee || "1000000");
}

/**
 * Server RPC URL. Prefer SOLANA_RPC_URL so a provider key is not inlined
 * into browser bundles via NEXT_PUBLIC_SOLANA_RPC. The public name remains
 * as a fallback until it is removed from the host.
 */
export function getRpcUrl(): string {
  return (
    process.env.SOLANA_RPC_URL ||
    process.env.NEXT_PUBLIC_SOLANA_RPC ||
    "https://api.devnet.solana.com"
  );
}

/**
 * Mainnet when SOLANA_CLUSTER says so, otherwise when the server RPC URL
 * contains "mainnet". Do not log the URL; it may contain an API key.
 */
export function isMainnet(): boolean {
  const cluster = process.env.SOLANA_CLUSTER?.toLowerCase();
  if (cluster === "mainnet" || cluster === "mainnet-beta") return true;
  if (cluster === "devnet" || cluster === "testnet") return false;
  return getRpcUrl().toLowerCase().includes("mainnet");
}
