"use client";

import { useState } from "react";
import { Check, Loader2, Save } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { Profile } from "@/lib/types";
import { Navbar } from "./Navbar";
import { RagChatDrawer } from "./RagChatDrawer";

interface ProfileFormProps {
  userId: string;
  userEmail: string;
  initialProfile: Profile | null;
}

const TIMEZONE_OPTIONS = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
];

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export function ProfileForm({
  userId,
  userEmail,
  initialProfile,
}: ProfileFormProps) {
  const [timezone, setTimezone] = useState(
    initialProfile?.timezone || "Asia/Kolkata"
  );
  const [rolesText, setRolesText] = useState(
    (initialProfile?.target_roles ?? []).join(", ")
  );
  const [locationsText, setLocationsText] = useState(
    (initialProfile?.preferred_locations ?? []).join(", ")
  );
  const [skillsText, setSkillsText] = useState(
    (initialProfile?.skills ?? []).join(", ")
  );
  const [isSaving, setIsSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [ragOpen, setRagOpen] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setIsSaving(true);
    setSavedBanner(null);
    setErrorBanner(null);

    try {
      const supabase = createClient();
      const skills = Array.from(
        new Set(splitCsv(skillsText).map((s) => s.toLowerCase()))
      );
      const { error } = await supabase.from("profiles").upsert(
        {
          id: userId,
          email: userEmail,
          timezone,
          target_roles: splitCsv(rolesText),
          preferred_locations: splitCsv(locationsText),
          skills,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "id" }
      );
      if (error) {
        throw new Error(error.message);
      }
      setSavedBanner("Profile saved.");
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to save profile."
      );
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar userEmail={userEmail} onOpenRag={() => setRagOpen(true)} />

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">
            Candidate Profile &amp; Preferences
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Configure your timezone for daily apply counts, target roles, and skills.
          </p>

          <form onSubmit={handleSave} className="mt-6 space-y-5">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Email
              </label>
              <input
                type="email"
                value={userEmail}
                disabled
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Timezone
              </label>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
              >
                {TIMEZONE_OPTIONS.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Target Roles (comma-separated)
              </label>
              <input
                type="text"
                value={rolesText}
                onChange={(e) => setRolesText(e.target.value)}
                placeholder="Backend Engineer, AI Engineer, Full Stack Developer"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Preferred Locations (comma-separated)
              </label>
              <input
                type="text"
                value={locationsText}
                onChange={(e) => setLocationsText(e.target.value)}
                placeholder="Remote, Bengaluru, Hybrid"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Skills (comma-separated, lowercase normalized)
              </label>
              <textarea
                rows={3}
                value={skillsText}
                onChange={(e) => setSkillsText(e.target.value)}
                placeholder="python, fastapi, next.js, typescript, postgresql, docker"
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
              />
            </div>

            {initialProfile?.resume_text && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Latest Extracted Resume Preview
                </p>
                <pre className="mt-1.5 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
                  {initialProfile.resume_text.slice(0, 1200)}
                </pre>
              </div>
            )}

            {savedBanner && (
              <p className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                {savedBanner}
              </p>
            )}
            {errorBanner && (
              <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                {errorBanner}
              </p>
            )}

            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              Save Profile
            </button>
          </form>
        </div>
      </main>

      <RagChatDrawer
        open={ragOpen}
        onClose={() => setRagOpen(false)}
        userId={userId}
      />
    </div>
  );
}
