// Shared data shapes. Column names match supabase/schema.sql exactly.

export const STAGES = ['new', 'screening', 'interview', 'offer', 'joined', 'rejected'] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  new: 'New',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  joined: 'Joined',
  rejected: 'Rejected',
};

export const JOB_STATUSES = ['open', 'on_hold', 'closed'] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const JOB_STATUS_LABEL: Record<JobStatus, string> = {
  open: 'Open',
  on_hold: 'On hold',
  closed: 'Closed',
};

export interface Candidate {
  id: string;
  full_name: string;
  phone: string | null;
  email: string | null;
  location: string | null;
  job_title: string | null; // current designation
  current_company: string | null;
  skills: string[];
  total_exp_years: number | null;
  current_ctc_lpa: number | null;
  expected_ctc_lpa: number | null;
  notice_days: number | null;
  source: string | null;
  stage: Stage;
  resume_path: string | null;
  resume_name: string | null;
  notes: string | null;
  next_follow_up: string | null; // YYYY-MM-DD
  created_at: string; // ISO
  updated_at: string; // ISO
}

/** Fields the UI may set. id/timestamps/resume_* are managed by the api. */
export type CandidateInput = Partial<
  Omit<Candidate, 'id' | 'created_at' | 'updated_at' | 'resume_path' | 'resume_name'>
> & { full_name?: string };

export interface Job {
  id: string;
  client_name: string;
  title: string;
  location: string | null;
  openings: number;
  status: JobStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
}
export type JobInput = Partial<Omit<Job, 'id' | 'created_at' | 'updated_at'>>;

export interface CandidateJob {
  id: string;
  candidate_id: string;
  job_id: string;
  stage: Stage;
  created_at: string;
  updated_at: string;
}

/** A link row joined with its job (candidate detail) or its candidate (job detail). */
export interface CandidateJobWithJob extends CandidateJob { job: Job }
export interface CandidateJobWithCandidate extends CandidateJob { candidate: Candidate }

export interface CandidateFilter {
  q?: string; // name / email / phone / company / role, case-insensitive contains
  skill?: string; // one skill, case-insensitive exact tag match
  minExp?: number;
  maxExp?: number;
  stage?: Stage;
  location?: string; // contains, case-insensitive
  jobId?: string; // linked to this job
  sort?: 'updated' | 'created' | 'name' | 'follow_up';
}

export interface DashboardData {
  stageCounts: Record<Stage, number>;
  total: number;
  recent: Candidate[]; // newest 8 by created_at
  followUps: Candidate[]; // next_follow_up <= today, earliest first
  openJobs: number;
}

export interface ImportResult {
  created: number;
  skipped: { row: number; reason: string }[];
}

export const RESUME_MAX_BYTES = 5 * 1024 * 1024;
export const RESUME_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export const ROLES = ['admin', 'recruiter'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', recruiter: 'Recruiter' };
export const PASSWORD_MIN = 10;

/** One CRM user, as the admin sees it on the Users page. */
export interface AppUser {
  id: string; // auth user id
  email: string;
  role: Role;
  disabled: boolean;
  created_at: string; // ISO
  last_sign_in_at: string | null; // ISO, null = never signed in
}

/** The signed-in user's own access. role null = signed in but not allowed (not listed, or disabled). */
export interface Me {
  id: string;
  email: string;
  role: Role | null;
}

/** Thrown by the api with a message that is safe to show the user. */
export class ApiError extends Error {}

export interface Api {
  // auth
  session(): Promise<{ email: string } | null>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  onAuthChange(cb: (signedIn: boolean) => void): () => void;
  me(): Promise<Me | null>; // null = signed out
  changeMyPassword(newPassword: string): Promise<void>; // >= PASSWORD_MIN chars

  // users (admin only; the server refuses everyone else)
  listUsers(): Promise<AppUser[]>;
  createUser(email: string, tempPassword: string, role: Role): Promise<AppUser>;
  setUserRole(userId: string, role: Role): Promise<AppUser>;
  resetUserPassword(userId: string, tempPassword: string): Promise<void>;
  setUserDisabled(userId: string, disabled: boolean): Promise<AppUser>;
  removeUser(userId: string): Promise<void>;

  // candidates
  listCandidates(f?: CandidateFilter): Promise<Candidate[]>;
  getCandidate(id: string): Promise<Candidate | null>;
  createCandidate(c: CandidateInput & { full_name: string }): Promise<Candidate>;
  updateCandidate(id: string, c: CandidateInput): Promise<Candidate>;
  deleteCandidate(id: string): Promise<void>; // also removes its resume file
  allSkills(): Promise<string[]>; // distinct, sorted, for filter suggestions

  // resume
  uploadResume(candidateId: string, file: File): Promise<Candidate>; // replaces any old file
  resumeUrl(candidateId: string): Promise<string>; // short-lived signed URL (60 s)
  removeResume(candidateId: string): Promise<Candidate>;

  // jobs
  listJobs(): Promise<Job[]>;
  getJob(id: string): Promise<Job | null>;
  createJob(j: JobInput & { client_name: string; title: string }): Promise<Job>;
  updateJob(id: string, j: JobInput): Promise<Job>;
  deleteJob(id: string): Promise<void>;

  // links
  linksForCandidate(candidateId: string): Promise<CandidateJobWithJob[]>;
  linksForJob(jobId: string): Promise<CandidateJobWithCandidate[]>;
  linkCandidate(candidateId: string, jobId: string, stage?: Stage): Promise<CandidateJob>;
  setLinkStage(linkId: string, stage: Stage): Promise<CandidateJob>;
  unlink(linkId: string): Promise<void>;

  // dashboard + import/export
  dashboard(today?: string): Promise<DashboardData>;
  exportCsv(f?: CandidateFilter): Promise<string>; // UTF-8 with BOM, Excel-safe
  importCsv(text: string): Promise<ImportResult>;
}
