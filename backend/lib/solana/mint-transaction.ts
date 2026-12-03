/**
 * Build a mint transaction for sender-pays flow.
 *
 * The transaction includes:
 * 1. Create NFT asset instruction (authority owns the asset; asset key signs)
 * 2. Micro-fee transfer to treasury (sender pays)
 * 3. Optional memo carrying the stateless prepare token
 *
 * The asset signer partially signs. The sender signs as fee payer in the app.
 * The vault authority is the owner and is not a signer on this instruction.
 */

import { create } from "@metaplex-foundation/mpl-core";
import { transferSol } from "@metaplex-foundation/mpl-toolbox";
import {
  publicKey,
  transactionBuilder,
  createNoopSigner,
  generateSigner,
  lamports,
} from "@metaplex-foundation/umi";
import { toWeb3JsTransaction } from "@metaplex-foundation/umi-web3js-adapters";
import { VersionedTransaction } from "@solana/web3.js";
import { getUmi } from "./umi";
import { getTreasuryWallet, getMintFeeLamports } from "./config";
import { fingerprintMintInstructions, MEMO_PROGRAM_ID } from "./tx-fingerprint";

interface BuildMintTransactionParams {
  senderWallet: string;
  recipientHandle: string;
  metadataUri: string;
  /** Skip RPC when the caller already has a blockhash (tests). */
  recentBlockhash?: { blockhash: string; lastValidBlockHeight: number };
  /**
   * Receives the fingerprint of the non-memo instructions and returns the
   * memo placed in the transaction before the asset signer signs.
   */
  memo?: (draft: {
    mintAddress: string;
    blockhash: string;
    lastValidBlockHeight: number;
    ixHash: string;
  }) => string;
}

interface BuildMintTransactionResult {
  serializedTransaction: string; // base64 encoded
  blockhash: string;
  lastValidBlockHeight: number;
  mintAddress: string;
  feeLamports: string;
  feeSol: number;
}

function memoInstruction(text: string) {
  return {
    instruction: {
      keys: [],
      programId: publicKey(MEMO_PROGRAM_ID),
      data: new TextEncoder().encode(text),
    },
    signers: [] as [],
    bytesCreatedOnChain: 0,
  };
}

/**
 * Build a mint transaction where the sender pays.
 * The asset signer signs for NFT creation (creates the account).
 * The sender will sign as fee payer on the frontend.
 */
export async function buildMintTransaction({
  senderWallet,
  recipientHandle,
  metadataUri,
  recentBlockhash,
  memo,
}: BuildMintTransactionParams): Promise<BuildMintTransactionResult> {
  const { umi, authority } = getUmi();

  const senderSigner = createNoopSigner(publicKey(senderWallet));
  const assetSigner = generateSigner(umi);
  const mintFee = getMintFeeLamports();
  const treasury = getTreasuryWallet();

  console.log(`[MintTx] Building mint transaction for @${recipientHandle}`);
  console.log(`[MintTx] Asset address: ${assetSigner.publicKey}`);

  const createBuilder = create(umi, {
    asset: assetSigner,
    name: `Vibe for @${recipientHandle}`,
    uri: metadataUri,
    owner: authority.publicKey,
    payer: senderSigner,
    plugins: [
      {
        type: "Attributes",
        attributeList: [
          { key: "recipient_handle", value: recipientHandle },
          { key: "sender_wallet", value: senderWallet },
        ],
      },
    ],
  });

  const feeTransferBuilder = transferSol(umi, {
    source: senderSigner,
    destination: treasury,
    amount: lamports(mintFee),
  });

  const { blockhash, lastValidBlockHeight } = recentBlockhash
    ? recentBlockhash
    : await umi.rpc.getLatestBlockhash();
  const expiry = Number(lastValidBlockHeight);

  const base = transactionBuilder()
    .add(createBuilder)
    .add(feeTransferBuilder)
    .setFeePayer(senderSigner)
    .setBlockhash(blockhash);

  const draft = toWeb3JsTransaction(base.build(umi));
  const ixHash = fingerprintMintInstructions(draft);
  const memoText = memo?.({
    mintAddress: assetSigner.publicKey.toString(),
    blockhash: String(blockhash),
    lastValidBlockHeight: expiry,
    ixHash,
  });

  const finalBuilder = memoText ? base.add(memoInstruction(memoText)) : base;
  const finalUmi = finalBuilder.build(umi);
  const finalWeb3 = toWeb3JsTransaction(finalUmi);
  if (fingerprintMintInstructions(finalWeb3) !== ixHash) {
    throw new Error("Mint instruction bytes changed while binding the prepare token");
  }

  const signedTransaction = await assetSigner.signTransaction(finalUmi);
  const web3Transaction = toWeb3JsTransaction(signedTransaction);
  let serialized: Uint8Array;
  try {
    serialized = web3Transaction.serialize();
  } catch (error) {
    throw new Error(
      `Mint transaction is over the 1232 byte limit (${error instanceof Error ? error.message : "serialize failed"})`
    );
  }
  if (serialized.length > 1232) {
    throw new Error(`Mint transaction is ${serialized.length} bytes, over the 1232 byte limit`);
  }

  const feeSol = Number(mintFee) / 1_000_000_000;
  console.log(`[MintTx] Transaction built, ${serialized.length} bytes, fee: ${feeSol} SOL`);

  return {
    serializedTransaction: Buffer.from(serialized).toString("base64"),
    blockhash: String(blockhash),
    lastValidBlockHeight: expiry,
    mintAddress: assetSigner.publicKey.toString(),
    feeLamports: mintFee.toString(),
    feeSol,
  };
}

export function deserializeSignedTransaction(base64Tx: string): VersionedTransaction {
  return VersionedTransaction.deserialize(Buffer.from(base64Tx, "base64"));
}
