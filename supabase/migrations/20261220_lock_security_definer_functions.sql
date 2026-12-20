-- Dec 20 2026: these SECURITY DEFINER functions were callable by anyone with
-- the public key (anon) or any signed-in user. Only the server calls them,
-- with the secret key (service_role), so close them to everyone else.
-- Applied to production on Dec 20 2026; this file keeps the repo in sync.
revoke execute on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke execute on function public.increment_places_calls(text) from public, anon, authenticated;
revoke execute on function public.increment_places_hits(text) from public, anon, authenticated;
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;
grant execute on function public.increment_places_calls(text) to service_role;
grant execute on function public.increment_places_hits(text) to service_role;
grant execute on function public.rls_auto_enable() to service_role;
