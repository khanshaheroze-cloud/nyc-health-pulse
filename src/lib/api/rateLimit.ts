import { serviceClient } from "@/lib/supabase/service";

/**
 * Fixed-window rate limiter.
 *
 * Primary store is Postgres (`consume_rate_limit`, see
 * supabase/migrations/20261205_api_rate_limits.sql) so the limit holds across
 * every serverless instance. If that call fails (migration not applied,
 * Supabase down) we fall back to a per-instance in-memory counter, which is
 * weaker but still caps a single abusive client hammering a warm instance.
 */
export interface RateLimitRule {
  /** Short name, part of the bucket key (e.g. "menu-parse:min"). */
  name: string;
  windowSeconds: number;
  max: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the window that blocked the request resets. */
  retryAfter: number;
}

const memory = new Map<string, { windowStart: number; count: number }>();

function consumeMemory(key: string, rule: RateLimitRule, now: number): boolean {
  const windowStart = Math.floor(now / 1000 / rule.windowSeconds) * rule.windowSeconds;
  const entry = memory.get(key);
  if (!entry || entry.windowStart !== windowStart) {
    memory.set(key, { windowStart, count: 1 });
    if (memory.size > 5000) {
      for (const [k, v] of memory) if (v.windowStart !== windowStart) memory.delete(k);
    }
    return true;
  }
  entry.count += 1;
  return entry.count <= rule.max;
}

async function consumeOne(
  key: string,
  rule: RateLimitRule,
  now: number,
): Promise<boolean> {
  const db = serviceClient();
  if (db) {
    const { data, error } = await db.rpc("consume_rate_limit", {
      p_key: key,
      p_window_seconds: rule.windowSeconds,
      p_max: rule.max,
    });
    if (!error && typeof data === "boolean") return data;
    console.warn("rate limit store unavailable, using in-memory fallback:", error?.message);
  }
  return consumeMemory(key, rule, now);
}

/** Consume one request from every rule; blocked if any rule is exhausted. */
export async function rateLimit(
  subject: string,
  rules: RateLimitRule[],
  now: number = Date.now(),
): Promise<RateLimitResult> {
  for (const rule of rules) {
    const ok = await consumeOne(`${rule.name}:${subject}`, rule, now);
    if (!ok) {
      const elapsed = Math.floor(now / 1000) % rule.windowSeconds;
      return { allowed: false, retryAfter: rule.windowSeconds - elapsed };
    }
  }
  return { allowed: true, retryAfter: 0 };
}
