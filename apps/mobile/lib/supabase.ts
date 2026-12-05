import { createClient } from "@supabase/supabase-js";
import AsyncStorage from "@react-native-async-storage/async-storage";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? "https://placeholder.supabase.co";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "placeholder";

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

/** Permanently delete the signed-in account (server verifies the token and
 *  removes the user's rows + auth user), then sign out locally. */
export async function deleteAccount(): Promise<void> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("You're not signed in.");
  const { apiFetch } = await import("./api");
  await apiFetch<{ ok: true }>(
    "/api/account/delete",
    { method: "POST", headers: { Authorization: `Bearer ${token}` } },
    20_000,
  );
  await supabase.auth.signOut({ scope: "local" }).catch(() => {});
}
