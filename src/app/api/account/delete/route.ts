import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

// Permanently deletes the signed-in user's account (App Store guideline
// 5.1.1(v): apps that allow account creation must allow in-app deletion).
//
// Called by the mobile app (and usable from the web) with the user's Supabase
// access token as a Bearer header. The token is verified against Supabase
// Auth, so a caller can only ever delete their own account.

export const dynamic = "force-dynamic";

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export async function POST(req: NextRequest) {
  if (!supabaseUrl || !serviceKey) {
    return NextResponse.json({ error: "Account deletion is not configured" }, { status: 503 });
  }

  const auth = req.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!token) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error: userErr } = await admin.auth.getUser(token);
  const userId = data?.user?.id;
  if (userErr || !userId) {
    return NextResponse.json({ error: "Session expired. Sign in again to delete your account." }, { status: 401 });
  }

  // Remove the user's own rows first, in case a table has no ON DELETE CASCADE
  // to auth.users. A missing table is not fatal (not every environment has
  // every table), but any other failure stops before the auth user is deleted.
  const steps: Array<[string, PromiseLike<{ error: { code?: string; message: string } | null }>]> = [
    ["nutrition_logs", admin.from("nutrition_logs").delete().eq("user_id", userId)],
    ["push_tokens", admin.from("push_tokens").delete().eq("user_id", userId)],
    // Approved menu photos stay as venue data, but no longer point at the person.
    [
      "verification_submissions",
      admin
        .from("verification_submissions")
        .update({ contributor_id: null, contributor_name: null })
        .eq("contributor_id", userId),
    ],
    ["profiles", admin.from("profiles").delete().eq("id", userId)],
  ];

  for (const [table, op] of steps) {
    const { error } = await op;
    if (error && error.code !== "42P01" && error.code !== "PGRST205") {
      console.error(`account/delete: ${table} cleanup failed`, error);
      return NextResponse.json({ error: "Could not delete your data. Please try again." }, { status: 500 });
    }
  }

  const { error: delErr } = await admin.auth.admin.deleteUser(userId);
  if (delErr) {
    console.error("account/delete: auth delete failed", delErr);
    return NextResponse.json({ error: "Could not delete your account. Please try again." }, { status: 500 });
  }

  return NextResponse.json({ ok: true });
}
