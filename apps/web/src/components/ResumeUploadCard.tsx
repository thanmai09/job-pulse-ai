"use client";

import { useState } from "react";
import { FileText, Loader2, RefreshCw, Sparkles, Upload } from "lucide-react";
import { API_BASE_URL } from "@/lib/supabase/config";
import type { Profile } from "@/lib/types";

interface ResumeUploadCardProps {
  userId: string;
  profile: Profile | null;
  onSyncComplete: () => Promise<void>;
}

export function ResumeUploadCard({
  userId,
  profile,
  onSyncComplete,
}: ResumeUploadCardProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isMatching, setIsMatching] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function runMatching() {
    setIsMatching(true);
    setErrorMessage(null);
    try {
      const matchRes = await fetch(`${API_BASE_URL}/api/jobs/match/${userId}`, {
        method: "POST",
      });
      const matchData = await matchRes.json();
      if (!matchRes.ok) {
        throw new Error(matchData.detail || "Job matching failed.");
      }
      await onSyncComplete();
      setStatusMessage(
        `Matched ${matchData.jobs_scored ?? 0} jobs against your latest profile.`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Could not reach FastAPI matcher."
      );
    } finally {
      setIsMatching(false);
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      setErrorMessage("Choose a PDF or DOCX resume file first.");
      return;
    }

    setIsUploading(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const formData = new FormData();
      formData.append("user_id", userId);
      formData.append("file", selectedFile);

      const parseRes = await fetch(`${API_BASE_URL}/api/resume/parse`, {
        method: "POST",
        body: formData,
      });
      const parseData = await parseRes.json();
      if (!parseRes.ok) {
        throw new Error(parseData.detail || "Resume parsing failed.");
      }

      setStatusMessage(
        `Extracted ${parseData.extracted?.skills?.length ?? 0} skills. Running job match...`
      );
      await runMatching();
      setSelectedFile(null);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to upload and parse resume."
      );
    } finally {
      setIsUploading(false);
    }
  }

  const busy = isUploading || isMatching;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-col justify-between gap-4 md:flex-row md:items-start">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
            <FileText className="h-4 w-4 text-indigo-600" />
            Resume Parser & Job Matcher
          </h2>
          <p className="text-sm text-slate-600">
            Upload a <span className="font-medium">.pdf</span> or{" "}
            <span className="font-medium">.docx</span> resume to extract skills via
            FastAPI and rank open jobs.
          </p>
        </div>

        <button
          type="button"
          onClick={runMatching}
          disabled={busy}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
        >
          {isMatching ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          Re-run Matching
        </button>
      </div>

      <form onSubmit={handleUpload} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <input
          type="file"
          accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
          className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-indigo-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-indigo-700 hover:file:bg-indigo-100"
        />
        <button
          type="submit"
          disabled={busy || !selectedFile}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isUploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Upload className="h-4 w-4" />
          )}
          {isUploading ? "Parsing..." : "Parse & Match"}
        </button>
      </form>

      {statusMessage && (
        <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          <Sparkles className="h-3.5 w-3.5 shrink-0" />
          {statusMessage}
        </p>
      )}
      {errorMessage && (
        <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
          {errorMessage}
        </p>
      )}

      {profile && profile.skills.length > 0 && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <p className="text-xs font-medium text-slate-500">
            Active profile skills ({profile.skills.length}):
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {profile.skills.slice(0, 18).map((skill) => (
              <span
                key={skill}
                className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700"
              >
                {skill}
              </span>
            ))}
            {profile.skills.length > 18 && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs text-slate-500">
                +{profile.skills.length - 18} more
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
