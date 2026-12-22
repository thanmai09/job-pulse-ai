"use client";

import { useState } from "react";
import { CheckCircle2, Flame, Target } from "lucide-react";
import type { ApplicationRecord } from "@/lib/types";

interface DailyApplyCounterProps {
  dailyCount: number;
  timezone: string;
  applications: ApplicationRecord[];
}

export function DailyApplyCounter({
  dailyCount,
  timezone,
  applications,
}: DailyApplyCounterProps) {
  const [dailyGoal, setDailyGoal] = useState<number>(5);

  const savedCount = applications.filter((a) => a.status === "saved").length;
  const openedCount = applications.filter((a) => a.status === "opened").length;
  const appliedCount = applications.filter((a) => a.status === "applied").length;
  const interviewCount = applications.filter((a) => a.status === "interview").length;
  const pct = Math.min(100, Math.round((dailyCount / Math.max(dailyGoal, 1)) * 100));

  return (
    <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:col-span-2">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-indigo-600">
              <Flame className="h-3.5 w-3.5" />
              Today&apos;s Apply Count
            </p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-3xl font-bold text-slate-900">{dailyCount}</span>
              <span className="text-sm text-slate-500">/ {dailyGoal} daily goal</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Counts confirmed <code className="rounded bg-slate-100 px-1">applied</code> jobs via{" "}
              <code className="rounded bg-slate-100 px-1">get_daily_apply_count</code> ({timezone})
            </p>
          </div>

          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <Target className="h-3.5 w-3.5 text-slate-400" />
            <span>Goal:</span>
            <select
              value={dailyGoal}
              onChange={(e) => setDailyGoal(Number(e.target.value))}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700"
            >
              {[3, 5, 8, 10, 15].map((goal) => (
                <option key={goal} value={goal}>
                  {goal}/day
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className="h-full rounded-full bg-indigo-600 transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium text-slate-500">Total Applied</p>
        <p className="mt-2 flex items-center gap-2 text-2xl font-bold text-slate-900">
          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          {appliedCount}
        </p>
        <p className="mt-1 text-xs text-slate-500">
          Saved: {savedCount} &middot; Opened: {openedCount}
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <p className="text-xs font-medium text-slate-500">Interviews</p>
        <p className="mt-2 text-2xl font-bold text-slate-900">{interviewCount}</p>
        <p className="mt-1 text-xs text-slate-500">
          Total tracked: {applications.length}
        </p>
      </div>
    </section>
  );
}
