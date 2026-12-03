# Android APK contract for sending a vibe

The published app does not talk to Supabase. Send goes through `src/hooks/useVibeApi.ts`, used by `MainScreen` (the screen in `RootNavigator`). `SendVibeScreen` is not mounted.

No new APK is required. Prepare still does not need a stored row for any field the app reads, and confirm still receives the same body the app already posts.

## POST /api/vibe/prepare

Request JSON:

- `targetUsername` (string, with or without `@`)
- `senderWallet` (base58)

Success `200`:

- `vibeId` (string)
- `transaction` (base64, partially signed)
- `blockhash` (string)
- `lastValidBlockHeight` (number)
- `mintAddress`, `feeLamports`, `feeSol` are also returned. The hook does not read them.

The hook deserializes `transaction` and returns `vibeId`, `transaction`, `blockhash`, `lastValidBlockHeight`.

Duplicate `409`:

- `error`: `already_vibed`
- `message`: `You have already sent a vibe to @<username>`
- `senderWallet`: masked wallet (the app displays `message`)

Other prepare errors use `error` as a string. The app shows that string.

## POST /api/vibe/confirm

Request JSON, exactly the values from prepare plus the signed transaction:

- `vibeId`
- `signedTransaction` (base64)
- `blockhash`
- `lastValidBlockHeight`

Success `200`:

- `success`: true
- `vibeId`
- `vibeUrl` (MainScreen copies and shares this)
- `mintAddress`
- `signature`

`MainScreen` reads `vibeId`, `vibeUrl`, and `mintAddress`.

Metadata failure `500`:

- `error`: `metadata_upload_failed`
- `vibeId`
- `mintAddress`
- `message`

The hook sets `err.code` from `error` and `err.vibeId` from `vibeId`. MainScreen then calls `POST /api/vibe/complete-metadata` with `{ vibeId }`.

## What stayed server-side

Prepare no longer inserts. The prepare details are in a memo inside `transaction`. The app signs that transaction and posts it back, which is the same sequence it already uses. Confirm checks the memo, the fee-payer signature, and the chain result, then inserts.

`409` responses:

- `already_vibed` when this wallet already has a vibe for that username (same shape as prepare).
- `replay` when the same mint is submitted again. The app shows `message`. It does not need a new code path.

## Other calls the app makes

These are unchanged:

- `POST /api/vibe/complete-metadata` `{ vibeId }`
- `GET /api/vibe/:id`
- `POST /api/vibe/claim/prepare` and `POST /api/vibe/claim/confirm`
- `GET /api/vibe/pending/by-username?username=`
- `GET /api/leaderboard?view=`
- `GET /api/auth/x` and `GET /api/auth/x/me`

The claim page in the browser now uses `/api/rpc`. The Android app uses the public cluster RPC from `ConnectionProvider`, not a Helius URL.
