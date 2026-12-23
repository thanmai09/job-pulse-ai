export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
export const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
export const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "";

export function isSupabaseConfigured(): boolean {
  return Boolean(
    SUPABASE_URL &&
      SUPABASE_ANON_KEY &&
      SUPABASE_URL.startsWith("http")
  );
}

export function getAuthRedirectUrl(nextPath = "/"): string {
  const browserOrigin =
    typeof window !== "undefined" ? window.location.origin : "http://localhost:3000";
  const base = (SITE_URL || browserOrigin).replace(/\/+$/, "");
  const callback = new URL("/auth/callback", base);
  if (nextPath && nextPath !== "/") {
    callback.searchParams.set("next", nextPath);
  }
  return callback.toString();
}
