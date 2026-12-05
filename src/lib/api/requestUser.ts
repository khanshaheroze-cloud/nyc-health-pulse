import { createClient as createSupabaseClient, type User } from "@supabase/supabase-js";
import { createClient as createCookieClient } from "@/lib/supabase/server";

/**
 * Resolve the signed-in Supabase user for an API request.
 *
 * - Mobile sends `Authorization: Bearer <supabase access token>`.
 * - Web sends the Supabase session cookie.
 *
 * Returns null when there is no valid session (or Supabase isn't configured).
 * The token is always verified against Supabase Auth, never just decoded.
 */
export async function getRequestUser(req: Request): Promise<User | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;

  const header = req.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";

  try {
    if (bearer) {
      const client = createSupabaseClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await client.auth.getUser(bearer);
      return error ? null : data.user;
    }
    const client = await createCookieClient();
    if (!client) return null;
    const { data, error } = await client.auth.getUser();
    return error ? null : data.user;
  } catch {
    return null;
  }
}

/** Best-effort client IP for anonymous rate limiting (Vercel sets both). */
export function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
