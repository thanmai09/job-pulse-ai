import { redirect } from "next/navigation";
import { DashboardClient } from "@/components/DashboardClient";
import {
  ensureAndFetchProfile,
  fetchApplications,
  fetchDailyApplyCount,
  fetchRankedMatches,
} from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const supabase = await createClient();

  if (!supabase) {
    redirect("/login");
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const userEmail = user.email ?? "";
  const [profile, matches, applications, dailyCount] = await Promise.all([
    ensureAndFetchProfile(supabase, user.id, userEmail),
    fetchRankedMatches(supabase, user.id),
    fetchApplications(supabase, user.id),
    fetchDailyApplyCount(supabase, user.id),
  ]);

  return (
    <DashboardClient
      userId={user.id}
      userEmail={userEmail}
      initialProfile={profile}
      initialMatches={matches}
      initialApplications={applications}
      initialDailyCount={dailyCount}
    />
  );
}
