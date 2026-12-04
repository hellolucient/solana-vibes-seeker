/**
 * Supabase client and vibe store implementation.
 * Production-ready persistent storage.
 */

import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { VibeRecord, IVibeStore } from "./types";
import { createSupabaseFetch } from "./supabase-key.mjs";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.warn("[Supabase] Missing SUPABASE_URL or SUPABASE_ANON_KEY");
}

function clientOptions(key: string) {
  return {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      fetch: createSupabaseFetch(key),
    },
  };
}

let anonClient: SupabaseClient | null = null;

/** Reads. vibes allows anonymous SELECT. Created on first use so build does not need env. */
export function getReadSupabase(): SupabaseClient {
  if (!supabaseUrl || !supabaseKey) {
    throw new Error("SUPABASE_URL and SUPABASE_ANON_KEY are required for database reads");
  }
  if (!anonClient) {
    anonClient = createClient(supabaseUrl, supabaseKey, clientOptions(supabaseKey));
  }
  return anonClient;
}

let secretClient: SupabaseClient | null = null;

/** Writes. SUPABASE_SECRET_KEY stays on the server. No fallback to the anon key. */
function supabaseWriter(): SupabaseClient {
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  if (!supabaseUrl || !secretKey) {
    throw new Error("SUPABASE_URL and SUPABASE_SECRET_KEY are required for database writes");
  }
  if (!secretClient) {
    secretClient = createClient(supabaseUrl, secretKey, clientOptions(secretKey));
  }
  return secretClient;
}

// Database row type (snake_case from Postgres)
interface VibeRow {
  id: string;
  target_user_id: string;
  target_username: string;
  sender_wallet: string;
  masked_wallet: string;
  created_at: string;
  vibe_number: number | null;
  vibe_index_for_recipient: number | null;
  mint_address: string | null;
  metadata_uri: string | null;
  image_uri: string | null;
  claim_status: string;
  claimer_wallet: string | null;
  claimed_at: string | null;
}

// Convert database row to VibeRecord
function rowToRecord(row: VibeRow): VibeRecord {
  return {
    id: row.id,
    targetUserId: row.target_user_id,
    targetUsername: row.target_username,
    senderWallet: row.sender_wallet,
    maskedWallet: row.masked_wallet,
    createdAt: row.created_at,
    vibeNumber: row.vibe_number ?? undefined,
    vibeIndexForRecipient: row.vibe_index_for_recipient ?? undefined,
    mintAddress: row.mint_address ?? undefined,
    metadataUri: row.metadata_uri ?? undefined,
    imageUri: row.image_uri ?? undefined,
    claimStatus: row.claim_status as VibeRecord["claimStatus"],
    claimerWallet: row.claimer_wallet ?? undefined,
    claimedAt: row.claimed_at ?? undefined,
  };
}

// Convert VibeRecord to database row format
function recordToRow(record: Partial<VibeRecord>): Partial<VibeRow> {
  const row: Partial<VibeRow> = {};
  
  if (record.id !== undefined) row.id = record.id;
  if (record.targetUserId !== undefined) row.target_user_id = record.targetUserId;
  if (record.targetUsername !== undefined) row.target_username = record.targetUsername;
  if (record.senderWallet !== undefined) row.sender_wallet = record.senderWallet;
  if (record.maskedWallet !== undefined) row.masked_wallet = record.maskedWallet;
  if (record.vibeNumber !== undefined) row.vibe_number = record.vibeNumber;
  if (record.vibeIndexForRecipient !== undefined) row.vibe_index_for_recipient = record.vibeIndexForRecipient;
  if (record.mintAddress !== undefined) row.mint_address = record.mintAddress;
  if (record.metadataUri !== undefined) row.metadata_uri = record.metadataUri;
  if (record.imageUri !== undefined) row.image_uri = record.imageUri;
  if (record.claimStatus !== undefined) row.claim_status = record.claimStatus;
  if (record.claimerWallet !== undefined) row.claimer_wallet = record.claimerWallet;
  if (record.claimedAt !== undefined) row.claimed_at = record.claimedAt;
  
  return row;
}

// Check if this sender has already sent a vibe to this username (one vibe per wallet per @username)
export async function getVibeBySenderAndUsername(
  senderWallet: string,
  username: string
): Promise<VibeRecord | null> {
  const normalizedUsername = username.replace(/^@/, "").toLowerCase();

  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select()
    .eq("sender_wallet", senderWallet)
    .ilike("target_username", normalizedUsername)
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[Supabase] getVibeBySenderAndUsername error:", error);
    return null;
  }

  return data ? rowToRecord(data as VibeRow) : null;
}

// Check if a username has already been vibed (any sender) — kept for backward compat / analytics
export async function getVibeByUsername(username: string): Promise<VibeRecord | null> {
  const normalizedUsername = username.replace(/^@/, "").toLowerCase();
  
  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select()
    .ilike("target_username", normalizedUsername)
    .limit(1)
    .single();

  if (error) {
    // No vibe found is expected, not an error
    if (error.code === "PGRST116") {
      return null;
    }
    console.error("[Supabase] getVibeByUsername error:", error);
    return null;
  }

  return rowToRecord(data as VibeRow);
}

/** Get all pending (unclaimed) vibes for a username, oldest first (for claim flow). */
export async function getPendingVibesByUsername(username: string): Promise<VibeRecord[]> {
  const normalizedUsername = username.replace(/^@/, "").toLowerCase();

  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select()
    .ilike("target_username", normalizedUsername)
    .eq("claim_status", "pending")
    .not("mint_address", "is", null)
    .order("created_at", { ascending: true });

  if (error) {
    console.error("[Supabase] getPendingVibesByUsername error:", error);
    return [];
  }

  return (data ?? []).map((row) => rowToRecord(row as VibeRow));
}

/** Atomically get next vibe index for a recipient (call at confirm time). */
export async function getNextRecipientVibeIndex(targetUsername: string): Promise<number> {
  const normalized = targetUsername.replace(/^@/, "").trim().toLowerCase();
  const { data, error } = await supabaseWriter().rpc("get_next_recipient_vibe_index", {
    p_username: normalized,
  });

  if (error) {
    console.error("[Supabase] get_next_recipient_vibe_index error:", error);
    throw new Error(`Failed to get next recipient vibe index: ${error.message}`);
  }

  const n = Number(data);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(`Invalid next_index from get_next_recipient_vibe_index: ${data}`);
  }
  return n;
}

// Get a pending (unclaimed) vibe for a username, if any (most recent first)
export async function getPendingVibeByUsername(username: string): Promise<VibeRecord | null> {
  const normalizedUsername = username.replace(/^@/, "").toLowerCase();

  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select()
    .ilike("target_username", normalizedUsername)
    .eq("claim_status", "pending")
    .not("mint_address", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[Supabase] getPendingVibeByUsername error:", error);
    return null;
  }

  return data ? rowToRecord(data as VibeRow) : null;
}

// Get the most recent claimed vibe for a username (for "already been vibed" + Solscan link)
export async function getClaimedVibeByUsername(username: string): Promise<VibeRecord | null> {
  const normalizedUsername = username.replace(/^@/, "").toLowerCase();

  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select()
    .ilike("target_username", normalizedUsername)
    .eq("claim_status", "claimed")
    .not("mint_address", "is", null)
    .order("claimed_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error("[Supabase] getClaimedVibeByUsername error:", error);
    return null;
  }

  return data ? rowToRecord(data as VibeRow) : null;
}

/** Get all claimed vibes for a username (for "View your vibes" list). */
export async function getClaimedVibesByUsername(username: string): Promise<VibeRecord[]> {
  const normalizedUsername = username.replace(/^@/, "").toLowerCase();

  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select()
    .ilike("target_username", normalizedUsername)
    .eq("claim_status", "claimed")
    .not("mint_address", "is", null)
    .order("claimed_at", { ascending: false, nullsFirst: false });

  if (error) {
    console.error("[Supabase] getClaimedVibesByUsername error:", error);
    return [];
  }

  return (data || []).map((row) => rowToRecord(row as VibeRow));
}

/** Minimal row for weekly leaderboard aggregation (minted only). */
export interface LeaderboardWeekRow {
  sender_wallet: string;
  masked_wallet: string;
  created_at: string;
  claim_status: string;
}

/** Minimal row for claimed leaderboard (vibes sent that have been claimed) */
export interface LeaderboardClaimedRow {
  sender_wallet: string;
  masked_wallet: string;
  claimed_at: string | null;
}

/** Minimal row for most-vibed leaderboard aggregation (by recipient username). */
export interface LeaderboardMostVibedRow {
  target_username: string;
  created_at: string;
  claim_status: string;
}

/** Fetch all minted vibes in a time range for weekly leaderboard aggregation. */
export async function getLeaderboardWeekRows(
  sinceIso: string,
  untilIso?: string
): Promise<LeaderboardWeekRow[]> {
  let query = getReadSupabase()
    .from("vibes")
    .select("sender_wallet, masked_wallet, created_at, claim_status")
    .gte("created_at", sinceIso)
    .not("mint_address", "is", null);

  if (untilIso) {
    query = query.lt("created_at", untilIso);
  }

  const { data, error } = await query.order("created_at", { ascending: false });

  if (error) {
    console.error("[Supabase] getLeaderboardWeekRows error:", error);
    return [];
  }
  return (data ?? []) as LeaderboardWeekRow[];
}

/** Fetch all claimed vibes for leaderboard aggregation (by sender). */
export async function getLeaderboardClaimedRows(): Promise<LeaderboardClaimedRow[]> {
  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select("sender_wallet, masked_wallet, claimed_at")
    .eq("claim_status", "claimed")
    .order("claimed_at", { ascending: false, nullsFirst: false });

  if (error) {
    console.error("[Supabase] getLeaderboardClaimedRows error:", error);
    return [];
  }
  return (data ?? []) as LeaderboardClaimedRow[];
}

/** Fetch all minted vibes for leaderboard aggregation by recipient username. */
export async function getLeaderboardMostVibedRows(): Promise<LeaderboardMostVibedRow[]> {
  const { data, error } = await getReadSupabase()
    .from("vibes")
    .select("target_username, created_at, claim_status")
    .not("mint_address", "is", null)
    .order("created_at", { ascending: false });

  if (error) {
    console.error("[Supabase] getLeaderboardMostVibedRows error:", error);
    return [];
  }
  return (data ?? []) as LeaderboardMostVibedRow[];
}

/**
 * Record that a @username was checked (attempt to send a vibe to that username).
 * Call this from the prepare flow. Requires table username_check_counts (username text primary key, check_count int default 0, updated_at timestamptz).
 */
export async function recordUsernameCheck(username: string): Promise<void> {
  const normalized = username.replace(/^@/, "").toLowerCase();
  if (!normalized) return;

  const { data: row, error: selectError } = await supabaseWriter()
    .from("username_check_counts")
    .select("check_count")
    .eq("username", normalized)
    .maybeSingle();

  if (selectError) {
    console.warn("[Supabase] recordUsernameCheck select failed (table may not exist):", selectError.message);
    return;
  }

  const now = new Date().toISOString();
  if (row) {
    const { error: updateError } = await supabaseWriter()
      .from("username_check_counts")
      .update({ check_count: (row as { check_count: number }).check_count + 1, updated_at: now })
      .eq("username", normalized);
    if (updateError) console.warn("[Supabase] recordUsernameCheck update failed:", updateError.message);
  } else {
    const { error: insertError } = await supabaseWriter().from("username_check_counts").insert({
      username: normalized,
      check_count: 1,
      updated_at: now,
    });
    if (insertError) console.warn("[Supabase] recordUsernameCheck insert failed:", insertError.message);
  }
}

export const vibeStore: IVibeStore = {
  async getNextVibeNumber() {
    // Get the current count of vibes to determine the next number
    const { count, error } = await getReadSupabase()
      .from("vibes")
      .select("*", { count: "exact", head: true });

    if (error) {
      console.error("[Supabase] Count error:", error);
      // Default to 1 if count fails
      return 1;
    }

    // Next vibe number is count + 1
    return (count ?? 0) + 1;
  },

  async create(vibe) {
    const row: Omit<VibeRow, "created_at"> = {
      id: vibe.id,
      target_user_id: vibe.targetUserId,
      target_username: vibe.targetUsername,
      sender_wallet: vibe.senderWallet,
      masked_wallet: vibe.maskedWallet,
      vibe_number: vibe.vibeNumber ?? null,
      vibe_index_for_recipient: null, // Set at confirm time
      mint_address: vibe.mintAddress ?? null,
      metadata_uri: vibe.metadataUri ?? null,
      image_uri: vibe.imageUri ?? null,
      claim_status: "pending",
      claimer_wallet: null,
      claimed_at: null,
    };

    const { data, error } = await supabaseWriter()
      .from("vibes")
      .insert(row)
      .select()
      .single();

    if (error) {
      console.error("[Supabase] Create error:", error);
      throw new Error(`Failed to create vibe: ${error.message}`);
    }

    return rowToRecord(data as VibeRow);
  },

  async getById(id: string) {
    const { data, error } = await getReadSupabase()
      .from("vibes")
      .select()
      .eq("id", id)
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        // No rows returned
        return null;
      }
      console.error("[Supabase] GetById error:", error);
      throw new Error(`Failed to get vibe: ${error.message}`);
    }

    return data ? rowToRecord(data as VibeRow) : null;
  },

  async update(id: string, updates: Partial<VibeRecord>) {
    const row = recordToRow(updates);

    const { data, error } = await supabaseWriter()
      .from("vibes")
      .update(row)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      if (error.code === "PGRST116") {
        return null;
      }
      console.error("[Supabase] Update error:", error);
      throw new Error(`Failed to update vibe: ${error.message}`);
    }

    return data ? rowToRecord(data as VibeRow) : null;
  },

  async delete(id: string) {
    const { error } = await supabaseWriter()
      .from("vibes")
      .delete()
      .eq("id", id);

    if (error) {
      console.error("[Supabase] Delete error:", error);
      throw new Error(`Failed to delete vibe: ${error.message}`);
    }

    console.log(`[Supabase] Deleted vibe: ${id}`);
  },
};
