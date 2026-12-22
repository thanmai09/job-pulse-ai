"use client";

import { useMemo, useState } from "react";
import {
  Bookmark,
  Building2,
  Check,
  Clock,
  ExternalLink,
  Globe,
  MapPin,
  RotateCcw,
  Search,
} from "lucide-react";
import {
  buildLocationOptions,
  matchesLocationFilter,
} from "@/lib/locations";
import type {
  ApplicationRecord,
  ApplicationStatus,
  Job,
  JobMatchItem,
} from "@/lib/types";

interface JobFeedProps {
  matches: JobMatchItem[];
  applications: ApplicationRecord[];
  onOpenApplyLink: (job: Job) => Promise<void>;
  onChangeStatus: (jobId: string, status: ApplicationStatus) => Promise<void>;
  onRevertStatus: (jobId: string) => Promise<void>;
}

const STATUS_BADGE: Record<
  ApplicationStatus,
  { label: string; className: string }
> = {
  saved: {
    label: "Saved",
    className: "bg-amber-50 text-amber-700 ring-amber-200",
  },
  opened: {
    label: "Opened",
    className: "bg-sky-50 text-sky-700 ring-sky-200",
  },
  applied: {
    label: "Applied",
    className: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  },
  interview: {
    label: "Interview",
    className: "bg-violet-50 text-violet-700 ring-violet-200",
  },
};

export function JobFeed({
  matches,
  applications,
  onOpenApplyLink,
  onChangeStatus,
  onRevertStatus,
}: JobFeedProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [minScore, setMinScore] = useState<number>(0);
  const [selectedLocation, setSelectedLocation] = useState<string>("all");
  const [includeRemoteInCity, setIncludeRemoteInCity] = useState<boolean>(false);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [pendingJobId, setPendingJobId] = useState<string | null>(null);

  const locationOptions = useMemo(
    () => buildLocationOptions(matches),
    [matches]
  );

  const appByJobId = useMemo(() => {
    const map = new Map<string, ApplicationRecord>();
    for (const app of applications) {
      map.set(app.job_id, app);
    }
    return map;
  }, [applications]);

  const isSpecificCity =
    selectedLocation !== "all" && selectedLocation !== "remote";

  const filteredMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((item) => {
      if (!item.job) return false;
      const pct = Math.round(item.score * 100);
      if (pct < minScore) return false;
      if (
        !matchesLocationFilter(item.job, selectedLocation, includeRemoteInCity)
      ) {
        return false;
      }

      const currentStatus = appByJobId.get(item.job_id)?.status;
      if (statusFilter === "unapplied" && currentStatus) return false;
      if (
        statusFilter !== "all" &&
        statusFilter !== "unapplied" &&
        currentStatus !== statusFilter
      ) {
        return false;
      }

      if (!q) return true;
      const haystack = [
        item.job.title,
        item.job.company,
        item.job.location ?? "",
        ...item.matched_skills,
        ...item.job.skills,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [
    matches,
    searchQuery,
    minScore,
    selectedLocation,
    includeRemoteInCity,
    statusFilter,
    appByJobId,
  ]);

  async function runBusy(jobId: string, fn: () => Promise<void>) {
    setPendingJobId(jobId);
    try {
      await fn();
    } finally {
      setPendingJobId(null);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Ranked Job Feed ({filteredMatches.length})
          </h2>
          <p className="text-xs text-slate-500">
            Opening a link marks it as <strong>Opened</strong>. Confirm after applying (or manually) to increment your apply count.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, company, skill..."
              className="w-52 rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-800 outline-none focus:border-indigo-500"
            />
          </div>

          <select
            value={minScore}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value={0}>Any match %</option>
            <option value={25}>25%+ match</option>
            <option value={50}>50%+ match</option>
            <option value={75}>75%+ match</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All statuses</option>
            <option value="unapplied">Untracked only</option>
            <option value="saved">Saved</option>
            <option value="opened">Opened</option>
            <option value="applied">Applied</option>
            <option value="interview">Interview</option>
          </select>

          <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700">
            <MapPin className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={selectedLocation}
              onChange={(e) => {
                setSelectedLocation(e.target.value);
                setIncludeRemoteInCity(false);
              }}
              aria-label="Filter by location"
              className="bg-transparent text-xs font-medium text-slate-700 outline-none"
            >
              <option value="all">All locations</option>
              <option value="remote">Remote</option>
              {locationOptions.map((loc) => (
                <option key={loc} value={loc}>
                  {loc}
                </option>
              ))}
            </select>
          </div>

          {isSpecificCity && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={includeRemoteInCity}
                onChange={(e) => setIncludeRemoteInCity(e.target.checked)}
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              Include Remote
            </label>
          )}
        </div>
      </div>

      {filteredMatches.length === 0 ? (
        selectedLocation !== "all" ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-sm font-semibold text-slate-900">
              No resume-matched jobs found in{" "}
              {selectedLocation === "remote" ? "Remote" : selectedLocation}.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Results remain strictly scoped to your resume match and chosen location.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedLocation("all");
                  setIncludeRemoteInCity(false);
                }}
                className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                Reset location to All locations
              </button>
              {selectedLocation !== "remote" && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedLocation("remote");
                    setIncludeRemoteInCity(false);
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
                >
                  Try Remote
                </button>
              )}
            </div>
          </div>
        ) : matches.length > 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-sm font-medium text-slate-800">
              No resume-matched jobs match your current search or score filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setMinScore(0);
                setStatusFilter("all");
              }}
              className="mt-3 rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-sm font-medium text-slate-800">No matching jobs to display yet.</p>
            <p className="mt-1 text-xs text-slate-500">
              Upload your resume above and click &ldquo;Parse &amp; Match&rdquo;, or ingest jobs with{" "}
              <code className="rounded bg-slate-100 px-1 py-0.5">scripts/ingest_and_notify.py --apply</code>.
            </p>
          </div>
        )
      ) : (
        <div className="space-y-3">
          {filteredMatches.map((item) => {
            const job = item.job!;
            const pct = Math.round(item.score * 100);
            const appRecord = appByJobId.get(job.id);
            const matchedSet = new Set(item.matched_skills.map((s) => s.toLowerCase()));
            const otherSkills = job.skills.filter((s) => !matchedSet.has(s.toLowerCase()));
            const isBusy = pendingJobId === job.id;

            const scoreBadgeClass =
              pct >= 70
                ? "bg-emerald-50 text-emerald-700 ring-emerald-200"
                : pct >= 40
                  ? "bg-indigo-50 text-indigo-700 ring-indigo-200"
                  : "bg-slate-100 text-slate-700 ring-slate-200";

            const statusBadge = appRecord ? STATUS_BADGE[appRecord.status] : null;
            const applyLabel =
              appRecord?.status === "applied" || appRecord?.status === "interview"
                ? "Open Link"
                : appRecord?.status === "opened"
                  ? "Re-open Link"
                  : "Apply";

            return (
              <article
                key={job.id}
                className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-slate-300"
              >
                <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${scoreBadgeClass}`}
                      >
                        {pct}% Match
                      </span>
                      {statusBadge && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${statusBadge.className}`}
                        >
                          {appRecord?.status === "opened" && (
                            <Clock className="h-3 w-3" />
                          )}
                          {statusBadge.label}
                        </span>
                      )}
                      {job.is_remote && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700">
                          <Globe className="h-3 w-3" />
                          Remote
                        </span>
                      )}
                      <span className="text-[11px] uppercase tracking-wide text-slate-400">
                        {job.source}
                      </span>
                    </div>

                    <h3 className="text-base font-semibold text-slate-900">{job.title}</h3>

                    <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                      <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                        <Building2 className="h-3.5 w-3.5 text-slate-400" />
                        {job.company}
                      </span>
                      {job.location && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" />
                          {job.location}
                        </span>
                      )}
                      {job.posted_at && (
                        <span className="text-slate-400">
                          Posted {new Date(job.posted_at).toLocaleDateString()}
                        </span>
                      )}
                      {appRecord?.status === "opened" && appRecord.opened_at && (
                        <span className="text-sky-600">
                          Opened {new Date(appRecord.opened_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void runBusy(job.id, () =>
                          appRecord?.status === "saved"
                            ? onRevertStatus(job.id)
                            : onChangeStatus(job.id, "saved")
                        )
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        appRecord?.status === "saved"
                          ? "border-amber-300 bg-amber-50 text-amber-800"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <Bookmark className="h-3.5 w-3.5" />
                      {appRecord?.status === "saved" ? "Saved" : "Save"}
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        void runBusy(job.id, () => onOpenApplyLink(job))
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
                    >
                      <span>{applyLabel}</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>

                    {appRecord?.status === "opened" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void runBusy(job.id, () =>
                            onChangeStatus(job.id, "applied")
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        Mark Applied
                      </button>
                    )}

                    {appRecord && (
                      <div className="inline-flex items-center gap-1">
                        <select
                          value={appRecord.status}
                          disabled={isBusy}
                          onChange={(e) => {
                            const val = e.target.value;
                            void runBusy(job.id, () =>
                              val === "__revert__"
                                ? onRevertStatus(job.id)
                                : onChangeStatus(job.id, val as ApplicationStatus)
                            );
                          }}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs font-medium text-slate-700"
                          aria-label="Update application status"
                        >
                          <option value="saved">Saved</option>
                          <option value="opened">Opened</option>
                          <option value="applied">Applied</option>
                          <option value="interview">Interview</option>
                          <option value="__revert__">Revert / Clear</option>
                        </select>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void runBusy(job.id, () => onRevertStatus(job.id))
                          }
                          title="Revert tracking status"
                          aria-label="Revert tracking status"
                          className="rounded-lg border border-slate-200 p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {job.summary && (
                  <p className="mt-3 line-clamp-2 text-xs leading-relaxed text-slate-600">
                    {job.summary}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {item.matched_skills.map((skill) => (
                    <span
                      key={`m-${skill}`}
                      className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200"
                    >
                      ✓ {skill}
                    </span>
                  ))}
                  {otherSkills.slice(0, 8).map((skill) => (
                    <span
                      key={`o-${skill}`}
                      className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
