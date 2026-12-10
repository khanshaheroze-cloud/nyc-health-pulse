import { sendDigest } from "@/lib/sendDigest";

// Vercel crons call a bare path (Dec 2026: the "?frequency=daily" query on the
// daily cron never reached this handler, so every daily run sent the WEEKLY
// digest to the weekly list). The crons now call /api/digest/daily and
// /api/digest/weekly; this route keeps the query for manual runs.
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("frequency");
  return sendDigest(req, q === "daily" ? "daily" : "weekly");
}
