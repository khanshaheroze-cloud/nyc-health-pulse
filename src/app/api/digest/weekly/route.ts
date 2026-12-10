import { sendDigest } from "@/lib/sendDigest";

// Cron entry point (see vercel.json). Crons must not rely on query strings.
export async function GET(req: Request) {
  return sendDigest(req, "weekly");
}
