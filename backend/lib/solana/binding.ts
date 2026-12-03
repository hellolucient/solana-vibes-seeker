/**
 * Fee, treasury, and vault values sealed into a prepare token.
 * Read at prepare and checked again at confirm.
 */

import { getMintFeeLamports, getTreasuryWallet } from "@/lib/solana/config";
import { getVaultAddress } from "@/lib/solana/umi";
import type { ServerBinding } from "@/lib/vibe/flows";

export function getServerBinding(): ServerBinding {
  return {
    feeLamports: getMintFeeLamports().toString(),
    treasury: getTreasuryWallet().toString(),
    authority: getVaultAddress(),
  };
}
