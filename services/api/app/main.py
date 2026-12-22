import base64
import io
import json
import math
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from docx import Document
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from pypdf import PdfReader
from supabase import Client, create_client

APP_DIR = Path(__file__).resolve().parent
API_DIR = APP_DIR.parent
ROOT_DIR = API_DIR.parents[1]

# Load repo-root .env, then service-local .env (override=True so .env edits apply on reload)
for env_path in (ROOT_DIR / ".env", API_DIR / ".env"):
    if env_path.exists():
        load_dotenv(dotenv_path=env_path, override=True)

SUPABASE_URL = (os.getenv("SUPABASE_URL") or os.getenv("NEXT_PUBLIC_SUPABASE_URL") or "").strip()
SUPABASE_SERVICE_KEY = (
    os.getenv("SUPABASE_SERVICE_ROLE_KEY") or os.getenv("SUPABASE_SERVICE_KEY") or ""
).strip()
GEMINI_API_KEY = (os.getenv("GEMINI_API_KEY") or "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
EMBEDDING_MODEL = os.getenv("GEMINI_EMBEDDING_MODEL", "gemini-embedding-001")
EMBEDDING_DIM = 768

raw_origins = os.getenv("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
ALLOWED_ORIGINS = [origin.strip() for origin in raw_origins.split(",") if origin.strip()]


def _extract_jwt_role(token: str) -> str | None:
    """Decode JWT payload role claim without verifying signature (diagnostics only)."""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    try:
        padded = parts[1] + "=" * (-len(parts[1]) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        role = payload.get("role")
        return str(role) if role else None
    except Exception:
        return None


def init_supabase_client() -> Client | None:
    """Initialize Supabase service-role client without crashing startup on invalid keys."""
    if not SUPABASE_URL or not SUPABASE_SERVICE_KEY:
        return None
    role = _extract_jwt_role(SUPABASE_SERVICE_KEY)
    if role and role != "service_role":
        print(
            f"[warning] SUPABASE_SERVICE_ROLE_KEY has JWT role '{role}', expected 'service_role'; "
            "RLS-protected writes may fail."
        )
    try:
        client = create_client(SUPABASE_URL, SUPABASE_SERVICE_KEY)
        client.postgrest.auth(SUPABASE_SERVICE_KEY)
        return client
    except Exception as exc:
        print(f"[warning] Failed to initialize Supabase client: {exc}")
        return None


def init_ai_client() -> genai.Client | None:
    """Initialize Gemini client safely."""
    if not GEMINI_API_KEY:
        return None
    try:
        return genai.Client(api_key=GEMINI_API_KEY)
    except Exception as exc:
        print(f"[warning] Failed to initialize Gemini client: {exc}")
        return None


supabase: Client | None = init_supabase_client()
ai_client = init_ai_client()

app = FastAPI(title="JobPulse AI API", version="0.3.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "by", "do", "for", "from",
    "how", "i", "in", "is", "it", "me", "my", "of", "on", "or", "the",
    "to", "what", "which", "who", "with", "you", "your",
}

GLOBAL_KNOWLEDGE_DOCS: list[dict[str, str]] = [
    {
        "source_ref": "faq:daily-apply-counter",
        "content": (
            "JobPulse AI Daily Apply Counter FAQ: Clicking Apply on a job card opens the "
            "external application URL and records an entry with status 'applied' in the "
            "applications table. The counter calls the Postgres function get_daily_apply_count, "
            "which counts today's applied jobs using the timezone configured on your profile "
            "(default Asia/Kolkata)."
        ),
    },
    {
        "source_ref": "faq:resume-matching",
        "content": (
            "JobPulse AI Resume Parsing & Matching FAQ: Uploading a PDF or DOCX resume "
            "extracts text, parses normalized lowercase skills, target roles, and preferred "
            "locations with Gemini, and stores a 768-dimensional resume embedding in profiles. "
            "Job matching scores open jobs in job_matches using skill overlap and optional "
            "semantic similarity."
        ),
    },
    {
        "source_ref": "faq:daily-digest",
        "content": (
            "JobPulse AI Daily Digest FAQ: The automated cron script scripts/ingest_and_notify.py "
            "(scheduled via .github/workflows/daily-digest.yml) fetches fresh remote and tech jobs, "
            "deduplicates them by URL and (source, external_id), computes user matches, and emails "
            "top unnotified matches once per day via Resend."
        ),
    },
    {
        "source_ref": "market:ats-resume-tips",
        "content": (
            "Job Market & ATS Tips: Include exact lowercase technology names in your resume "
            "(for example python, fastapi, next.js, typescript, postgresql, docker) because "
            "both ATS parsers and JobPulse skill matching rely on clear skill tokens. Quantify "
            "latency, throughput, or user impact in 1-2 bullet points per role."
        ),
    },
    {
        "source_ref": "market:application-strategy",
        "content": (
            "Application Strategy Tips: Prioritize roles where you match 60% or more of core "
            "skills, apply early within 24-48 hours of posting, and keep a steady daily "
            "application cadence (3 to 5 targeted applications per day) rather than mass applying."
        ),
    },
]


class RagAskRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    question: str = Field(..., min_length=1, max_length=2000)
    top_k: int = Field(default=5, ge=1, le=10)


class RagSource(BaseModel):
    scope: str
    source_ref: str
    score: float
    snippet: str


class RagAskResponse(BaseModel):
    answer: str
    low_context: bool
    sources: list[RagSource]


def extract_text(filename: str, content: bytes) -> str:
    """Extract plain text from an uploaded PDF or DOCX file."""
    lower = filename.lower()
    if lower.endswith(".pdf"):
        reader = PdfReader(io.BytesIO(content))
        return "\n".join(page.extract_text() or "" for page in reader.pages).strip()
    if lower.endswith(".docx"):
        doc = Document(io.BytesIO(content))
        return "\n".join(p.text for p in doc.paragraphs).strip()
    raise HTTPException(status_code=400, detail="Only PDF and DOCX files are supported.")


def extract_resume_json(text: str) -> dict[str, list[str]]:
    """Use Gemini to extract structured skills, target roles, and locations."""
    if not ai_client:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured.")
    prompt = (
        "Extract structured job-matching data from this resume. "
        "Return ONLY valid JSON with keys: "
        '"skills" (array of concise lowercase strings), '
        '"target_roles" (array of strings), '
        '"preferred_locations" (array of strings).\n\n'
        f"Resume:\n{text[:12000]}"
    )
    resp = ai_client.models.generate_content(
        model=GEMINI_MODEL,
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    raw = json.loads(resp.text or "{}")
    skills = sorted({str(s).strip().lower() for s in raw.get("skills", []) if str(s).strip()})
    target_roles = [str(r).strip() for r in raw.get("target_roles", []) if str(r).strip()]
    preferred_locations = [str(loc).strip() for loc in raw.get("preferred_locations", []) if str(loc).strip()]
    return {
        "skills": skills,
        "target_roles": target_roles,
        "preferred_locations": preferred_locations,
    }


def embed_text(text: str) -> list[float]:
    """Generate a 768-dimension embedding vector via Gemini embedding model."""
    if not ai_client:
        raise HTTPException(status_code=500, detail="GEMINI_API_KEY is not configured.")
    resp = ai_client.models.embed_content(
        model=EMBEDDING_MODEL,
        contents=text[:8000],
        config=types.EmbedContentConfig(output_dimensionality=EMBEDDING_DIM),
    )
    return list(resp.embeddings[0].values)


def safe_embed_text(text: str) -> list[float] | None:
    """Best-effort embedding generation that returns None when unavailable."""
    if not ai_client or not text.strip():
        return None
    try:
        return embed_text(text)
    except Exception:
        return None


def parse_embedding(raw: Any) -> list[float] | None:
    """Parse pgvector output (list or '[...]' string) into a float list."""
    if raw is None:
        return None
    if isinstance(raw, list):
        try:
            return [float(x) for x in raw]
        except (TypeError, ValueError):
            return None
    if isinstance(raw, str):
        stripped = raw.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            try:
                return [float(x) for x in json.loads(stripped)]
            except (TypeError, ValueError, json.JSONDecodeError):
                return None
    return None


def cosine_similarity(vec_a: list[float], vec_b: list[float]) -> float:
    """Compute cosine similarity between two equal-length vectors."""
    if not vec_a or not vec_b or len(vec_a) != len(vec_b):
        return 0.0
    dot = sum(a * b for a, b in zip(vec_a, vec_b))
    norm_a = math.sqrt(sum(a * a for a in vec_a))
    norm_b = math.sqrt(sum(b * b for b in vec_b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return dot / (norm_a * norm_b)


def tokenize(text: str) -> set[str]:
    """Tokenize text into meaningful lowercase alphanumeric terms."""
    tokens = re.findall(r"[a-z0-9][a-z0-9.+_-]*", text.lower())
    return {t for t in tokens if len(t) > 1 and t not in STOPWORDS}


def lexical_overlap_score(query: str, content: str) -> float:
    """Compute normalized token overlap between a query and chunk content."""
    q_tokens = tokenize(query)
    if not q_tokens:
        return 0.0
    c_tokens = tokenize(content)
    if not c_tokens:
        return 0.0
    return len(q_tokens & c_tokens) / len(q_tokens)


def ensure_global_rag_chunks() -> None:
    """Seed global FAQs/market tips into rag_chunks and backfill missing embeddings."""
    if not supabase:
        return
    existing_res = (
        supabase.table("rag_chunks")
        .select("id, source_ref, content, embedding")
        .eq("scope", "global")
        .execute()
    )
    existing_rows = existing_res.data or []
    existing_refs = {row.get("source_ref") for row in existing_rows}
    missing = [doc for doc in GLOBAL_KNOWLEDGE_DOCS if doc["source_ref"] not in existing_refs]
    if missing:
        rows = [
            {
                "scope": "global",
                "user_id": None,
                "source_ref": doc["source_ref"],
                "content": doc["content"],
                "embedding": safe_embed_text(doc["content"]),
            }
            for doc in missing
        ]
        supabase.table("rag_chunks").insert(rows).execute()

    for row in existing_rows:
        if row.get("embedding") is None and row.get("content"):
            emb = safe_embed_text(str(row["content"]))
            if emb is not None:
                supabase.table("rag_chunks").update({"embedding": emb}).eq("id", row["id"]).execute()


def sync_user_resume_rag(user_id: str, resume_text: str, parsed: dict[str, Any]) -> None:
    """Refresh user-scoped resume chunk in rag_chunks."""
    if not supabase:
        return
    skills = ", ".join(parsed.get("skills") or []) or "none listed"
    roles = ", ".join(parsed.get("target_roles") or []) or "none listed"
    locations = ", ".join(parsed.get("preferred_locations") or []) or "none listed"
    content = (
        f"User Profile & Resume Summary:\n"
        f"- Skills: {skills}\n"
        f"- Target Roles: {roles}\n"
        f"- Preferred Locations: {locations}\n"
        f"- Resume Excerpt: {resume_text[:4000]}"
    )
    (
        supabase.table("rag_chunks")
        .delete()
        .eq("scope", "user")
        .eq("user_id", user_id)
        .eq("source_ref", "resume:profile")
        .execute()
    )
    supabase.table("rag_chunks").insert(
        {
            "scope": "user",
            "user_id": user_id,
            "source_ref": "resume:profile",
            "content": content,
            "embedding": safe_embed_text(content),
        }
    ).execute()


def sync_user_matches_rag(user_id: str) -> None:
    """Refresh user-scoped top job matches chunk in rag_chunks."""
    if not supabase:
        return
    matches_res = (
        supabase.table("job_matches")
        .select("job_id, score, matched_skills")
        .eq("user_id", user_id)
        .order("score", desc=True)
        .limit(10)
        .execute()
    )
    matches = matches_res.data or []
    (
        supabase.table("rag_chunks")
        .delete()
        .eq("scope", "user")
        .eq("user_id", user_id)
        .eq("source_ref", "matches:top")
        .execute()
    )
    if not matches:
        return

    job_ids = [m["job_id"] for m in matches]
    jobs_res = (
        supabase.table("jobs")
        .select("id, title, company, location, is_remote, skills")
        .in_("id", job_ids)
        .execute()
    )
    jobs_by_id = {j["id"]: j for j in (jobs_res.data or [])}

    lines = ["Top Ranked Job Matches for User:"]
    for idx, match in enumerate(matches, start=1):
        job = jobs_by_id.get(match["job_id"])
        if not job:
            continue
        pct = round(float(match.get("score") or 0.0) * 100)
        matched_skills = ", ".join(match.get("matched_skills") or []) or "none"
        all_skills = set(s.lower() for s in (job.get("skills") or []))
        missing = sorted(all_skills - set(s.lower() for s in (match.get("matched_skills") or [])))
        missing_str = ", ".join(missing[:8]) if missing else "none"
        loc = "Remote" if job.get("is_remote") else (job.get("location") or "Unspecified")
        lines.append(
            f"{idx}. {job.get('title')} at {job.get('company')} ({loc}) — "
            f"Match: {pct}%, Matched Skills: [{matched_skills}], Missing Skills: [{missing_str}]"
        )

    content = "\n".join(lines)
    supabase.table("rag_chunks").insert(
        {
            "scope": "user",
            "user_id": user_id,
            "source_ref": "matches:top",
            "content": content,
            "embedding": safe_embed_text(content),
        }
    ).execute()


def ensure_user_rag_synced(user_id: str) -> None:
    """Backfill user-scoped RAG chunks from existing profile/matches if absent."""
    if not supabase:
        return
    existing = (
        supabase.table("rag_chunks")
        .select("source_ref")
        .eq("scope", "user")
        .eq("user_id", user_id)
        .execute()
    )
    refs = {row.get("source_ref") for row in (existing.data or [])}
    if "resume:profile" not in refs:
        prof = (
            supabase.table("profiles")
            .select("resume_text, skills, target_roles, preferred_locations")
            .eq("id", user_id)
            .limit(1)
            .execute()
        )
        if prof.data:
            row = prof.data[0]
            if row.get("resume_text") or row.get("skills"):
                sync_user_resume_rag(user_id, row.get("resume_text") or "", row)
    if "matches:top" not in refs:
        sync_user_matches_rag(user_id)


@app.get("/health")
def health() -> dict[str, Any]:
    """Health check endpoint reporting service and dependency configuration."""
    return {
        "status": "ok",
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "supabase_configured": bool(supabase),
        "gemini_configured": bool(ai_client),
    }


@app.post("/api/resume/parse")
async def parse_resume(user_id: str = Form(...), file: UploadFile = File(...)) -> dict[str, Any]:
    """Parse an uploaded PDF/DOCX resume, store signals + embedding, and sync RAG context."""
    if not supabase or not ai_client:
        raise HTTPException(
            status_code=500,
            detail="Server environment keys (SUPABASE_* / GEMINI_API_KEY) are missing.",
        )

    raw = await file.read()
    text = extract_text(file.filename or "", raw)
    if not text:
        raise HTTPException(status_code=400, detail="Could not extract text from file.")

    parsed = extract_resume_json(text)
    embedding = embed_text(text)

    existing_profile = (
        supabase.table("profiles")
        .select("id")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    if not existing_profile.data:
        raise HTTPException(
            status_code=404,
            detail="Profile not found for user_id. Visit /profile first to initialize your profile.",
        )

    supabase.table("profiles").update(
        {
            "resume_text": text[:20000],
            "skills": parsed.get("skills", []),
            "target_roles": parsed.get("target_roles", []),
            "preferred_locations": parsed.get("preferred_locations", []),
            "resume_embedding": embedding,
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
    ).eq("id", user_id).execute()

    sync_user_resume_rag(user_id, text, parsed)

    return {"status": "parsed", "extracted": parsed}


CITY_ALIASES: dict[str, tuple[str, ...]] = {
    "bengaluru": ("bengaluru", "bangalore"),
    "bangalore": ("bengaluru", "bangalore"),
    "delhi ncr": ("delhi ncr", "delhi", "new delhi", "ncr", "gurgaon", "gurugram", "noida"),
    "mumbai": ("mumbai", "bombay"),
    "chennai": ("chennai", "madras"),
}


def job_matches_location(
    job: dict[str, Any],
    location: str | None = None,
    remote_only: bool = False,
    include_remote: bool = False,
) -> bool:
    """Strictly match a job against remote_only and/or city location filters without fallback."""
    loc_text = str(job.get("location") or "").strip().lower()
    is_remote_job = bool(job.get("is_remote")) or ("remote" in loc_text)

    if remote_only:
        return is_remote_job

    target = (location or "").strip().lower()
    if not target or target in {"all", "all locations", "worldwide", "any"}:
        return True

    if target == "remote":
        return is_remote_job

    aliases = CITY_ALIASES.get(target, (target,))
    city_hit = any(alias in loc_text for alias in aliases)
    if include_remote:
        return city_hit or is_remote_job
    return city_hit


@app.post("/api/jobs/match/{user_id}")
def match_jobs(
    user_id: str,
    location: str | None = Query(default=None),
    remote_only: bool = Query(default=False),
    include_remote: bool = Query(default=False),
) -> dict[str, Any]:
    """Score available jobs against a user's profile skills and resume embedding."""
    if not supabase:
        raise HTTPException(status_code=500, detail="Supabase environment keys are missing.")

    profile_res = (
        supabase.table("profiles")
        .select("skills, target_roles, resume_embedding")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    if not profile_res.data:
        raise HTTPException(status_code=404, detail="Profile not found for user_id.")

    profile = profile_res.data[0]
    user_skills = {str(s).strip().lower() for s in (profile.get("skills") or []) if str(s).strip()}
    resume_emb = parse_embedding(profile.get("resume_embedding"))

    jobs_res = (
        supabase.table("jobs")
        .select("id, title, company, url, location, is_remote, skills, embedding")
        .execute()
    )
    has_location_filter = bool(remote_only or (location and location.strip().lower() not in {"", "all", "all locations"}))

    upserts = []
    scored_matches: list[dict[str, Any]] = []
    for job in jobs_res.data or []:
        if has_location_filter and not job_matches_location(
            job, location=location, remote_only=remote_only, include_remote=include_remote
        ):
            continue

        job_skills = {str(s).strip().lower() for s in (job.get("skills") or []) if str(s).strip()}
        overlap = sorted(user_skills & job_skills)
        skill_score = (len(overlap) / max(len(job_skills), 1)) if job_skills else 0.0

        job_emb = parse_embedding(job.get("embedding"))
        if resume_emb and job_emb:
            sem_score = max(0.0, cosine_similarity(resume_emb, job_emb))
            blended = (0.7 * skill_score + 0.3 * sem_score) if job_skills else sem_score
        else:
            blended = skill_score

        final_score = round(min(max(blended, 0.0), 1.0), 3)
        upserts.append(
            {
                "user_id": user_id,
                "job_id": job["id"],
                "score": final_score,
                "matched_skills": overlap,
            }
        )
        scored_matches.append(
            {
                "job_id": job["id"],
                "title": job.get("title"),
                "company": job.get("company"),
                "url": job.get("url"),
                "location": job.get("location"),
                "is_remote": bool(job.get("is_remote")),
                "score": final_score,
                "matched_skills": overlap,
            }
        )

    if upserts:
        supabase.table("job_matches").upsert(upserts, on_conflict="user_id,job_id").execute()

    sync_user_matches_rag(user_id)
    scored_matches.sort(key=lambda m: m["score"], reverse=True)

    return {
        "status": "matched",
        "jobs_scored": len(upserts),
        "location": location,
        "remote_only": remote_only,
        "matches": scored_matches,
    }


@app.get("/api/jobs/matches/{user_id}")
def get_job_matches(
    user_id: str,
    location: str | None = Query(default=None),
    remote_only: bool = Query(default=False),
    include_remote: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=500),
) -> dict[str, Any]:
    """Return user's ranked job matches strictly filtered by location/remote_only."""
    if not supabase:
        raise HTTPException(status_code=500, detail="Supabase environment keys are missing.")

    matches_res = (
        supabase.table("job_matches")
        .select("user_id, job_id, score, matched_skills, notified_on, created_at")
        .eq("user_id", user_id)
        .order("score", desc=True)
        .limit(limit)
        .execute()
    )
    matches = matches_res.data or []
    if not matches:
        return {"matches": [], "total": 0, "location": location, "remote_only": remote_only}

    job_ids = [m["job_id"] for m in matches]
    jobs_res = (
        supabase.table("jobs")
        .select("id, source, external_id, url, title, company, location, is_remote, summary, skills, posted_at, created_at")
        .in_("id", job_ids)
        .execute()
    )
    jobs_by_id = {j["id"]: j for j in (jobs_res.data or [])}

    filtered: list[dict[str, Any]] = []
    for m in matches:
        job = jobs_by_id.get(m["job_id"])
        if not job:
            continue
        if not job_matches_location(
            job, location=location, remote_only=remote_only, include_remote=include_remote
        ):
            continue
        filtered.append({**m, "job": job})

    return {
        "matches": filtered,
        "total": len(filtered),
        "location": location,
        "remote_only": remote_only,
    }


@app.post("/api/rag/ask", response_model=RagAskResponse)
def ask_rag(req: RagAskRequest) -> RagAskResponse:
    """Answer a question using global FAQs/tips and user-scoped resume/match chunks."""
    question = req.question.strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    chunks: list[dict[str, Any]] = []
    if supabase:
        ensure_global_rag_chunks()
        ensure_user_rag_synced(req.user_id)

        global_res = (
            supabase.table("rag_chunks")
            .select("scope, source_ref, content, embedding")
            .eq("scope", "global")
            .execute()
        )
        user_res = (
            supabase.table("rag_chunks")
            .select("scope, source_ref, content, embedding")
            .eq("scope", "user")
            .eq("user_id", req.user_id)
            .execute()
        )
        chunks.extend(global_res.data or [])
        chunks.extend(user_res.data or [])
    else:
        chunks.extend(
            {
                "scope": "global",
                "source_ref": doc["source_ref"],
                "content": doc["content"],
                "embedding": None,
            }
            for doc in GLOBAL_KNOWLEDGE_DOCS
        )

    if not chunks:
        return RagAskResponse(
            answer=(
                "I do not have enough indexed context yet to answer that. "
                "Please upload your resume and run job matching first."
            ),
            low_context=True,
            sources=[],
        )

    query_emb = safe_embed_text(question)
    scored: list[tuple[float, float, float, dict[str, Any]]] = []
    for chunk in chunks:
        content = chunk.get("content") or ""
        lex = lexical_overlap_score(question, content)
        chunk_emb = parse_embedding(chunk.get("embedding"))
        cos = max(0.0, cosine_similarity(query_emb, chunk_emb)) if (query_emb and chunk_emb) else 0.0
        combined = (0.85 * cos + 0.15 * lex) if (query_emb and chunk_emb) else lex
        scored.append((combined, cos, lex, chunk))

    scored.sort(key=lambda item: item[0], reverse=True)
    top_items = scored[: req.top_k]
    best_combined, best_cos, best_lex, _ = top_items[0]

    # Explicit low-context fallback when neither semantic nor lexical signal is strong enough
    has_signal = (best_cos >= 0.45) or (best_lex >= 0.25) or (best_combined >= 0.42)
    if not has_signal:
        return RagAskResponse(
            answer=(
                "I don't have enough grounded context in your profile, job matches, or the "
                "JobPulse knowledge base to answer that reliably. Try asking about your "
                "matched roles, missing skills, resume signals, daily apply tracking, or ATS tips."
            ),
            low_context=True,
            sources=[],
        )

    relevant = [
        item for item in top_items if item[1] >= 0.28 or item[2] >= 0.15 or item[0] >= 0.28
    ] or top_items[:1]

    sources = [
        RagSource(
            scope=str(item[3].get("scope") or "global"),
            source_ref=str(item[3].get("source_ref") or "unknown"),
            score=round(float(item[0]), 3),
            snippet=(item[3].get("content") or "")[:220],
        )
        for item in relevant
    ]

    context_block = "\n\n".join(
        f"[{item[3].get('scope')}:{item[3].get('source_ref')}]\n{item[3].get('content')}"
        for item in relevant
    )

    if not ai_client:
        fallback_text = " ".join((item[3].get("content") or "")[:300] for item in relevant[:2])
        return RagAskResponse(
            answer=f"(Gemini key not configured — grounded context excerpt): {fallback_text}",
            low_context=False,
            sources=sources,
        )

    system_prompt = (
        "You are JobPulse AI Assistant. Answer the user's question concisely using ONLY the "
        "retrieved context below. Cite source tags like [user:matches:top] or [faq:daily-apply-counter] "
        "when helpful. If the retrieved context does not contain the answer, explicitly say you do not "
        "have enough context and do NOT invent jobs, companies, skills, or numbers."
    )
    resp = ai_client.models.generate_content(
        model=GEMINI_MODEL,
        contents=f"{system_prompt}\n\nRetrieved Context:\n{context_block}\n\nUser Question:\n{question}",
    )
    answer_text = (resp.text or "").strip()
    if not answer_text:
        return RagAskResponse(
            answer="I could not generate a grounded answer from the available context.",
            low_context=True,
            sources=sources,
        )

    return RagAskResponse(answer=answer_text, low_context=False, sources=sources)
