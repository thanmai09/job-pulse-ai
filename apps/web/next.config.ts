import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

function loadRootPublicEnv(): Record<string, string> {
  const rootEnvPath = path.resolve(process.cwd(), "../../.env");
  const allowedKeys = new Set([
    "NEXT_PUBLIC_SUPABASE_URL",
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_API_URL",
    "NEXT_PUBLIC_SITE_URL",
  ]);
  const fallback: Record<string, string> = {};

  if (!fs.existsSync(rootEnvPath)) {
    return fallback;
  }

  const lines = fs.readFileSync(rootEnvPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    if (!allowedKeys.has(key) || process.env[key]) continue;
    const rawVal = trimmed.slice(eqIndex + 1).trim();
    fallback[key] = rawVal.replace(/^['"]|['"]$/g, "");
  }
  return fallback;
}

const fallbackEnv = loadRootPublicEnv();

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(process.cwd(), "../.."),
  env: {
    NEXT_PUBLIC_SUPABASE_URL:
      process.env.NEXT_PUBLIC_SUPABASE_URL ?? fallbackEnv.NEXT_PUBLIC_SUPABASE_URL ?? "",
    NEXT_PUBLIC_SUPABASE_ANON_KEY:
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? fallbackEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    NEXT_PUBLIC_API_URL:
      process.env.NEXT_PUBLIC_API_URL ?? fallbackEnv.NEXT_PUBLIC_API_URL ?? "http://localhost:8000",
    NEXT_PUBLIC_SITE_URL:
      process.env.NEXT_PUBLIC_SITE_URL ?? fallbackEnv.NEXT_PUBLIC_SITE_URL ?? "",
  },
};

export default nextConfig;
