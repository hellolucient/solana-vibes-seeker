/**
 * Preview deployments must not mint, claim, or write the production database.
 * Production env vars must not be copied onto Preview. This guard still
 * refuses those operations if they are copied by mistake.
 *
 * A preview may opt in only for an isolated devnet: set
 * ALLOW_PREVIEW_PRIVILEGED_OPS=true and SOLANA_CLUSTER=devnet, and point
 * SUPABASE_URL at a non-production project.
 */

export function previewPrivilegedBlock(): { status: number; body: Record<string, unknown> } | null {
  if (process.env.VERCEL_ENV !== "preview") return null;
  const allowed = process.env.ALLOW_PREVIEW_PRIVILEGED_OPS === "true";
  const devnet = (process.env.SOLANA_CLUSTER || "").toLowerCase() === "devnet";
  if (allowed && devnet) return null;
  return {
    status: 403,
    body: {
      error: "preview_blocked",
      message:
        "Preview deployments cannot mint, claim, or write vibes. Do not copy production keys onto Preview.",
    },
  };
}
