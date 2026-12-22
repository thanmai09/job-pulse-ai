export type ApplicationStatus = "saved" | "opened" | "applied" | "interview";

export interface Profile {
  id: string;
  email: string;
  timezone: string;
  target_roles: string[];
  preferred_locations: string[];
  skills: string[];
  resume_text: string | null;
  updated_at: string;
}

export interface Job {
  id: string;
  source: string;
  external_id: string;
  url: string;
  title: string;
  company: string;
  location: string | null;
  is_remote: boolean;
  summary: string | null;
  skills: string[];
  posted_at: string | null;
  created_at: string;
}

export interface JobMatchItem {
  user_id: string;
  job_id: string;
  score: number;
  matched_skills: string[];
  notified_on: string | null;
  created_at: string;
  job: Job | null;
}

export interface ApplicationRecord {
  id: string;
  user_id: string;
  job_id: string;
  status: ApplicationStatus;
  opened_at?: string | null;
  applied_at: string;
}

export interface PendingConfirmJob {
  jobId: string;
  title: string;
  company: string;
  url: string;
  openedAt: string;
}

export interface RagSource {
  scope: string;
  source_ref: string;
  score: number;
  snippet: string;
}

export interface RagMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  lowContext?: boolean;
  sources?: RagSource[];
}
