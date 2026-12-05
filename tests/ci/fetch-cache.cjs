/* CI-only fetch cache for public-data APIs (NYC Open Data / Socrata, CDC,
 * Census, AirNow, Citi Bike, DOHMH).
 *
 * Loaded with NODE_OPTIONS="--require <this file>" into `next build` and the
 * `next start` server that Playwright drives. Never loaded in production.
 *
 * Why: e2e tests render pages and API routes that call these feeds live.
 * Outages (Socrata 503s/timeouts) made unrelated PRs fail, and two fetches of
 * the same feed minutes apart could disagree (e.g. homepage vs /air-quality
 * AQI). With this cache, every successful GET response is saved to
 * FETCH_CACHE_DIR, and CI persists that directory between runs.
 *
 * FETCH_CACHE_MODE:
 *   replay  - cached response first (deterministic, no network); live only on
 *             a miss, and a successful miss is saved.
 *   refresh - live first; a successful response overwrites the cache; any
 *             failure (non-2xx, timeout, network) is answered from the cache
 *             when an entry exists.
 */
"use strict";
/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS preload for node --require */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const DIR = process.env.FETCH_CACHE_DIR;
const MODE = process.env.FETCH_CACHE_MODE === "refresh" ? "refresh" : "replay";
const HOSTS =
  /(^|\.)(data\.cityofnewyork\.us|data\.ny\.gov|health\.data\.ny\.gov|data\.cdc\.gov|api\.census\.gov|airnowapi\.org|gbfs\.citibikenyc\.com|a816-dohbesp\.nyc\.gov)$/;
// Query params that carry credentials: dropped from the cache key.
const SECRET_PARAMS = /^(api_key|apikey|key|token|\$\$app_token)$/i;

function cacheKey(rawUrl) {
  const u = new URL(rawUrl);
  for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  return crypto.createHash("sha256").update(u.toString()).digest("hex").slice(0, 32);
}

function cacheable(url, init) {
  if (!DIR) return false;
  const method = (init && init.method) || "GET";
  if (method.toUpperCase() !== "GET") return false;
  try {
    return HOSTS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

function read(key) {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, `${key}.json`), "utf8"));
  } catch {
    return null;
  }
}

function write(key, url, status, contentType, body) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, `${key}.json`);
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    const u = new URL(url);
    for (const k of [...u.searchParams.keys()]) if (SECRET_PARAMS.test(k)) u.searchParams.delete(k);
    fs.writeFileSync(tmp, JSON.stringify({ url: u.toString(), status, contentType, body, savedAt: new Date().toISOString() }));
    fs.renameSync(tmp, file);
  } catch (e) {
    console.warn(`[fetch-cache] write failed: ${e && e.message}`);
  }
}

function toResponse(entry) {
  return new Response(entry.body, {
    status: entry.status,
    headers: { "content-type": entry.contentType || "application/json", "x-fetch-cache": "hit" },
  });
}

const stats = { hit: 0, saved: 0, fallback: 0, miss: 0 };
let lastReport = 0;
function report() {
  const now = Date.now();
  if (now - lastReport < 10_000) return;
  lastReport = now;
  console.log(`[fetch-cache] mode=${MODE} pid=${process.pid} hit=${stats.hit} saved=${stats.saved} fallback=${stats.fallback} miss=${stats.miss}`);
}

function install() {
  const original = globalThis.fetch;
  if (!DIR || typeof original !== "function" || original.__fetchCache) return;

  async function live(url, init, key) {
    const res = await original(url, init);
    if (res.ok) {
      const body = await res.text();
      write(key, url, res.status, res.headers.get("content-type"), body);
      stats.saved++;
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    return res;
  }

  const wrapped = async function fetchWithCache(input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input && input.url;
    const effInit = init || (typeof input === "object" && !(input instanceof URL) ? { method: input.method } : undefined);
    if (!url || !cacheable(url, effInit)) return original(input, init);
    const key = cacheKey(url);
    const cached = read(key);
    report();

    if (MODE === "replay" && cached) {
      stats.hit++;
      return toResponse(cached);
    }
    try {
      const res = await live(input, init, key);
      if (res.ok || !cached) {
        if (!res.ok) stats.miss++;
        return res;
      }
      stats.fallback++;
      return toResponse(cached);
    } catch (err) {
      if (process.env.FETCH_CACHE_DEBUG) console.log(`[fetch-cache] live failed ${key} ${url}`);
      if (cached) {
        stats.fallback++;
        return toResponse(cached);
      }
      stats.miss++;
      throw err;
    }
  };
  wrapped.__fetchCache = true;
  globalThis.fetch = wrapped;
}

install();
module.exports = { cacheKey };
