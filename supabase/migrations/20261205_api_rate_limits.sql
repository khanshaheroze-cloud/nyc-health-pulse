-- Fixed-window rate limit buckets for paid API routes (e.g. /api/menu/parse,
-- which calls Claude). Used by src/lib/api/rateLimit.ts.
-- Run in the Supabase SQL editor (or `supabase db push`).

create table if not exists public.api_rate_limits (
  key          text        not null,
  window_start timestamptz not null,
  count        integer     not null default 0,
  primary key (key, window_start)
);

-- No direct table access from clients; only via the function below.
alter table public.api_rate_limits enable row level security;

create index if not exists api_rate_limits_window_idx
  on public.api_rate_limits (window_start);

-- Atomically count one request in the current window and report whether it
-- is within p_max. Also prunes buckets older than a day.
create or replace function public.consume_rate_limit(
  p_key text,
  p_window_seconds integer,
  p_max integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_window timestamptz :=
    to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_count integer;
begin
  insert into public.api_rate_limits (key, window_start, count)
  values (p_key, v_window, 1)
  on conflict (key, window_start)
    do update set count = api_rate_limits.count + 1
  returning count into v_count;

  if random() < 0.01 then
    delete from public.api_rate_limits where window_start < now() - interval '2 days';
  end if;

  return v_count <= p_max;
end;
$$;

revoke all on function public.consume_rate_limit(text, integer, integer) from public;
-- Same access pattern as increment_places_hits: the server's serviceClient()
-- falls back to the anon key when the service-role key isn't provisioned.
grant execute on function public.consume_rate_limit(text, integer, integer) to anon, service_role;
