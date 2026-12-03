# Replacing the vibe authority key

Do this only when rotating `VIBE_AUTHORITY_SECRET`. Do not generate the key in the repo or paste it into git, chat, or a non-sensitive env var. The code reads whatever keypair is in that variable. It does not embed a public key, so a fresh key needs no code change and no APK change.

The authority wallet owns vibes until they are claimed. Replacing the key without moving those NFTs strands every unclaimed vibe.

## Order

1. Deploy nothing yet. Create a new keypair on a trusted machine (`solana-keygen new`). Keep the old key until claims against it are finished or moved.
2. Derive the new public key with `backend/scripts/get-authority-public-key.ts`. That script prints the public key only.
3. Move unclaimed vibes from the old vault address to the new one, or wait until the outstanding set is claimed. A claim transaction is signed by the key that currently owns the asset. Updating `VIBE_AUTHORITY_SECRET` alone does not transfer Metaplex Core assets.
4. Move any SOL sitting on the old authority wallet to the treasury or the new authority. The mint and claim fees go to `TREASURY_WALLET`, not to the authority, so the authority balance should be small. Confirm on an explorer before and after.
5. In Vercel, on `solana-vibes-seeker`, add the new secret as `VIBE_AUTHORITY_SECRET` with type **Sensitive**, for Production (and Preview if previews should mint). Remove the old non-sensitive value in the same change. Do not leave both.
6. Redeploy production so the new value is loaded. Preview deploys do not change production.
7. Mint one vibe to a test username and claim it. Confirm the NFT moves from the new vault to the claimer.
8. After that mint works, the old secret can be deleted from Vercel. Keep an offline copy until you are sure no unclaimed asset still names the old owner.

`VIBE_PREPARE_TOKEN_SECRET`, when set, is independent of this key. When it is unset, prepare tokens are derived from `VIBE_AUTHORITY_SECRET`, so rotating the authority invalidates prepared transactions that have not been confirmed yet. That is safe: the app will prepare again.

## Android release keystore

`android/app/build.gradle` no longer contains the release store password. Release builds read `SOLANA_VIBES_RELEASE_STORE_PASSWORD` and `SOLANA_VIBES_RELEASE_KEY_PASSWORD` from the environment or from `android/app/keystore.properties` (gitignored).

Keep the existing `solana-vibes-release.keystore` and its key alias `solana-vibes` for dApp Store updates. A new keystore would be a different signing key, and updates would not install over the published app. Changing the password is separate from changing the key, and is not required for this fix. The password that was previously committed should be treated as known; the keystore file itself was not in git.
