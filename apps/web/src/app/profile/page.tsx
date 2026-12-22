import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/ProfileForm";
import { ensureAndFetchProfile } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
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
  const profile = await ensureAndFetchProfile(supabase, user.id, userEmail);

  return (
    <ProfileForm
      userId={user.id}
      userEmail={userEmail}
      initialProfile={profile}
    />
  );
}
