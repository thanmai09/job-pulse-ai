#!/usr/bin/env python3
"""Daily job ingestion, user matching, and email digest script for JobPulse AI.

Defaults to safe DRY-RUN mode (no DB writes, no emails sent).
Pass `--apply` (or set DRY_RUN=false) to persist jobs/matches and send digests.
"""

from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

try:
    from dotenv import load_dotenv
except ImportError:  # pragma: no cover - optional in minimal environments
    load_dotenv = None

try:
    from google import genai
    from google.genai import types as genai_types
except ImportError:
    genai = None
    genai_types = None

try:
    from supabase import Client, create_client
except ImportError:
    Client = Any  # type: ignore[assignment,misc]
    create_client = None

ROOT_DIR = Path(__file__).resolve().parents[1]
if load_dotenv is not None and (ROOT_DIR / ".env").exists():
    load_dotenv(dotenv_path=ROOT_DIR / ".env", override=False)

HTTP_TIMEOUT_SECONDS = 15
USER_AGENT = "JobPulseAI-Ingest/1.0 (+https://github.com/job-pulse-ai)"

TECH_SKILLS = [
    "python", "fastapi", "django", "flask", "typescript", "javascript",
    "react", "next.js", "nextjs", "node.js", "nodejs", "tailwind",
    "postgresql", "postgres", "supabase", "sql", "nosql", "mongodb",
    "redis", "docker", "kubernetes", "aws", "gcp", "azure", "terraform",
    "linux", "git", "ci/cd", "graphql", "rest", "microservices",
    "machine learning", "deep learning", "nlp", "rag", "llm", "genai",
    "pytorch", "tensorflow", "scikit-learn", "langchain", "vector",
    "go", "golang", "rust", "java", "c++", "c#", "ruby", "php",
]

SKILL_REGEXES = [
    (skill, re.compile(rf"(?<![a-z0-9]){re.escape(skill)}(?![a-z0-9])", re.IGNORECASE))
    for skill in TECH_SKILLS
]


@dataclass
class NormalizedJob:
    source: str
    external_id: str
    url: str
    title: str
    company: str
    location: str
    is_remote: bool
    summary: str
    skills: list[str] = field(default_factory=list)
    posted_at: str | None = None

    def to_db_row(self, embedding: list[float] | None = None) -> dict[str, Any]:
        row: dict[str, Any] = {
            "source": self.source,
            "external_id": self.external_id,
            "url": self.url,
            "title": self.title[:300],
            "company": self.company[:200],
            "location": self.location[:200] if self.location else None,
            "is_remote": self.is_remote,
            "summary": self.summary[:2000] if self.summary else None,
            "skills": self.skills,
            "posted_at": self.posted_at,
        }
        if embedding is not None:
            row["embedding"] = embedding
        return row


def clean_html(raw: str | None) -> str:
    """Strip HTML tags and collapse whitespace."""
    if not raw:
        return ""
    text = html.unescape(raw)
    text = re.sub(r"<[^>]+>", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def extract_skills(title: str, summary: str, tags: list[str] | None = None) -> list[str]:
    """Extract normalized lowercase skills from tags, title, and summary."""
    found: set[str] = set()
    for tag in tags or []:
        cleaned = str(tag).strip().lower()
        if cleaned and len(cleaned) <= 40:
            found.add(cleaned)
    haystack = f"{title}\n{summary[:3000]}"
    for skill, pattern in SKILL_REGEXES:
        if pattern.search(haystack):
            normalized = {"nextjs": "next.js", "nodejs": "node.js", "postgres": "postgresql"}.get(
                skill, skill
            )
            found.add(normalized)
    return sorted(found)[:25]


def fetch_json(url: str) -> Any:
    """Fetch JSON from a public API endpoint with timeout and User-Agent."""
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_SECONDS) as resp:
        return json.loads(resp.read().decode("utf-8"))


def parse_iso_timestamp(value: Any) -> str | None:
    """Best-effort conversion of ISO string or unix timestamp to ISO-8601 UTC."""
    if not value:
        return None
    if isinstance(value, (int, float)):
        try:
            return datetime.fromtimestamp(float(value), tz=timezone.utc).isoformat()
        except (OSError, OverflowError, ValueError):
            return None
    text = str(value).strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    except ValueError:
        return None


def normalize_location(raw_location: Any, is_remote: bool) -> str:
    """Clean location strings while preserving city/region tags."""
    cleaned = re.sub(r"\s+", " ", str(raw_location or "")).strip()
    if cleaned:
        return cleaned
    return "Remote" if is_remote else ""


def fetch_remotive(limit: int, location_hint: str | None = None) -> list[NormalizedJob]:
    """Fetch remote jobs from Remotive public API."""
    url = f"https://remotive.com/api/remote-jobs?limit={limit}"
    if location_hint:
        url += f"&search={urllib.parse.quote_plus(location_hint)}"
    payload = fetch_json(url)
    jobs: list[NormalizedJob] = []
    for item in (payload.get("jobs") or [])[:limit]:
        url = str(item.get("url") or "").strip()
        ext_id = str(item.get("id") or "").strip()
        title = str(item.get("title") or "").strip()
        company = str(item.get("company_name") or "").strip()
        if not (url and ext_id and title and company):
            continue
        summary = clean_html(item.get("description"))
        tags = list(item.get("tags") or [])
        if item.get("category"):
            tags.append(str(item["category"]))
        loc = normalize_location(item.get("candidate_required_location"), is_remote=True)
        jobs.append(
            NormalizedJob(
                source="remotive",
                external_id=ext_id,
                url=url,
                title=title,
                company=company,
                location=loc,
                is_remote=True,
                summary=summary,
                skills=extract_skills(title, summary, tags),
                posted_at=parse_iso_timestamp(item.get("publication_date")),
            )
        )
    return jobs


def fetch_arbeitnow(limit: int, location_hint: str | None = None) -> list[NormalizedJob]:
    """Fetch jobs from Arbeitnow public job board API."""
    payload = fetch_json("https://www.arbeitnow.com/api/job-board-api")
    jobs: list[NormalizedJob] = []
    hint = (location_hint or "").strip().lower()
    for item in payload.get("data") or []:
        url = str(item.get("url") or "").strip()
        ext_id = str(item.get("slug") or url).strip()
        title = str(item.get("title") or "").strip()
        company = str(item.get("company_name") or "").strip()
        if not (url and ext_id and title and company):
            continue
        is_remote = bool(item.get("remote"))
        loc = normalize_location(item.get("location"), is_remote=is_remote)
        if hint and hint not in loc.lower():
            continue
        summary = clean_html(item.get("description"))
        tags = list(item.get("tags") or [])
        jobs.append(
            NormalizedJob(
                source="arbeitnow",
                external_id=ext_id,
                url=url,
                title=title,
                company=company,
                location=loc,
                is_remote=is_remote or ("remote" in loc.lower()),
                summary=summary,
                skills=extract_skills(title, summary, tags),
                posted_at=parse_iso_timestamp(item.get("created_at")),
            )
        )
        if len(jobs) >= limit:
            break
    return jobs


def fetch_remoteok(limit: int, location_hint: str | None = None) -> list[NormalizedJob]:
    """Fetch remote jobs from RemoteOK public API."""
    payload = fetch_json("https://remoteok.com/api")
    if not isinstance(payload, list):
        return []
    jobs: list[NormalizedJob] = []
    hint = (location_hint or "").strip().lower()
    for item in payload:
        if not isinstance(item, dict) or not item.get("id") or not item.get("position"):
            continue
        url = str(item.get("url") or item.get("apply_url") or "").strip()
        ext_id = str(item.get("id") or "").strip()
        title = str(item.get("position") or "").strip()
        company = str(item.get("company") or "").strip()
        if not (url and ext_id and title and company):
            continue
        loc = normalize_location(item.get("location"), is_remote=True)
        if hint and hint not in loc.lower():
            continue
        summary = clean_html(item.get("description"))
        tags = list(item.get("tags") or [])
        jobs.append(
            NormalizedJob(
                source="remoteok",
                external_id=ext_id,
                url=url,
                title=title,
                company=company,
                location=loc,
                is_remote=True,
                summary=summary,
                skills=extract_skills(title, summary, tags),
                posted_at=parse_iso_timestamp(item.get("date")),
            )
        )
        if len(jobs) >= limit:
            break
    return jobs


def fetch_themuse(limit: int, location_hint: str | None = None) -> list[NormalizedJob]:
    """Fetch city/global tech jobs from The Muse public API (supports location hints)."""
    url = "https://www.themuse.com/api/public/jobs?page=1"
    if location_hint:
        url += f"&location={urllib.parse.quote_plus(location_hint)}"
    payload = fetch_json(url)
    jobs: list[NormalizedJob] = []
    for item in (payload.get("results") or [])[:limit]:
        refs = item.get("refs") or {}
        job_url = str(refs.get("landing_page") or "").strip()
        ext_id = str(item.get("id") or "").strip()
        title = str(item.get("name") or "").strip()
        company = str((item.get("company") or {}).get("name") or "").strip()
        if not (job_url and ext_id and title and company):
            continue
        loc_names = [
            str(loc.get("name") or "").strip()
            for loc in (item.get("locations") or [])
            if loc.get("name")
        ]
        raw_loc = ", ".join(loc_names)
        is_remote = any("remote" in name.lower() or "flexible" in name.lower() for name in loc_names)
        loc = normalize_location(raw_loc, is_remote=is_remote)
        summary = clean_html(item.get("contents"))
        categories = [str(c.get("name") or "") for c in (item.get("categories") or [])]
        jobs.append(
            NormalizedJob(
                source="themuse",
                external_id=ext_id,
                url=job_url,
                title=title,
                company=company,
                location=loc,
                is_remote=is_remote,
                summary=summary,
                skills=extract_skills(title, summary, categories),
                posted_at=parse_iso_timestamp(item.get("publication_date")),
            )
        )
    return jobs


def deduplicate_jobs(raw_jobs: list[NormalizedJob]) -> list[NormalizedJob]:
    """Deduplicate jobs by (source, external_id) and canonical URL."""
    seen_keys: set[tuple[str, str]] = set()
    seen_urls: set[str] = set()
    unique: list[NormalizedJob] = []

    for job in raw_jobs:
        norm_url = job.url.strip().rstrip("/")
        key = (job.source, job.external_id)
        if key in seen_keys or norm_url in seen_urls:
            continue
        seen_keys.add(key)
        seen_urls.add(norm_url)
        unique.append(job)

    return unique


def init_supabase() -> Client | None:
    """Create a Supabase service-role client if valid credentials are configured."""
    url = os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_SERVICE_KEY")
    if not url or not key or create_client is None:
        return None
    try:
        return create_client(url, key)
    except Exception as exc:
        print(f"[warn] Supabase client initialization failed: {exc}", file=sys.stderr)
        return None


def init_gemini() -> Any | None:
    """Create a Gemini client if GEMINI_API_KEY is configured."""
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key or genai is None:
        return None
    try:
        return genai.Client(api_key=api_key)
    except Exception as exc:
        print(f"[warn] Gemini client initialization failed: {exc}", file=sys.stderr)
        return None


def try_embed_job(ai_client: Any | None, job: NormalizedJob) -> list[float] | None:
    """Best-effort 768-dim embedding for an ingested job."""
    if ai_client is None:
        return None
    try:
        text = f"{job.title} at {job.company}. Skills: {', '.join(job.skills)}. {job.summary[:1500]}"
        embedding_model = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
        config = (
            genai_types.EmbedContentConfig(output_dimensionality=768)
            if genai_types is not None
            else None
        )
        resp = ai_client.models.embed_content(
            model=embedding_model,
            contents=text,
            config=config,
        )
        return list(resp.embeddings[0].values)
    except Exception as exc:
        print(f"[warn] Embedding skipped for {job.source}:{job.external_id}: {exc}", file=sys.stderr)
        return None


def send_resend_email(
    resend_api_key: str,
    from_email: str,
    to_email: str,
    subject: str,
    html_body: str,
) -> None:
    """Send a digest email via the Resend REST API."""
    payload = json.dumps(
        {
            "from": from_email,
            "to": [to_email],
            "subject": subject,
            "html": html_body,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {resend_api_key}",
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
    )
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT_SECONDS) as resp:
        if resp.status >= 300:
            raise RuntimeError(f"Resend returned HTTP {resp.status}")


def build_digest_html(matches: list[dict[str, Any]]) -> str:
    """Build a concise HTML email digest for top matched jobs."""
    items_html = []
    for m in matches:
        pct = round(float(m.get("score") or 0.0) * 100)
        skills_str = ", ".join(m.get("matched_skills") or []) or "Profile fit"
        loc = "Remote" if m.get("is_remote") else (m.get("location") or "Unspecified")
        items_html.append(
            f"<li style='margin-bottom:14px;'>"
            f"<strong><a href='{html.escape(m['url'])}'>{html.escape(m['title'])}</a></strong> "
            f"at {html.escape(m['company'])} ({html.escape(loc)}) — "
            f"<strong>{pct}% match</strong><br/>"
            f"<span style='color:#475569;font-size:13px;'>Matched skills: {html.escape(skills_str)}</span>"
            f"</li>"
        )
    return (
        "<div style='font-family:Arial,sans-serif;max-width:640px;margin:0 auto;'>"
        "<h2 style='color:#0f172a;'>Your JobPulse AI Daily Digest</h2>"
        "<p style='color:#334155;'>Here are your top newly matched roles:</p>"
        f"<ul>{''.join(items_html)}</ul>"
        "<p style='color:#64748b;font-size:12px;'>Sent by JobPulse AI.</p>"
        "</div>"
    )


def score_job_for_profile(profile: dict[str, Any], job: dict[str, Any]) -> tuple[float, list[str]]:
    """Compute a deterministic [0, 1] match score and overlapping skills."""
    user_skills = {str(s).strip().lower() for s in (profile.get("skills") or []) if str(s).strip()}
    job_skills = {str(s).strip().lower() for s in (job.get("skills") or []) if str(s).strip()}
    overlap = sorted(user_skills & job_skills)
    skill_score = (len(overlap) / max(len(job_skills), 1)) if job_skills else 0.0

    title_lower = str(job.get("title") or "").lower()
    role_bonus = 0.0
    for role in profile.get("target_roles") or []:
        r_tokens = {t for t in str(role).lower().split() if len(t) > 2}
        if r_tokens and any(t in title_lower for t in r_tokens):
            role_bonus = 0.1
            break

    total = min(1.0, round(skill_score + (role_bonus if overlap else 0.0), 3))
    return total, overlap


def run_pipeline(
    dry_run: bool,
    limit_per_source: int,
    digest_limit: int,
    location_hint: str | None = None,
) -> int:
    """Execute ingestion, deduplication, matching, and notifications."""
    mode = "DRY-RUN" if dry_run else "LIVE"
    hint_label = f" location={location_hint}" if location_hint else ""
    print(f"[start] JobPulse AI ingest_and_notify ({mode}{hint_label})")

    sources = [
        ("remotive", fetch_remotive),
        ("arbeitnow", fetch_arbeitnow),
        ("remoteok", fetch_remoteok),
        ("themuse", fetch_themuse),
    ]

    collected: list[NormalizedJob] = []
    source_errors = 0
    for name, fetcher in sources:
        try:
            items = fetcher(limit_per_source, location_hint=location_hint)
            print(f"[source:{name}] fetched {len(items)} jobs")
            collected.extend(items)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, Exception) as exc:
            source_errors += 1
            print(f"[source:{name}] ERROR: {exc}", file=sys.stderr)

    deduped = deduplicate_jobs(collected)
    print(f"[dedup] raw={len(collected)} unique={len(deduped)} source_errors={source_errors}")

    if source_errors == len(sources) and not deduped:
        print("[error] All job sources failed; aborting.", file=sys.stderr)
        return 1

    if dry_run:
        for sample in deduped[:5]:
            print(
                f"[DRY-RUN] would upsert: [{sample.source}] {sample.title} @ {sample.company} "
                f"({sample.location}) skills={sample.skills[:6]}"
            )
        print(
            f"[DRY-RUN] skipped DB upsert for {len(deduped)} jobs, match scoring, and email digests. "
            "Pass --apply to execute writes."
        )
        return 0

    supabase = init_supabase()
    if supabase is None:
        print("[error] Valid SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required in --apply mode.", file=sys.stderr)
        return 1

    ai_client = init_gemini()
    upserted_count = 0
    batch_rows: list[dict[str, Any]] = []
    for idx, job in enumerate(deduped):
        emb = try_embed_job(ai_client, job) if idx < 25 else None
        batch_rows.append(job.to_db_row(embedding=emb))

    for start in range(0, len(batch_rows), 50):
        chunk = batch_rows[start : start + 50]
        try:
            supabase.table("jobs").upsert(chunk, on_conflict="url").execute()
            upserted_count += len(chunk)
        except Exception as exc:
            print(f"[warn] Batch upsert failed ({start}:{start + len(chunk)}): {exc}", file=sys.stderr)

    print(f"[db] upserted {upserted_count} jobs")

    profiles_res = (
        supabase.table("profiles")
        .select("id, email, timezone, skills, target_roles, preferred_locations")
        .execute()
    )
    profiles = profiles_res.data or []
    jobs_res = (
        supabase.table("jobs")
        .select("id, title, company, url, location, is_remote, skills")
        .order("created_at", desc=True)
        .limit(300)
        .execute()
    )
    db_jobs = jobs_res.data or []
    jobs_by_id = {j["id"]: j for j in db_jobs}

    resend_key = os.getenv("RESEND_API_KEY")
    from_email = os.getenv("ALERT_FROM_EMAIL")

    for profile in profiles:
        user_id = profile["id"]
        try:
            upserts = []
            for job in db_jobs:
                score, overlap = score_job_for_profile(profile, job)
                if score > 0:
                    upserts.append(
                        {
                            "user_id": user_id,
                            "job_id": job["id"],
                            "score": score,
                            "matched_skills": overlap,
                        }
                    )
            if upserts:
                supabase.table("job_matches").upsert(upserts, on_conflict="user_id,job_id").execute()

            unnotified_res = (
                supabase.table("job_matches")
                .select("job_id, score, matched_skills")
                .eq("user_id", user_id)
                .is_("notified_on", "null")
                .gt("score", 0)
                .order("score", desc=True)
                .limit(digest_limit)
                .execute()
            )
            top_unnotified = unnotified_res.data or []
            if not top_unnotified:
                continue

            if not (resend_key and from_email and profile.get("email")):
                print(f"[notify] skipped user={user_id} (RESEND_API_KEY or ALERT_FROM_EMAIL not set)")
                continue

            enriched = []
            for m in top_unnotified:
                job_info = jobs_by_id.get(m["job_id"])
                if job_info:
                    enriched.append({**job_info, **m})

            if not enriched:
                continue

            tz_name = profile.get("timezone") or "UTC"
            try:
                local_date = datetime.now(ZoneInfo(tz_name)).date().isoformat()
            except Exception:
                local_date = datetime.now(timezone.utc).date().isoformat()

            send_resend_email(
                resend_api_key=resend_key,
                from_email=from_email,
                to_email=profile["email"],
                subject=f"JobPulse AI: {len(enriched)} New Job Matches ({local_date})",
                html_body=build_digest_html(enriched),
            )

            notified_job_ids = [item["job_id"] for item in enriched]
            (
                supabase.table("job_matches")
                .update({"notified_on": local_date})
                .eq("user_id", user_id)
                .in_("job_id", notified_job_ids)
                .execute()
            )
            print(f"[notify] sent {len(enriched)} matches to user={user_id}")
        except Exception as exc:
            print(f"[notify] ERROR for user={user_id}: {exc}", file=sys.stderr)

    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Ingest jobs and send daily digests.")
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Persist ingested jobs/matches to Supabase and send Resend digest emails.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Force dry-run mode (overrides DRY_RUN=false).",
    )
    parser.add_argument("--limit-per-source", type=int, default=35)
    parser.add_argument("--digest-limit", type=int, default=5)
    parser.add_argument(
        "--location",
        default=None,
        help="Optional city/region hint passed to supported sources (or set INGEST_LOCATION).",
    )
    return parser.parse_args(argv)


def main() -> int:
    args = parse_args()
    env_live = os.getenv("DRY_RUN", "true").strip().lower() in {"0", "false", "no"}
    dry_run = True if args.dry_run else not (args.apply or env_live)
    location_hint = (args.location or os.getenv("INGEST_LOCATION") or "").strip() or None
    return run_pipeline(
        dry_run=dry_run,
        limit_per_source=max(1, args.limit_per_source),
        digest_limit=max(1, args.digest_limit),
        location_hint=location_hint,
    )


if __name__ == "__main__":
    raise SystemExit(main())
