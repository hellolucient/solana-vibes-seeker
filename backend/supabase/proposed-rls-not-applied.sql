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

-- Unique vibe numbers. count+1 and max+1 can duplicate when two confirms
-- overlap. This sequence is atomic. The server calls next_vibe_number() and
-- falls back to max+1 until this function exists.
create sequence if not exists public.vibe_number_seq;

create or replace function public.next_vibe_number()
returns bigint
language sql
security definer
set search_path = public
as $$
  select nextval('public.vibe_number_seq');
$$;

revoke all on function public.next_vibe_number() from public, anon, authenticated;
grant execute on function public.next_vibe_number() to service_role;

-- Shared rate limit for /api/rpc and the public vibe routes.
-- Without this function each serverless instance keeps its own counter.
create table if not exists public.api_rate_buckets (
  bucket text primary key,
  window_start timestamptz not null default now(),
  hits integer not null default 0
);

alter table public.api_rate_buckets enable row level security;
revoke all on table public.api_rate_buckets from anon, authenticated;

create or replace function public.consume_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed boolean;
begin
  insert into public.api_rate_buckets as b (bucket, window_start, hits)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
    set hits = case
          when b.window_start <= now() - make_interval(secs => p_window_seconds) then 1
          else b.hits + 1
        end,
        window_start = case
          when b.window_start <= now() - make_interval(secs => p_window_seconds) then now()
          else b.window_start
        end
  returning hits <= p_limit into allowed;
  return allowed;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
