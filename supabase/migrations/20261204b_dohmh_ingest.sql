-- Bulk-ingest helpers for the DOHMH venue mirror. Callers pass Socrata JSON
-- pages verbatim; the functions normalize. Service-role only (the nightly
-- /api/cron/dohmh-sync route), never anon.

-- Venue identity/location rows: Socrata grouped query
-- ($select=camis,dba,cuisine_description,boro,building,street,zipcode,phone,latitude,longitude,max(inspection_date) as last_inspection)
create or replace function public.dohmh_ingest_venues(rows jsonb, run_at timestamptz)
returns integer
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  with src as (
    select distinct on (r->>'camis')
      r->>'camis' as camis,
      nullif(trim(r->>'dba'), '') as dba_raw,
      nullif(r->>'cuisine_description', '') as cuisine,
      nullif(r->>'boro', '') as boro,
      nullif(trim(r->>'building'), '') as building,
      nullif(trim(r->>'street'), '') as street,
      nullif(r->>'zipcode', '') as zipcode,
      nullif(r->>'phone', '') as phone,
      (r->>'latitude')::double precision as lat,
      (r->>'longitude')::double precision as lng,
      (r->>'last_inspection')::date as last_inspection
    from jsonb_array_elements(rows) r
    where r->>'camis' is not null
      and nullif(r->>'latitude', '') is not null
      and (r->>'latitude')::double precision <> 0
      and nullif(trim(r->>'dba'), '') is not null
    order by r->>'camis', (r->>'last_inspection') desc nulls last
  )
  insert into dohmh_venues as v (camis, dba, cuisine, boro, building, street, zipcode, phone, lat, lng, last_inspection, synced_at)
  select camis, dba_raw, cuisine, boro, building, street, zipcode, phone, lat, lng, last_inspection, run_at from src
  on conflict (camis) do update set
    dba = excluded.dba, cuisine = excluded.cuisine, boro = excluded.boro,
    building = excluded.building, street = excluded.street, zipcode = excluded.zipcode,
    phone = excluded.phone, lat = excluded.lat, lng = excluded.lng,
    last_inspection = excluded.last_inspection, synced_at = excluded.synced_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- Grade rows: Socrata grouped query ($select=camis,grade,grade_date). Pages may
-- split one venue's history, so only a NEWER grade_date overwrites.
create or replace function public.dohmh_ingest_grades(rows jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare n integer;
begin
  with src as (
    select distinct on (r->>'camis')
      r->>'camis' as camis, r->>'grade' as grade, (r->>'grade_date')::date as grade_date
    from jsonb_array_elements(rows) r
    where r->>'camis' is not null and r->>'grade' is not null and r->>'grade_date' is not null
    order by r->>'camis', (r->>'grade_date')::date desc,
      -- same-day tie: prefer a final letter over pending codes
      case r->>'grade' when 'A' then 0 when 'B' then 1 when 'C' then 2 else 3 end
  )
  update dohmh_venues v set grade = src.grade, grade_date = src.grade_date
  from src
  where v.camis = src.camis and (v.grade_date is null or src.grade_date >= v.grade_date);
  get diagnostics n = row_count;
  return n;
end $$;

-- Remove venues that vanished from the dataset (DOHMH drops closed venues),
-- but ONLY if this run saw a plausible full dataset — a partial fetch must
-- never wipe the mirror.
create or replace function public.dohmh_prune(run_at timestamptz, min_fresh integer default 25000)
returns integer
language plpgsql security definer set search_path = public
as $$
declare fresh integer; n integer;
begin
  select count(*) into fresh from dohmh_venues where synced_at >= run_at;
  if fresh < min_fresh then
    raise exception 'dohmh_prune refused: only % fresh venues (< %)', fresh, min_fresh;
  end if;
  delete from dohmh_venues where synced_at < run_at;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.dohmh_ingest_venues(jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.dohmh_ingest_grades(jsonb) from public, anon, authenticated;
revoke all on function public.dohmh_prune(timestamptz, integer) from public, anon, authenticated;
grant execute on function public.dohmh_ingest_venues(jsonb, timestamptz) to service_role;
grant execute on function public.dohmh_ingest_grades(jsonb) to service_role;
grant execute on function public.dohmh_prune(timestamptz, integer) to service_role;
