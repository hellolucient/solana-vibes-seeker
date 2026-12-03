# Review response

Draft branch `cursor/vibe-secure-insert-51c6`. Nothing here has been merged, applied to Supabase, or deployed to production.

Deploying this code does not move NFTs, rotate keys, or change the vault. Unclaimed vibes stay where they are.

## 1. Transaction recovery

Confirm now inserts the vibe row after the signature checks and before the transaction is broadcast. The unique index is what stops a second mint. If the broadcast is rejected and the mint account does not exist, that reservation is deleted so the sender can try again. They have not paid for a mint.

If the transaction is accepted and confirmation times out, the row stays. Confirm returns `metadata_upload_failed` with the same `vibeId` the installed app already uses for its Retry button. Retry calls `POST /api/vibe/complete-metadata`. That route does not submit another mint. It looks up the mint account and, once the account exists, finishes the image. Repeating confirm with the same signed transaction resubmits those same bytes. Solana treats that signature as already processed, so the user is not charged for a second mint.

If the database insert fails before broadcast, nothing is sent.

## 2. Duplicate prevention

Usernames are stored in lowercase. `@Alice` and `alice` are the same slot. Two overlapping confirms for that slot: one insert wins, the other gets `409 already_vibed` and does not broadcast.

That only holds if production has the unique index from `backend/supabase/migrations/20250224_vibe_index_and_counters.sql`:

```sql
vibes_sender_target_unique on (sender_wallet, lower(target_username))
```

This repo cannot see the live database. Trent needs to run `backend/supabase/inspect-readonly.sql` and confirm that index is present before deploy. If it is missing, add only that index before going live. Do not disable RLS.

Vibe numbers can still duplicate. The old `count + 1` path, and the `max(vibe_number) + 1` fallback, both race. The number is a label on the image, not the thing that prevents a second payment. `next_vibe_number()` in the proposed SQL uses a sequence. Until that function exists, the server falls back and duplicates remain possible.

## 3. RPC abuse protection

`/api/rpc` still has a method allow-list and a 60 request/minute cap per IP. The cap is stored in Postgres when `consume_rate_limit` exists, and in process memory until then. Memory caps do not add up across Vercel instances. Do not buy another vendor for this.

Required in the Helius dashboard, not in code:

- Put the key only in `SOLANA_RPC_URL` (Sensitive). Delete `NEXT_PUBLIC_SOLANA_RPC` after that.
- Turn on a credit alert.
- Restrict the key to the methods the app uses (the allow-list in `backend/lib/solana/rpc-allowlist.ts` is the list).
- Rotate the key if it was ever in a public env var. The published APK does not contain it.

The same limiter covers prepare, confirm, claim prepare, claim confirm, complete-metadata, the leaderboard, and X user search. Prepare is 10/minute/IP. Confirm is 10. Claim routes are 20. Search is 20. Leaderboard and RPC are 60.

## 4. Privileged credentials

`SUPABASE_SECRET_KEY` bypasses RLS. It is used only on the server. Routes that write with it:

- Prepare reads and may delete an expired unconfirmed reservation. It does not insert.
- Confirm inserts only after the fee-payer signature, the mint signature, and the instruction fingerprint match.
- Complete-metadata updates image fields for an existing mint. It does not mint again.
- Claim prepare still accepts the X username the installed app sends in the body. Changing that would need a new APK. The claim transaction itself is signed by the vault.
- Claim confirm now checks that the vault signed, the claimer signed as fee payer, and the mint is in the transaction. It marks the row claimed only after the chain confirms. A timeout does not mark it claimed. The same claimer retrying does not send a second claim if the row is already claimed.

`VIBE_AUTHORITY_SECRET` signs mint asset keys and claim transfers. It is not the database admin. `IRYS_WALLET_SECRET` pays for uploads only after a mint exists. Preview cannot call these paths unless it is an explicit devnet opt-in (point 11).

## 5. Prepare token secret

`VIBE_PREPARE_TOKEN_SECRET` is required and is no longer derived from the authority wallet. Prepare and confirm throw if it is missing or shorter than 16 characters.

Generate it on your machine:

```bash
openssl rand -base64 32
```

Put that value in Vercel as a Sensitive variable named `VIBE_PREPARE_TOKEN_SECRET` on Production only. Do not put it on Preview. Do not commit it.

## 6. Wallet authority during this deploy

This deploy does not read a new key and does not transfer assets. Every unclaimed NFT stays in the current vault for as long as `VIBE_AUTHORITY_SECRET` is left unchanged.

Rotation is optional and later. Before any rotation:

1. Run `backend/scripts/get-authority-public-key.ts` and write down the current public key.
2. On an explorer, list NFTs owned by that address and its SOL balance.
3. Do not change the env var until those assets are claimed or you have moved them with the current key.
4. Create the new keypair locally. Do not paste it into git or chat.
5. Move assets, then set the new value as Sensitive, then redeploy.
6. Mint and claim one test vibe.

`docs/AUTHORITY_KEY_ROTATION.md` has the same order.

## 7. Supabase, read-only

This agent cannot read the production database. Decrypting Vercel env vars was not available, and no SQL was run.

Trent should run `backend/supabase/inspect-readonly.sql` in the Supabase SQL editor and keep the output. It lists RLS flags, indexes, policies, function privileges, the `vibes` columns, duplicate numbers, and duplicate wallet/username pairs.

Do not run `backend/supabase/proposed-rls-not-applied.sql` until the new server is the one serving production, and only after the inspection. The parts that matter before launch are the unique index (required if it is missing) and, if you want unique numbers, `next_vibe_number()`. The rate-limit function is recommended. Revoking anon writes is optional hardening after the new server is live.

## 8. Android keystore

`git rev-list --all --objects` on this repo, all branches, contains no `.keystore`, `.jks`, or `.p12` blob. The only match is `android/app/keystore.properties.example`, which has empty password fields.

`hellolucient/solana-vibes` (branches `main`, `seeker-twa`, `v1.0`) also has no keystore blob. That repo does have hardcoded store and key passwords in old copies of `android/app/build.gradle` and `cursor-rules/twa-deployment-rules.md`. They are different strings from the seeker release password. The keystore file itself was not in that git history either.

The seeker release password is still in git history (`android/app/build.gradle` and `docs/CLAIM_URL_OPEN_IN_BROWSER.md` on `main`). Deleting it on this branch does not erase those commits.

Change the password, not the key. `keytool -storepasswd` and `keytool -keypasswd` keep the same key pair and certificate, so the published APK and future updates still verify. A new keystore would be a different signing identity and updates would not install over the store build. Do this when convenient. The leaked password cannot sign anything unless the keystore file also leaks.

## 9. Dependencies and tests

Next.js is `14.2.35`, the last 14.2 release. That is the patched release for CVE-2025-29927 and the December 2025 RSC advisories on the 14.x line. There is no newer 14.2. Current npm marks `next` up through 16.x preview as affected by later advisories that were fixed on 15 and 16 only. This app has no `middleware.ts`, sets `images.unoptimized`, and does not take Server Actions from the public. Those later issues are a poor fit for a forced Next 16 upgrade. React stays on 18.3.1.

`npm audit` still reports high and critical issues in transitive wallet-adapter, `ws`, `protobufjs`, and `sharp` packages. `npm audit fix` without `--force` was tried earlier and reverted because it broke the production typecheck. They are not fixed by a safe bump inside this app's direct dependencies.

`npx next build` typechecks the project. `npm run lint` runs ESLint (`backend/.eslintrc.json`, `root: true`, so it does not use the React Native config). It exits 0. Two existing warnings remain: a custom font in `app/layout.tsx`, and an `<img>` on the claim page. The production build still skips lint so those warnings cannot block a deploy.

Tests, all local, no mainnet and no production database:

- APK prepare/confirm shapes, one insert
- bad signature, tampered bytes, wrong username
- `already_vibed` for an existing pair and for a second mint
- expired blockhash
- anon insert rejected with the RLS error, and nothing is broadcast
- case variants
- two concurrent confirms, one broadcast
- timeout keeps one row and the retry resubmits the same bytes
- database error before broadcast does not send
- oversized transaction is rejected
- claim signature and mint checks
- in-memory rate limit window

## 10. Published APK

No client change. Prepare and confirm bodies are unchanged. Success still returns `vibeId`, `vibeUrl`, and `mintAddress`. `metadata_upload_failed` still carries `vibeId`, which is what Retry uses. `already_vibed` is still 409 with `error` and `message`. Claim prepare and claim confirm success fields are unchanged. X login URLs are unchanged. Transaction serialization is still a versioned transaction, asset-signed or vault-signed, for the wallet to co-sign. Usernames are stored lowercase; claim already compared usernames case-insensitively.

## 11. Preview

Preview returns 403 `preview_blocked` for prepare, confirm, claim, and complete-metadata. Copying production keys onto Preview does not turn that off.

The only opt-in is `ALLOW_PREVIEW_PRIVILEGED_OPS=true` together with `SOLANA_CLUSTER=devnet`, and a Supabase URL that is not production. Do not set that opt-in. Do not add `SUPABASE_SECRET_KEY`, `VIBE_AUTHORITY_SECRET`, `VIBE_PREPARE_TOKEN_SECRET`, `IRYS_WALLET_SECRET`, or the mainnet `SOLANA_RPC_URL` to Preview.

## 12. What Trent does

### Required before production

1. Run `backend/supabase/inspect-readonly.sql`. Confirm `vibes_sender_target_unique` exists. If it does not, create that index only.
2. Generate `VIBE_PREPARE_TOKEN_SECRET` with `openssl rand -base64 32`. Set it Sensitive on Production only.
3. Set `SUPABASE_SECRET_KEY` Sensitive on Production only. Leave RLS enabled.
4. Set `SOLANA_RPC_URL` Sensitive on Production only, same cluster as today. Set `SOLANA_CLUSTER=mainnet-beta` if that is the live cluster.
5. In Helius, alert on credits and restrict methods. Rotate the key if it was in `NEXT_PUBLIC_SOLANA_RPC`.
6. Merge this PR. The production deploy loads the new variables. Do not promote the current preview.
7. From the installed app, send one vibe to a test username, then send a second to the same name. Expect success, then `already_vibed`.
8. Delete `NEXT_PUBLIC_SOLANA_RPC` and redeploy.

### Optional

- Apply `next_vibe_number()` and `consume_rate_limit` from `backend/supabase/proposed-rls-not-applied.sql` after the new server is live.
- Revoke anon write grants in that file after the new server is live.
- Change the release keystore password with `keytool -storepasswd` and `keytool -keypasswd`. Keep the same keystore file and alias `solana-vibes`.
- Rotate `VIBE_AUTHORITY_SECRET` only with the checklist in point 6. Not part of this deploy.
- Delete unused `X_CLIENT_ID`, `X_CLIENT_SECRET`, and `X_REDIRECT_URI`.
- Mark existing secret env vars Sensitive in Vercel when you next edit them.

### Rollback and on-chain recovery

Do not delete `vibes` rows to roll back.

If the new server is bad before anyone has a confirmed mint, redeploy the previous production deployment (commit `78d9f5d`). New sends will 500 again while RLS stays on. Leave the new env vars in place. The old build ignores them. Do not turn RLS off.

If any mint has already confirmed:

1. Query `select id, sender_wallet, target_username, mint_address, metadata_uri, image_uri, claim_status from vibes where mint_address is not null and (metadata_uri is null or image_uri is null);`
2. Those rows are paid mints. The old server deletes pending rows with no metadata after 10 minutes. Do not roll back until those rows have `metadata_uri` and `image_uri`, or accept that rollback can drop the database record of a paid NFT.
3. `complete-metadata` on the new server fills the image without a second mint. Prefer that over rollback.
4. Claims against rows that already have a mint keep working on either server as long as the row is not deleted. The NFT is still in the vault until claim.
5. A rolled-back server cannot safely retry a timed-out mint that already landed. The user would be charged again if a new mint were built. Leave the reservation row in place.

## Decisions for Trent

- Run the inspection SQL and confirm the unique index before merge.
- Generate `VIBE_PREPARE_TOKEN_SECRET` and set the production secrets. Do not copy them to Preview.
- Choose whether unique vibe numbers are worth applying `next_vibe_number()` before or just after launch. Duplicates are labels, not double charges.
- Change the keystore password when convenient. Do not make a new keystore.
