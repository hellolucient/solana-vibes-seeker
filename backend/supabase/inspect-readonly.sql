-- Read-only inspection. Run in the Supabase SQL editor. Do not change policies here.
-- Paste the results back. No secrets are in these rows.

select c.relname as table_name,
       c.relrowsecurity as rls_enabled,
       c.relforcerowsecurity as rls_forced
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind = 'r'
  and c.relname in ('vibes', 'recipient_vibe_counters', 'username_check_counts', 'api_rate_buckets')
order by c.relname;

select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and tablename in ('vibes', 'recipient_vibe_counters')
order by tablename, indexname;

select policyname, tablename, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('vibes', 'recipient_vibe_counters', 'username_check_counts')
order by tablename, policyname;

select p.proname,
       pg_get_function_identity_arguments(p.oid) as args,
       p.prosecdef as security_definer,
       p.proacl::text as privileges
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'get_next_recipient_vibe_index',
    'next_vibe_number',
    'consume_rate_limit'
  );

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'vibes'
order by ordinal_position;

-- Duplicate numbers and case variants already stored. Read-only.
select vibe_number, count(*)
from public.vibes
where vibe_number is not null
group by vibe_number
having count(*) > 1
order by vibe_number;

select sender_wallet, lower(target_username) as username, count(*)
from public.vibes
group by sender_wallet, lower(target_username)
having count(*) > 1;
