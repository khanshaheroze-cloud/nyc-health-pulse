-- pg_net was enabled to seed dohmh_venues from inside the database on Dec 4
-- 2026 (one-time). The nightly refresh runs in /api/cron/dohmh-sync instead.
create extension if not exists pg_net;
