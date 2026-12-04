import { serviceClient } from "@/lib/supabase/service";

// DOHMH venue mirror (Dec 2026). The near-me route used to query Socrata live
// per request: 4-10s, intermittent 503s silently became "zero restaurants",
// and an 800-ROW cap ordered by grade (not distance) returned an arbitrary,
// non-nearest subset in dense Manhattan. Venues now live in Supabase
// (`dohmh_venues`, one row per venue, nightly refresh) and are read
// nearest-first through the `venues_near` RPC.

const SOCRATA = "https://data.cityofnewyork.us/resource/43nn-pn8j.json";

/** Row shape the near-me ranking pipeline consumes (mirrors the old Socrata row). */
export interface VenueRow {
  camis: string;
  dba: string;
  cuisine_description: string;
  grade: string;
  building: string;
  street: string;
  boro: string;
  latitude: string;
  longitude: string;
  inspection_date: string;
  /** meters from the query point (mirror path only) */
  distance_m?: number;
}

export type VenueSource = "mirror" | "socrata";

export interface VenuesNearResult {
  rows: VenueRow[];
  source: VenueSource;
}

interface MirrorRow {
  camis: string; dba: string; cuisine: string | null; boro: string | null;
  building: string | null; street: string | null; lat: number; lng: number;
  grade: string | null; grade_date: string | null; last_inspection: string | null;
  distance_m: number;
}

/**
 * Nearest graded (A/B) venues within `radiusM` of the TRUE query point,
 * nearest first. Mirror first; live Socrata only as a fallback. Throws when
 * both fail — callers must surface an error, never render "nothing nearby".
 */
export async function venuesNear(lat: number, lng: number, radiusM: number, limit = 400): Promise<VenuesNearResult> {
  const sb = serviceClient();
  if (sb) {
    const { data, error } = await sb.rpc("venues_near", {
      p_lat: lat, p_lng: lng, p_radius_m: radiusM, p_limit: limit, p_grades: ["A", "B"],
    });
    if (!error && Array.isArray(data) && data.length > 0) {
      return {
        source: "mirror",
        rows: (data as MirrorRow[]).map((r) => ({
          camis: r.camis,
          dba: r.dba,
          cuisine_description: r.cuisine ?? "",
          grade: r.grade ?? "",
          building: r.building ?? "",
          street: r.street ?? "",
          boro: r.boro ?? "",
          latitude: String(r.lat),
          longitude: String(r.lng),
          inspection_date: r.grade_date ?? r.last_inspection ?? "",
          distance_m: r.distance_m,
        })),
      };
    }
    if (error) console.warn(`[venues] mirror rpc failed: ${error.message} — falling back to Socrata`);
    // Empty mirror result: either a genuinely empty area or an unseeded
    // table. Socrata settles which (and the result is still nearest-first).
  }
  return { source: "socrata", rows: await socrataNear(lat, lng, radiusM) };
}

async function socrataNear(lat: number, lng: number, radiusM: number): Promise<VenueRow[]> {
  const where = `within_circle(location, ${lat.toFixed(5)}, ${lng.toFixed(5)}, ${radiusM}) AND grade IN('A','B')`;
  const qs = new URLSearchParams({
    $where: where,
    $select: "camis,dba,cuisine_description,grade,building,street,boro,latitude,longitude,inspection_date",
    $limit: "5000",
  });
  const headers: Record<string, string> = {};
  if (process.env.NYC_OPEN_DATA_APP_TOKEN) headers["X-App-Token"] = process.env.NYC_OPEN_DATA_APP_TOKEN;
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(`${SOCRATA}?${qs}`, { headers, cache: "no-store", signal: AbortSignal.timeout(12_000) });
      if (res.ok) return (await res.json()) as VenueRow[];
      lastErr = `HTTP ${res.status}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`venue lookup failed (mirror unavailable, Socrata ${lastErr})`);
}

/* ── Nightly sync ─────────────────────────────────────────────────────── */

async function socrataPage(params: Record<string, string>): Promise<unknown[]> {
  const headers: Record<string, string> = {};
  if (process.env.NYC_OPEN_DATA_APP_TOKEN) headers["X-App-Token"] = process.env.NYC_OPEN_DATA_APP_TOKEN;
  let lastErr = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${SOCRATA}?${new URLSearchParams(params)}`, {
        headers, cache: "no-store", signal: AbortSignal.timeout(120_000),
      });
      if (res.ok) return (await res.json()) as unknown[];
      lastErr = `HTTP ${res.status}`;
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
    }
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
  }
  throw new Error(`Socrata page failed after retries: ${lastErr}`);
}

const PAGE = 50_000;
const CHUNK = 5_000;

export interface SyncReport { venues: number; graded: number; deleted: number; ms: number }

/** Full refresh of the mirror. Service-role only. Throws on any failure (the
 *  mirror keeps yesterday's data — prune only runs after a complete fetch). */
export async function syncDohmhVenues(): Promise<SyncReport> {
  const t0 = Date.now();
  const sb = serviceClient();
  if (!sb || !process.env.SUPABASE_SERVICE_ROLE_KEY) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
  const runAt = new Date().toISOString();
  const { data: run } = await sb.from("dohmh_sync_runs").insert({ started_at: runAt }).select("id").single();

  try {
    let venues = 0;
    for (let offset = 0; ; offset += PAGE) {
      const page = await socrataPage({
        $select: "camis,dba,cuisine_description,boro,building,street,zipcode,phone,latitude,longitude,max(inspection_date) as last_inspection",
        $group: "camis,dba,cuisine_description,boro,building,street,zipcode,phone,latitude,longitude",
        $order: "camis", $limit: String(PAGE), $offset: String(offset),
      });
      for (let i = 0; i < page.length; i += CHUNK) {
        const { data, error } = await sb.rpc("dohmh_ingest_venues", { rows: page.slice(i, i + CHUNK), run_at: runAt });
        if (error) throw new Error(`ingest venues: ${error.message}`);
        venues += Number(data) || 0;
      }
      if (page.length < PAGE) break;
    }

    // Grades per borough, ungrouped, paged by row id: the citywide grouped
    // query reliably 503s/500s on Socrata (Dec 2026); these succeed.
    let graded = 0;
    for (const boro of ["Manhattan", "Brooklyn", "Queens", "Bronx", "Staten Island", "0"]) {
      for (let offset = 0; ; offset += PAGE) {
        const page = await socrataPage({
          $select: "camis,grade,grade_date",
          $where: `grade IS NOT NULL AND grade_date IS NOT NULL AND boro='${boro}'`,
          $order: ":id", $limit: String(PAGE), $offset: String(offset),
        });
        for (let i = 0; i < page.length; i += CHUNK) {
          const { data, error } = await sb.rpc("dohmh_ingest_grades", { rows: page.slice(i, i + CHUNK) });
          if (error) throw new Error(`ingest grades (${boro}): ${error.message}`);
          graded += Number(data) || 0;
        }
        if (page.length < PAGE) break;
      }
    }

    const { data: deleted, error: pruneErr } = await sb.rpc("dohmh_prune", { run_at: runAt, min_fresh: 25_000 });
    if (pruneErr) throw new Error(`prune: ${pruneErr.message}`);

    const report = { venues, graded, deleted: Number(deleted) || 0, ms: Date.now() - t0 };
    if (run?.id) await sb.from("dohmh_sync_runs").update({ venues, graded, deleted: report.deleted, finished_at: new Date().toISOString(), ok: true }).eq("id", run.id);
    return report;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (run?.id) await sb.from("dohmh_sync_runs").update({ finished_at: new Date().toISOString(), ok: false, error: msg }).eq("id", run.id);
    throw e;
  }
}
