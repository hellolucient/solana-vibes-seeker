# Environment variables and deploy order

Names only. Do not put values in git.

## Required for the new server

| Name | Sensitive | Where |
| --- | --- | --- |
| `SUPABASE_URL` | No | Already set. Production, Preview, Development. |
| `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` | Yes | **New.** Production and Preview. The server refuses to start a write if both are missing. It does not fall back to `SUPABASE_ANON_KEY`. |
| `VIBE_PREPARE_TOKEN_SECRET` | Yes | Optional. When unset, prepare tokens are derived from `VIBE_AUTHORITY_SECRET`. Set a separate value before sharing the authority key with anything else. |
| `SOLANA_RPC_URL` | Yes, if the URL contains an API key | **New name for the existing RPC.** Production and Preview. |
| `SOLANA_CLUSTER` | No | Optional. `mainnet-beta` or `devnet`. Avoids reading the word "mainnet" out of a secret URL. |

`SUPABASE_ANON_KEY` can stay for now. Server routes no longer send it to Postgres. Delete it only after you are sure no script still needs it. `backend/scripts/username-check-stats.ts` still reads it.

After `SOLANA_RPC_URL` is set and a deployment has been checked, delete `NEXT_PUBLIC_SOLANA_RPC`. Leaving it set does not put it back into the claim page, but Next will inline it into any future client component that mentions that name.

## Already on the Vercel project `solana-vibes-seeker`

Present for Production, Preview, and Development. Values were not read.

Must be **Sensitive** (secret or a URL that embeds a secret):

- `VIBE_AUTHORITY_SECRET` (today this is not marked sensitive; replace it using `docs/AUTHORITY_KEY_ROTATION.md` rather than only flipping the flag, so the old value is not left in build logs)
- `SOLANA_RPC_URL` once added, if it is a keyed provider URL
- `IRYS_WALLET_SECRET`
- `SUPABASE_SECRET_KEY` / `SUPABASE_SERVICE_ROLE_KEY`
- `VIBE_PREPARE_TOKEN_SECRET`
- `CRON_SECRET`
- `BLOB_READ_WRITE_TOKEN`
- `X_CONSUMER_SECRET`
- `X_CLIENT_SECRET`
- `X_AUTH_TOKEN_SECRET` if you add it

Public or non-secret:

- `SUPABASE_URL`
- `SUPABASE_ANON_KEY` (publishable by design)
- `TREASURY_WALLET` (public key)
- `MINT_FEE_LAMPORTS`
- `CLAIM_FEE_LAMPORTS`
- `NEXT_PUBLIC_APP_URL`
- `X_CONSUMER_KEY` and `X_CLIENT_ID` (client identifiers; still better not to broadcast them)
- `X_CALLBACK_URL`
- `X_REDIRECT_URI`

Unused by the current server, safe to delete later:

- `X_CLIENT_ID`
- `X_CLIENT_SECRET`
- `X_REDIRECT_URI`

The live auth path is OAuth 1.0a via `X_CONSUMER_KEY`, `X_CONSUMER_SECRET`, and `X_CALLBACK_URL`. `X_AUTH_TOKEN_SECRET` is optional and falls back to `X_CONSUMER_SECRET`.

Code also reads, and they are not set on this Vercel project:

- `TREASURY_SECRET` (local script only)
- `AUTHORITY_WALLET` (optional public key for a local script)
- `VERCEL`, `NODE_ENV` (platform)

## Deploy order when this is approved

1. Do not merge until the secret key is ready. Do not apply `backend/supabase/proposed-rls-not-applied.sql` before the new server is the one serving traffic. The fix does not need that SQL.
2. On `solana-vibes-seeker`, add `SUPABASE_SECRET_KEY` as Sensitive for Production and Preview. Copy it from the Supabase dashboard's secret key. Do not paste it into the repo.
3. Add `SOLANA_RPC_URL` as Sensitive, same cluster the app uses now. Set `SOLANA_CLUSTER=mainnet-beta` if that is the live cluster.
4. Optionally add `VIBE_PREPARE_TOKEN_SECRET` as Sensitive.
5. Merge this branch to `main`. Vercel will deploy production from `main`. That deploy picks up the new env vars. Do not promote an old preview that was built before the vars existed.
6. Smoke test: send a vibe from the installed app to a test username. Prepare should return 200, the wallet should sign, and confirm should return `vibeUrl`. A second send to the same username returns `already_vibed`.
7. Then delete `NEXT_PUBLIC_SOLANA_RPC` and redeploy so the keyed URL cannot be inlined later.
8. Rotate the Helius key in the Helius dashboard if the old URL was ever exposed to browsers. Put the new URL only in `SOLANA_RPC_URL`. The installed APK does not contain a Helius key; it uses the public Solana cluster URL. No APK update is required for that rotation.
9. Authority key replacement is separate. Follow `docs/AUTHORITY_KEY_ROTATION.md`. Do it after sends work, not in the same step.
10. The proposed RLS SQL is optional hardening after step 6. It revokes anon writes and limits `get_next_recipient_vibe_index` to `service_role`.

## Rollback

Redeploy the previous production deployment (`dpl_6aje7Jz4KB6YTc8pb9hBZdtHiejD` at the time of this branch, commit `78d9f5d`). That build inserts as the anon key and will 500 again while RLS stays on. Rolling back does not require an APK change. Leave the new env vars in place; the old build ignores them. Do not disable RLS to make the old build work.
