-- DOHMH venue mirror (Dec 4 2026).
--
-- Why: the near-me route queried Socrata live on every request. Socrata takes
-- 4-10s per geo query and intermittently returns 503; the route treated a
-- failure as "zero restaurants", so production often showed ONE bodega at
-- Grand Central. It also capped at 800 inspection ROWS ordered by grade (not
-- distance), so dense Manhattan cells got an arbitrary, non-nearest subset.
--
-- Now: one row per venue (latest graded inspection), refreshed nightly by
-- /api/cron/dohmh-sync. Requests read `venues_near()` — nearest-first, ~ms.

create table if not exists public.dohmh_venues (
  camis            text primary key,
  dba              text not null,
  cuisine          text,
  boro             text,
  building         text,
  street           text,
  zipcode          text,
  phone            text,
  lat              double precision not null,
  lng              double precision not null,
  grade            text,          -- latest letter grade (A/B/C/N/P/Z) or null
  grade_date       date,
  last_inspection  date,
  synced_at        timestamptz not null default now()
);

create index if not exists dohmh_venues_lat_lng on public.dohmh_venues (lat, lng);
create index if not exists dohmh_venues_synced_at on public.dohmh_venues (synced_at);

alter table public.dohmh_venues enable row level security;
-- Public city data: anyone may read; only the service role writes.
drop policy if exists "dohmh_venues public read" on public.dohmh_venues;
create policy "dohmh_venues public read" on public.dohmh_venues for select using (true);

create table if not exists public.dohmh_sync_runs (
  id           bigserial primary key,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  venues       int,
  graded       int,
  deleted      int,
  ok           boolean,
  error        text
);
alter table public.dohmh_sync_runs enable row level security;
drop policy if exists "dohmh_sync_runs public read" on public.dohmh_sync_runs;
create policy "dohmh_sync_runs public read" on public.dohmh_sync_runs for select using (true);

-- Nearest venues within a radius, nearest first. Bounding-box prefilter on the
-- (lat, lng) index, then equirectangular distance (sub-meter error at city scale).
create or replace function public.venues_near(
  p_lat double precision,
  p_lng double precision,
  p_radius_m integer default 800,
  p_limit integer default 400,
  p_grades text[] default array['A','B']
)
returns table (
  camis text, dba text, cuisine text, boro text, building text, street text,
  zipcode text, phone text, lat double precision, lng double precision,
  grade text, grade_date date, last_inspection date, distance_m double precision
)
language sql stable
set search_path = public
as $$
  with box as (
    select p_radius_m / 111320.0 as dlat,
           p_radius_m / (111320.0 * cos(radians(p_lat))) as dlng
  ), cand as (
    select v.*,
           sqrt(power((v.lat - p_lat) * 111320.0, 2)
              + power((v.lng - p_lng) * 111320.0 * cos(radians(p_lat)), 2)) as distance_m
    from public.dohmh_venues v, box
    where v.lat between p_lat - box.dlat and p_lat + box.dlat
      and v.lng between p_lng - box.dlng and p_lng + box.dlng
      and (p_grades is null or v.grade = any(p_grades))
  )
  select camis, dba, cuisine, boro, building, street, zipcode, phone, lat, lng,
         grade, grade_date, last_inspection, distance_m
  from cand
  where distance_m <= p_radius_m
  order by distance_m
  limit least(greatest(p_limit, 1), 1000);
$$;

grant execute on function public.venues_near(double precision, double precision, integer, integer, text[]) to anon, authenticated, service_role;
