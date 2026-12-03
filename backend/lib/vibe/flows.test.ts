/**
 * In-memory stand-in for public.vibes with RLS on and no anon writes.
 * Not used in production. Tests pass the service_role store into the flows.
 */

import assert from "node:assert/strict";
import test from "node:test";
import { Keypair, VersionedTransaction } from "@solana/web3.js";
import bs58 from "bs58";
import type { VibeRecord } from "@/lib/storage/types";
import { buildMintTransaction } from "@/lib/solana/mint-transaction";
import { isAllowedRpcMethod } from "@/lib/solana/rpc-allowlist";
import {
  confirmVibeRequest,
  prepareVibeRequest,
  type ChainGateway,
  type ServerBinding,
  type VibeFlowStore,
} from "@/lib/vibe/flows";

const authority = Keypair.generate();
const treasury = Keypair.generate();
process.env.VIBE_AUTHORITY_SECRET = bs58.encode(authority.secretKey);
process.env.TREASURY_WALLET = treasury.publicKey.toBase58();
process.env.VIBE_PREPARE_TOKEN_SECRET = "unit-test-token-secret";
process.env.MINT_FEE_LAMPORTS = "2000000";
process.env.SOLANA_CLUSTER = "devnet";
process.env.SOLANA_RPC_URL = "https://api.devnet.solana.com";

const BLOCK_HEIGHT = 1_000;
const BINDING: ServerBinding = {
  feeLamports: "2000000",
  treasury: treasury.publicKey.toBase58(),
  authority: authority.publicKey.toBase58(),
};

class StoreError extends Error {
  code: string;
  constructor(message: string, code: string) {
    super(message);
    this.code = code;
  }
}

function createStore(role: "anon" | "service_role"): VibeFlowStore & { rows: VibeRecord[] } {
  const rows: VibeRecord[] = [];
  const write = () => {
    if (role !== "service_role") {
      throw new StoreError(
        'new row violates row-level security policy for table "vibes"',
        "42501"
      );
    }
  };
  return {
    rows,
    async findBySenderAndUsername(senderWallet, username) {
      const name = username.replace(/^@/, "").toLowerCase();
      return rows.find((row) => row.senderWallet === senderWallet && row.targetUsername.toLowerCase() === name) ?? null;
    },
    async findByMint(mintAddress) {
      return rows.find((row) => row.mintAddress === mintAddress) ?? null;
    },
    async findById(id) {
      return rows.find((row) => row.id === id) ?? null;
    },
    async nextVibeNumber() {
      return rows.length + 1;
    },
    async delete(id) {
      write();
      const index = rows.findIndex((row) => row.id === id);
      if (index >= 0) rows.splice(index, 1);
    },
    async create(vibe) {
      write();
      if (rows.some((row) => row.id === vibe.id || (row.mintAddress && row.mintAddress === vibe.mintAddress))) {
        throw new StoreError("duplicate key value violates unique constraint", "23505");
      }
      if (
        rows.some(
          (row) =>
            row.senderWallet === vibe.senderWallet &&
            row.targetUsername.toLowerCase() === vibe.targetUsername.toLowerCase()
        )
      ) {
        throw new StoreError('duplicate key value violates unique constraint "vibes_sender_target_unique"', "23505");
      }
      const record: VibeRecord = {
        ...vibe,
        claimStatus: "pending",
        createdAt: new Date().toISOString(),
      };
      rows.push(record);
      return record;
    },
  };
}

function chain(height = 900): ChainGateway & { sends: number } {
  const gateway = {
    sends: 0,
    async sendRawTransaction() {
      gateway.sends += 1;
      return `sig-${gateway.sends}`;
    },
    async getSignatureStatus() {
      return { confirmationStatus: "confirmed" as const, err: null };
    },
    async getBlockHeight() {
      return height;
    },
  };
  return gateway;
}

async function buildOffline(
  args: Parameters<typeof buildMintTransaction>[0]
): Promise<Awaited<ReturnType<typeof buildMintTransaction>>> {
  return buildMintTransaction({
    ...args,
    recentBlockhash: {
      blockhash: Keypair.generate().publicKey.toBase58(),
      lastValidBlockHeight: BLOCK_HEIGHT,
    },
  });
}

function signAsSender(transaction: string, sender: Keypair): string {
  const tx = VersionedTransaction.deserialize(Buffer.from(transaction, "base64"));
  tx.sign([sender]);
  return Buffer.from(tx.serialize()).toString("base64");
}

async function prepare(store: VibeFlowStore, sender: string, username: string) {
  return prepareVibeRequest(
    { targetUsername: username, senderWallet: sender },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      store,
      buildTransaction: buildOffline,
    }
  );
}

test("RPC proxy allow-list blocks heavy methods and allows wallet reads", () => {
  assert.equal(isAllowedRpcMethod("getLatestBlockhash"), true);
  assert.equal(isAllowedRpcMethod("sendTransaction"), true);
  assert.equal(isAllowedRpcMethod("getProgramAccounts"), false);
  assert.equal(isAllowedRpcMethod("requestAirdrop"), false);
});

test("APK contract: prepare does not insert and confirm inserts once", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  const prepared = await prepare(store, sender.publicKey.toBase58(), "@alice");

  assert.equal(prepared.status, 200);
  assert.equal(store.rows.length, 0);
  assert.equal(typeof prepared.body.vibeId, "string");
  assert.equal(typeof prepared.body.transaction, "string");
  assert.equal(typeof prepared.body.blockhash, "string");
  assert.equal(typeof prepared.body.lastValidBlockHeight, "number");

  const apkConfirmBody = {
    vibeId: prepared.body.vibeId,
    signedTransaction: signAsSender(String(prepared.body.transaction), sender),
    blockhash: prepared.body.blockhash,
    lastValidBlockHeight: prepared.body.lastValidBlockHeight,
  };
  assert.deepEqual(Object.keys(apkConfirmBody).sort(), [
    "blockhash",
    "lastValidBlockHeight",
    "signedTransaction",
    "vibeId",
  ]);

  const gateway = chain();
  const confirmed = await confirmVibeRequest(apkConfirmBody, {
    baseUrl: "https://solana-vibes-seeker.vercel.app",
    binding: BINDING,
    isMainnet: false,
    store,
    chain: gateway,
    poll: { maxAttempts: 1, delayMs: 0 },
  });

  assert.equal(confirmed.status, 200);
  assert.equal(confirmed.body.success, true);
  assert.equal(confirmed.body.vibeId, prepared.body.vibeId);
  assert.equal(confirmed.body.mintAddress, prepared.body.mintAddress);
  assert.match(String(confirmed.body.vibeUrl), /\/v\//);
  assert.equal(store.rows.length, 1);
  assert.equal(store.rows[0].senderWallet, sender.publicKey.toBase58());
  assert.equal(store.rows[0].targetUsername, "alice");
  assert.equal(gateway.sends, 1);

  const replay = await confirmVibeRequest(apkConfirmBody, {
    baseUrl: "https://solana-vibes-seeker.vercel.app",
    binding: BINDING,
    isMainnet: false,
    store,
    chain: gateway,
    poll: { maxAttempts: 1, delayMs: 0 },
  });
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error, "replay");
  assert.equal(store.rows.length, 1);
  assert.equal(gateway.sends, 1);
});

test("signature mismatch is rejected before send", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  const prepared = await prepare(store, sender.publicKey.toBase58(), "bob");
  const tx = VersionedTransaction.deserialize(Buffer.from(String(prepared.body.transaction), "base64"));
  tx.sign([sender]);
  tx.signatures[0][0] ^= 0xff;
  const gateway = chain();
  const result = await confirmVibeRequest(
    {
      vibeId: prepared.body.vibeId,
      signedTransaction: Buffer.from(tx.serialize()).toString("base64"),
      blockhash: prepared.body.blockhash,
      lastValidBlockHeight: prepared.body.lastValidBlockHeight,
    },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      isMainnet: false,
      store,
      chain: gateway,
      poll: { maxAttempts: 1, delayMs: 0 },
    }
  );
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "wrong_wallet");
  assert.equal(gateway.sends, 0);
  assert.equal(store.rows.length, 0);
});

test("tampered transaction is rejected", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  const prepared = await prepare(store, sender.publicKey.toBase58(), "carol");
  const signed = Buffer.from(signAsSender(String(prepared.body.transaction), sender), "base64");
  signed[signed.length - 10] ^= 0xff;
  const gateway = chain();
  const result = await confirmVibeRequest(
    {
      vibeId: prepared.body.vibeId,
      signedTransaction: signed.toString("base64"),
      blockhash: prepared.body.blockhash,
      lastValidBlockHeight: prepared.body.lastValidBlockHeight,
    },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      isMainnet: false,
      store,
      chain: gateway,
      poll: { maxAttempts: 1, delayMs: 0 },
    }
  );
  assert.equal(result.status, 400);
  assert.equal(gateway.sends, 0);
  assert.equal(store.rows.length, 0);
});

test("wrong recipient transaction is rejected", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  const alice = await prepare(store, sender.publicKey.toBase58(), "alice");
  const bob = await prepare(store, sender.publicKey.toBase58(), "bob");
  const gateway = chain();
  const result = await confirmVibeRequest(
    {
      vibeId: alice.body.vibeId,
      signedTransaction: signAsSender(String(bob.body.transaction), sender),
      blockhash: bob.body.blockhash,
      lastValidBlockHeight: bob.body.lastValidBlockHeight,
    },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      isMainnet: false,
      store,
      chain: gateway,
      poll: { maxAttempts: 1, delayMs: 0 },
    }
  );
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "invalid_transaction");
  assert.equal(gateway.sends, 0);
});

test("duplicate sender and username returns already_vibed", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  store.rows.push({
    id: "existing1",
    targetUserId: "alice",
    targetUsername: "alice",
    senderWallet: sender.publicKey.toBase58(),
    maskedWallet: "abc…xyz",
    createdAt: new Date().toISOString(),
    claimStatus: "claimed",
    mintAddress: Keypair.generate().publicKey.toBase58(),
  });

  const prepared = await prepare(store, sender.publicKey.toBase58(), "@alice");
  assert.equal(prepared.status, 409);
  assert.equal(prepared.body.error, "already_vibed");
  assert.equal(prepared.body.message, "You have already sent a vibe to @alice");
  assert.equal(prepared.body.senderWallet, "abc…xyz");
});

test("confirming a second mint for the same wallet and username returns already_vibed", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  const prepared = await prepare(store, sender.publicKey.toBase58(), "alice");
  store.rows.push({
    id: "existing1",
    targetUserId: "alice",
    targetUsername: "alice",
    senderWallet: sender.publicKey.toBase58(),
    maskedWallet: "abc…xyz",
    createdAt: new Date().toISOString(),
    claimStatus: "claimed",
    mintAddress: Keypair.generate().publicKey.toBase58(),
  });
  const gateway = chain();
  const result = await confirmVibeRequest(
    {
      vibeId: prepared.body.vibeId,
      signedTransaction: signAsSender(String(prepared.body.transaction), sender),
      blockhash: prepared.body.blockhash,
      lastValidBlockHeight: prepared.body.lastValidBlockHeight,
    },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      isMainnet: false,
      store,
      chain: gateway,
      poll: { maxAttempts: 1, delayMs: 0 },
    }
  );
  assert.equal(result.status, 409);
  assert.equal(result.body.error, "already_vibed");
  assert.equal(result.body.message, "You have already sent a vibe to @alice");
  assert.equal(gateway.sends, 0);
  assert.equal(store.rows.length, 1);
});

test("expired blockhash is rejected", async () => {
  const sender = Keypair.generate();
  const store = createStore("service_role");
  const prepared = await prepare(store, sender.publicKey.toBase58(), "dave");
  const gateway = chain(BLOCK_HEIGHT + 1);
  const result = await confirmVibeRequest(
    {
      vibeId: prepared.body.vibeId,
      signedTransaction: signAsSender(String(prepared.body.transaction), sender),
      blockhash: prepared.body.blockhash,
      lastValidBlockHeight: prepared.body.lastValidBlockHeight,
    },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      isMainnet: false,
      store,
      chain: gateway,
      poll: { maxAttempts: 1, delayMs: 0 },
    }
  );
  assert.equal(result.status, 400);
  assert.equal(result.body.error, "expired");
  assert.equal(gateway.sends, 0);
  assert.equal(store.rows.length, 0);
});

test("anon role cannot insert and the flow reports the RLS error", async () => {
  const sender = Keypair.generate();
  const store = createStore("anon");
  const prepared = await prepare(store, sender.publicKey.toBase58(), "erin");
  assert.equal(prepared.status, 200);
  const gateway = chain();
  const result = await confirmVibeRequest(
    {
      vibeId: prepared.body.vibeId,
      signedTransaction: signAsSender(String(prepared.body.transaction), sender),
      blockhash: prepared.body.blockhash,
      lastValidBlockHeight: prepared.body.lastValidBlockHeight,
    },
    {
      baseUrl: "https://solana-vibes-seeker.vercel.app",
      binding: BINDING,
      isMainnet: false,
      store,
      chain: gateway,
      poll: { maxAttempts: 1, delayMs: 0 },
    }
  );
  assert.equal(result.status, 500);
  assert.match(String(result.body.error), /row-level security policy for table "vibes"/);
  assert.equal(store.rows.length, 0);
});
