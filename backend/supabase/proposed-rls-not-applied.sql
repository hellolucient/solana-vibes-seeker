-- PROPOSED ONLY. Do not run this against production as part of the app fix.
-- The server writes with SUPABASE_SECRET_KEY / SUPABASE_SERVICE_ROLE_KEY, which
-- bypasses RLS. The fix works while this file stays unapplied.
-- Apply it later, after that server is deployed, if you want the dashboard to
-- match the locked-down state. Applying it before the secret-key server is
-- live will make the old anon client fail its remaining writes and RPCs.

-- Leave RLS enabled. Do not disable it.
alter table public.vibes enable row level security;
alter table public.recipient_vibe_counters enable row level security;
alter table public.username_check_counts enable row level security;

-- The anon and authenticated roles must not be able to write these tables.
-- service_role bypasses RLS, so it does not need an INSERT policy.
revoke insert, update, delete on table public.vibes from anon, authenticated;
revoke insert, update, delete on table public.recipient_vibe_counters from anon, authenticated;
revoke insert, update, delete on table public.username_check_counts from anon, authenticated;

-- Drop any existing write policies for anon/authenticated after you have
-- listed them. Policy names in the live project are not in git. Example:
--   select policyname, cmd, roles from pg_policies
--   where schemaname = 'public' and tablename = 'vibes';
-- Then DROP POLICY <name> ON public.vibes;
-- Do not add a policy like:
--   create policy vibes_insert_anon on public.vibes
--   for insert to anon, authenticated with check (true);

-- The index RPC writes recipient_vibe_counters. Only the secret key should call it.
revoke all on function public.get_next_recipient_vibe_index(text) from public;
revoke all on function public.get_next_recipient_vibe_index(text) from anon;
revoke all on function public.get_next_recipient_vibe_index(text) from authenticated;
grant execute on function public.get_next_recipient_vibe_index(text) to service_role;
