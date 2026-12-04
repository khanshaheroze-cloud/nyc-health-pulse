import { NextRequest, NextResponse } from "next/server";
import { syncDohmhVenues } from "@/lib/dohmhVenues";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Nightly refresh of the Supabase DOHMH venue mirror (vercel.json cron, 07:00
// UTC — before the 08:00 Places warm). Vercel Cron sends
// `Authorization: Bearer $CRON_SECRET`; manual runs use the same header.
// On failure the mirror keeps yesterday's data (prune only runs after a
// complete fetch) and the run is recorded in dohmh_sync_runs.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const report = await syncDohmhVenues();
    console.log(`[dohmh-sync] ok venues=${report.venues} graded=${report.graded} deleted=${report.deleted} ms=${report.ms}`);
    return NextResponse.json({ ok: true, ...report });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[dohmh-sync] FAILED: ${msg}`);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
