import assert from "node:assert/strict";
import test from "node:test";
import { Keypair, SystemProgram, Transaction, VersionedTransaction } from "@solana/web3.js";
import { assessClaimTransaction } from "./claim-verify";

function claimTransaction(signAuthority: boolean) {
  const claimer = Keypair.generate();
  const authority = Keypair.generate();
  const mint = Keypair.generate();
  const tx = new Transaction({
    feePayer: claimer.publicKey,
    recentBlockhash: Keypair.generate().publicKey.toBase58(),
  });
  tx.add(
    SystemProgram.transfer({
      fromPubkey: authority.publicKey,
      toPubkey: mint.publicKey,
      lamports: 0,
    })
  );
  const versioned = new VersionedTransaction(tx.compileMessage());
  versioned.sign(signAuthority ? [claimer, authority] : [claimer]);
  return { versioned, claimer, authority, mint };
}

test("claim transaction must be signed by the claimer and the vault", () => {
  const good = claimTransaction(true);
  const ok = assessClaimTransaction(good.versioned, {
    mint: good.mint.publicKey.toBase58(),
    claimer: good.claimer.publicKey.toBase58(),
    authority: good.authority.publicKey.toBase58(),
  });
  assert.equal(ok.ok, true);

  const bad = claimTransaction(false);
  const rejected = assessClaimTransaction(bad.versioned, {
    mint: bad.mint.publicKey.toBase58(),
    claimer: bad.claimer.publicKey.toBase58(),
    authority: bad.authority.publicKey.toBase58(),
  });
  assert.equal(rejected.ok, false);

  const wrongMint = assessClaimTransaction(good.versioned, {
    mint: Keypair.generate().publicKey.toBase58(),
    claimer: good.claimer.publicKey.toBase58(),
    authority: good.authority.publicKey.toBase58(),
  });
  assert.equal(wrongMint.ok, false);
});
