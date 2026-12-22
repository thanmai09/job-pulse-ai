import type { Job, JobMatchItem } from "./types";

export const STANDARD_LOCATION_HUBS: readonly string[] = [
  "Hyderabad",
  "Bengaluru",
  "Chennai",
  "Pune",
  "Delhi NCR",
  "Mumbai",
  "San Francisco",
  "New York",
  "London",
  "Berlin",
  "Toronto",
];

const CITY_ALIASES: Record<string, readonly string[]> = {
  bengaluru: ["bengaluru", "bangalore"],
  bangalore: ["bengaluru", "bangalore"],
  "delhi ncr": ["delhi ncr", "delhi", "new delhi", "ncr", "gurgaon", "gurugram", "noida"],
  mumbai: ["mumbai", "bombay"],
  chennai: ["chennai", "madras"],
};

const GENERIC_REMOTE_LABELS = new Set([
  "remote",
  "anywhere",
  "worldwide",
  "global",
  "work from home",
]);

/**
 * Build a deduplicated, alphabetically sorted list of city/region options
 * combining standard global hubs and distinct locations from matched jobs.
 */
export function buildLocationOptions(matches: JobMatchItem[]): string[] {
  const byLower = new Map<string, string>();

  for (const hub of STANDARD_LOCATION_HUBS) {
    byLower.set(hub.toLowerCase(), hub);
  }

  for (const item of matches) {
    const raw = item.job?.location?.trim();
    if (!raw) continue;
    const key = raw.toLowerCase();
    if (GENERIC_REMOTE_LABELS.has(key)) continue;
    if (!byLower.has(key)) {
      byLower.set(key, raw);
    }
  }

  return Array.from(byLower.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Strictly match a job against the selected Location filter without falling back
 * to unrelated cities.
 */
export function matchesLocationFilter(
  job: Job,
  selectedLocation: string,
  includeRemoteInCity: boolean
): boolean {
  const locLower = (job.location ?? "").trim().toLowerCase();
  const isRemoteJob = Boolean(job.is_remote) || locLower.includes("remote");
  const target = selectedLocation.trim().toLowerCase();

  if (!target || target === "all") {
    return true;
  }

  if (target === "remote") {
    return isRemoteJob;
  }

  const aliases = CITY_ALIASES[target] ?? [target];
  const cityHit = aliases.some((alias) => locLower.includes(alias));
  if (includeRemoteInCity) {
    return cityHit || isRemoteJob;
  }
  return cityHit;
}
