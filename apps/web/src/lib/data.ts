import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApplicationRecord, Job, JobMatchItem, Profile } from "./types";

export async function ensureAndFetchProfile(
  supabase: SupabaseClient,
  userId: string,
  email: string
): Promise<Profile | null> {
  const { data: existing } = await supabase
    .from("profiles")
    .select("id, email, timezone, target_roles, preferred_locations, skills, resume_text, updated_at")
    .eq("id", userId)
    .maybeSingle();

  if (existing) {
    return {
      ...existing,
      target_roles: existing.target_roles ?? [],
      preferred_locations: existing.preferred_locations ?? [],
      skills: Array.isArray(existing.skills) ? existing.skills : [],
    } as Profile;
  }

  const { data: inserted } = await supabase
    .from("profiles")
    .upsert(
      {
        id: userId,
        email: email || "user@example.com",
        timezone: "Asia/Kolkata",
      },
      { onConflict: "id" }
    )
    .select("id, email, timezone, target_roles, preferred_locations, skills, resume_text, updated_at")
    .single();

  if (!inserted) return null;
  return {
    ...inserted,
    target_roles: inserted.target_roles ?? [],
    preferred_locations: inserted.preferred_locations ?? [],
    skills: Array.isArray(inserted.skills) ? inserted.skills : [],
  } as Profile;
}

export async function fetchRankedMatches(
  supabase: SupabaseClient,
  userId: string
): Promise<JobMatchItem[]> {
  const { data: matches } = await supabase
    .from("job_matches")
    .select("user_id, job_id, score, matched_skills, notified_on, created_at")
    .eq("user_id", userId)
    .order("score", { ascending: false })
    .limit(100);

  if (!matches || matches.length === 0) {
    return [];
  }

  const jobIds = matches.map((m) => m.job_id);
  const { data: jobs } = await supabase
    .from("jobs")
    .select("id, source, external_id, url, title, company, location, is_remote, summary, skills, posted_at, created_at")
    .in("id", jobIds);

  const jobsById = new Map<string, Job>();
  for (const job of jobs ?? []) {
    jobsById.set(job.id, job as Job);
  }

  return matches.map((m) => ({
    user_id: m.user_id,
    job_id: m.job_id,
    score: Number(m.score ?? 0),
    matched_skills: m.matched_skills ?? [],
    notified_on: m.notified_on ?? null,
    created_at: m.created_at,
    job: jobsById.get(m.job_id) ?? null,
  }));
}

export async function fetchApplications(
  supabase: SupabaseClient,
  userId: string
): Promise<ApplicationRecord[]> {
  const { data, error } = await supabase
    .from("applications")
    .select("id, user_id, job_id, status, opened_at, applied_at")
    .eq("user_id", userId)
    .order("applied_at", { ascending: false });

  if (!error) {
    return (data ?? []) as ApplicationRecord[];
  }

  // Fallback if 002_opened_status.sql (opened_at column) has not been applied yet.
  const { data: legacyData } = await supabase
    .from("applications")
    .select("id, user_id, job_id, status, applied_at")
    .eq("user_id", userId)
    .order("applied_at", { ascending: false });

  return (legacyData ?? []) as ApplicationRecord[];
}

export async function fetchDailyApplyCount(
  supabase: SupabaseClient,
  userId: string
): Promise<number> {
  const { data, error } = await supabase.rpc("get_daily_apply_count", {
    p_user_id: userId,
  });
  if (error || data === null || data === undefined) {
    return 0;
  }
  return Number(data);
}
