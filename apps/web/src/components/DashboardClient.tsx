"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Clock, ExternalLink, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  ensureAndFetchProfile,
  fetchApplications,
  fetchDailyApplyCount,
  fetchRankedMatches,
} from "@/lib/data";
import type {
  ApplicationRecord,
  ApplicationStatus,
  Job,
  JobMatchItem,
  PendingConfirmJob,
  Profile,
} from "@/lib/types";
import { DailyApplyCounter } from "./DailyApplyCounter";
import { JobFeed } from "./JobFeed";
import { Navbar } from "./Navbar";
import { RagChatDrawer } from "./RagChatDrawer";
import { ResumeUploadCard } from "./ResumeUploadCard";

interface DashboardClientProps {
  userId: string;
  userEmail: string;
  initialProfile: Profile | null;
  initialMatches: JobMatchItem[];
  initialApplications: ApplicationRecord[];
  initialDailyCount: number;
}

const LAST_OPENED_STORAGE_PREFIX = "jobpulse:last-opened:";
const LOCAL_OPENED_STORAGE_PREFIX = "jobpulse:local-opened:";

export function DashboardClient({
  userId,
  userEmail,
  initialProfile,
  initialMatches,
  initialApplications,
  initialDailyCount,
}: DashboardClientProps) {
  const [profile, setProfile] = useState<Profile | null>(initialProfile);
  const [matches, setMatches] = useState<JobMatchItem[]>(initialMatches);
  const [dbApplications, setDbApplications] =
    useState<ApplicationRecord[]>(initialApplications);
  const [localOpenedMap, setLocalOpenedMap] = useState<
    Record<string, ApplicationRecord>
  >({});
  const [dailyCount, setDailyCount] = useState<number>(initialDailyCount);
  const [ragOpen, setRagOpen] = useState(false);

  const [pendingConfirmJob, setPendingConfirmJob] =
    useState<PendingConfirmJob | null>(null);
  const [showReturnPrompt, setShowReturnPrompt] = useState(false);
  const [schemaNotice, setSchemaNotice] = useState<string | null>(null);

  const awaitingReturnRef = useRef<PendingConfirmJob | null>(null);
  const leftWindowRef = useRef(false);
  const openedAtMsRef = useRef<number>(0);

  // Merge DB applications with any client-side 'opened' records (if migration 002 isn't run yet)
  const applications = useMemo(() => {
    const byJob = new Map<string, ApplicationRecord>();
    for (const rec of Object.values(localOpenedMap)) {
      byJob.set(rec.job_id, rec);
    }
    for (const rec of dbApplications) {
      byJob.set(rec.job_id, rec);
    }
    return Array.from(byJob.values());
  }, [dbApplications, localOpenedMap]);

  // Restore any local opened fallback entries & unconfirmed last-opened job on mount
  useEffect(() => {
    try {
      const rawLocal = localStorage.getItem(
        `${LOCAL_OPENED_STORAGE_PREFIX}${userId}`
      );
      if (rawLocal) {
        setLocalOpenedMap(
          JSON.parse(rawLocal) as Record<string, ApplicationRecord>
        );
      }

      const rawPending = sessionStorage.getItem(
        `${LAST_OPENED_STORAGE_PREFIX}${userId}`
      );
      if (rawPending) {
        const parsed = JSON.parse(rawPending) as PendingConfirmJob;
        const alreadyConfirmed = initialApplications.some(
          (a) =>
            a.job_id === parsed.jobId &&
            (a.status === "applied" || a.status === "interview")
        );
        if (alreadyConfirmed) {
          sessionStorage.removeItem(`${LAST_OPENED_STORAGE_PREFIX}${userId}`);
        } else {
          awaitingReturnRef.current = parsed;
          setPendingConfirmJob(parsed);
          setShowReturnPrompt(true);
        }
      }
    } catch {
      // Ignore storage errors in restricted browser contexts.
    }
  }, [userId, initialApplications]);

  const persistLocalOpened = useCallback(
    (updater: (prev: Record<string, ApplicationRecord>) => Record<string, ApplicationRecord>) => {
      setLocalOpenedMap((prev) => {
        const next = updater(prev);
        try {
          localStorage.setItem(
            `${LOCAL_OPENED_STORAGE_PREFIX}${userId}`,
            JSON.stringify(next)
          );
        } catch {
          // Ignore storage quota errors.
        }
        return next;
      });
    },
    [userId]
  );

  const clearPendingConfirmation = useCallback(() => {
    awaitingReturnRef.current = null;
    leftWindowRef.current = false;
    setShowReturnPrompt(false);
    setPendingConfirmJob(null);
    try {
      sessionStorage.removeItem(`${LAST_OPENED_STORAGE_PREFIX}${userId}`);
    } catch {
      // Ignore storage errors.
    }
  }, [userId]);

  // Listen for window focus / visibilitychange back to the dashboard to prompt confirmation
  useEffect(() => {
    function handleLeave() {
      if (awaitingReturnRef.current) {
        leftWindowRef.current = true;
      }
    }

    function handleReturn() {
      const pending = awaitingReturnRef.current;
      if (!pending) return;
      const elapsed = Date.now() - openedAtMsRef.current;
      if (leftWindowRef.current || elapsed >= 350) {
        setPendingConfirmJob(pending);
        setShowReturnPrompt(true);
      }
    }

    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        handleLeave();
      } else if (document.visibilityState === "visible") {
        handleReturn();
      }
    }

    window.addEventListener("blur", handleLeave);
    window.addEventListener("focus", handleReturn);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("blur", handleLeave);
      window.removeEventListener("focus", handleReturn);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  const syncApplicationsAndCount = useCallback(async () => {
    const supabase = createClient();
    const [nextApps, nextCount] = await Promise.all([
      fetchApplications(supabase, userId),
      fetchDailyApplyCount(supabase, userId),
    ]);
    setDbApplications(nextApps);
    setDailyCount(nextCount);
  }, [userId]);

  const refreshAll = useCallback(async () => {
    const supabase = createClient();
    const [nextProfile, nextMatches, nextApps, nextCount] = await Promise.all([
      ensureAndFetchProfile(supabase, userId, userEmail),
      fetchRankedMatches(supabase, userId),
      fetchApplications(supabase, userId),
      fetchDailyApplyCount(supabase, userId),
    ]);
    setProfile(nextProfile);
    setMatches(nextMatches);
    setDbApplications(nextApps);
    setDailyCount(nextCount);
  }, [userId, userEmail]);

  const handleChangeStatus = useCallback(
    async (
      jobId: string,
      status: ApplicationStatus,
      options?: { openedAt?: string }
    ) => {
      const supabase = createClient();
      const nowIso = new Date().toISOString();
      const openedAt = options?.openedAt ?? nowIso;

      const payload: Record<string, unknown> = {
        user_id: userId,
        job_id: jobId,
        status,
      };
      if (status === "opened") {
        payload.opened_at = openedAt;
      } else if (status === "applied") {
        payload.applied_at = nowIso;
      }

      let { error } = await supabase
        .from("applications")
        .upsert(payload, { onConflict: "user_id,job_id" });

      // Retry without opened_at if PostgREST schema cache (PGRST204) or Postgres (42703) lacks opened_at.
      const missingOpenedAt =
        Boolean(error) &&
        status === "opened" &&
        (error?.code === "PGRST204" ||
          error?.code === "42703" ||
          /opened_at/i.test(error?.message ?? ""));

      if (missingOpenedAt) {
        delete payload.opened_at;
        ({ error } = await supabase
          .from("applications")
          .upsert(payload, { onConflict: "user_id,job_id" }));
        if (!error) {
          setSchemaNotice(
            "applications.opened_at is missing in Supabase schema cache. Run supabase/migrations/002_opened_status.sql (including NOTIFY pgrst, 'reload schema';) in Supabase SQL Editor."
          );
        }
      }

      if (error) {
        // Check constraint violation ('opened' not yet allowed in DB before migration 002)
        if (status === "opened" && error.code === "23514") {
          // If reverting an existing DB row (e.g., applied -> opened), remove DB row so daily count stays accurate.
          await supabase
            .from("applications")
            .delete()
            .eq("user_id", userId)
            .eq("job_id", jobId);

          persistLocalOpened((prev) => ({
            ...prev,
            [jobId]: {
              id: `local-${jobId}`,
              user_id: userId,
              job_id: jobId,
              status: "opened",
              opened_at: openedAt,
              applied_at: nowIso,
            },
          }));
          setSchemaNotice(
            "Run supabase/migrations/002_opened_status.sql in Supabase SQL Editor to persist 'opened' status and opened_at in Postgres (tracked locally for now)."
          );
          await syncApplicationsAndCount();
          return;
        }

        const msg = error.message || "Unknown Supabase error";
        setSchemaNotice(`Could not update application status: ${msg}`);
        console.error("Failed to update application status:", msg);
        return;
      }

      // Remove any local fallback entry once persisted in Supabase
      persistLocalOpened((prev) => {
        if (!(jobId in prev)) return prev;
        const copy = { ...prev };
        delete copy[jobId];
        return copy;
      });

      if (status === "applied" || status === "interview") {
        if (awaitingReturnRef.current?.jobId === jobId) {
          clearPendingConfirmation();
        }
      }

      await syncApplicationsAndCount();
    },
    [
      userId,
      persistLocalOpened,
      syncApplicationsAndCount,
      clearPendingConfirmation,
    ]
  );

  const handleRevertStatus = useCallback(
    async (jobId: string) => {
      const supabase = createClient();
      const { error } = await supabase
        .from("applications")
        .delete()
        .eq("user_id", userId)
        .eq("job_id", jobId);

      if (error) {
        setSchemaNotice(`Could not revert application status: ${error.message}`);
        console.error("Failed to revert application:", error.message);
      }

      persistLocalOpened((prev) => {
        if (!(jobId in prev)) return prev;
        const copy = { ...prev };
        delete copy[jobId];
        return copy;
      });

      if (awaitingReturnRef.current?.jobId === jobId) {
        clearPendingConfirmation();
      }

      await syncApplicationsAndCount();
    },
    [
      userId,
      persistLocalOpened,
      clearPendingConfirmation,
      syncApplicationsAndCount,
    ]
  );

  const handleOpenApplyLink = useCallback(
    async (job: Job) => {
      window.open(job.url, "_blank", "noopener,noreferrer");

      const existing = applications.find((a) => a.job_id === job.id);
      if (
        existing?.status === "applied" ||
        existing?.status === "interview"
      ) {
        return;
      }

      const openedAt = new Date().toISOString();
      const pending: PendingConfirmJob = {
        jobId: job.id,
        title: job.title,
        company: job.company,
        url: job.url,
        openedAt,
      };

      awaitingReturnRef.current = pending;
      leftWindowRef.current = false;
      openedAtMsRef.current = Date.now();
      setShowReturnPrompt(false);

      try {
        sessionStorage.setItem(
          `${LAST_OPENED_STORAGE_PREFIX}${userId}`,
          JSON.stringify(pending)
        );
      } catch {
        // Ignore storage errors.
      }

      await handleChangeStatus(job.id, "opened", { openedAt });
    },
    [applications, userId, handleChangeStatus]
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <Navbar userEmail={userEmail} onOpenRag={() => setRagOpen(true)} />

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6">
        {schemaNotice && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <span>{schemaNotice}</span>
            <button
              type="button"
              onClick={() => setSchemaNotice(null)}
              className="rounded p-1 text-amber-700 hover:bg-amber-100"
              aria-label="Dismiss notice"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        <DailyApplyCounter
          dailyCount={dailyCount}
          timezone={profile?.timezone || "Asia/Kolkata"}
          applications={applications}
        />

        <ResumeUploadCard
          userId={userId}
          profile={profile}
          onSyncComplete={refreshAll}
        />

        <JobFeed
          matches={matches}
          applications={applications}
          onOpenApplyLink={handleOpenApplyLink}
          onChangeStatus={handleChangeStatus}
          onRevertStatus={handleRevertStatus}
        />
      </main>

      {showReturnPrompt && pendingConfirmJob && (
        <div
          role="dialog"
          aria-live="polite"
          aria-label="Confirm application submission"
          className="fixed bottom-5 right-5 z-40 w-[calc(100%-2.5rem)] max-w-md rounded-2xl border border-indigo-200 bg-white p-4 shadow-xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <Clock className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Did you submit your application?
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  <span className="font-medium text-slate-800">
                    {pendingConfirmJob.title}
                  </span>{" "}
                  at {pendingConfirmJob.company}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={clearPendingConfirmation}
              className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="Dismiss confirmation"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const jobId = pendingConfirmJob.jobId;
                clearPendingConfirmation();
                void handleChangeStatus(jobId, "applied");
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"
            >
              <Check className="h-3.5 w-3.5" />
              Mark as Applied
            </button>

            <button
              type="button"
              onClick={clearPendingConfirmation}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            >
              Still Reviewing
            </button>

            <button
              type="button"
              onClick={clearPendingConfirmation}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
            >
              Dismiss
            </button>

            <a
              href={pendingConfirmJob.url}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
            >
              Re-open
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      )}

      <RagChatDrawer
        open={ragOpen}
        onClose={() => setRagOpen(false)}
        userId={userId}
      />
    </div>
  );
}
