/** Capstone Evidence Archive — client-safe types and labels. No learner content or keys live here. */

export type Workflow = "w12" | "pki";
export const WORKFLOW_LABEL: Record<Workflow, string> = {
  w12: "Week 11 → Week 12 Communications Capstone",
  pki: "PKI Capstone workspace",
};

/** How each archived file relates to stored data. */
export type FileKind = "source_record" | "derived_artifact" | "archive_metadata" | "withheld_notice";

/** Version state shown in the list and written to the manifest. Never "submitted" unless a submission row exists. */
export type RecordState = "evaluated" | "changed_after_evaluation" | "submitted" | "qa_complete" | "draft";
export const STATE_LABEL: Record<RecordState, string> = {
  evaluated: "Evaluated / reviewed",
  changed_after_evaluation: "Changed after evaluation",
  submitted: "Formally submitted (not reviewed)",
  qa_complete: "Final QA complete (not evaluated)",
  draft: "Draft / working state",
};

export interface CompletenessItem { key: string; label: string; present: boolean; detail?: string }

export type LinkBasis = "source_cohort_label" | "admin_reviewed" | "roster_review";
export const BASIS_LABEL: Record<LinkBasis, string> = {
  source_cohort_label: "Existing cohort label on the Week 11 record",
  admin_reviewed: "Administrator review of this record",
  roster_review: "Administrator-reviewed roster",
};

export type Assurance = "server_verified" | "legacy_client_write";
export const ASSURANCE_LABEL: Record<Assurance, string> = {
  server_verified: "Server-verified",
  legacy_client_write: "Legacy — recorded before server-only writes",
};

/** Why a cohort link cannot be trusted right now. A flagged link keeps its record out of cohort exports. */
export type LinkIssue = "record_missing" | "owner_mismatch" | "assignment_owner_mismatch";
export const LINK_ISSUE_LABEL: Record<LinkIssue, string> = {
  record_missing: "The linked record no longer exists",
  owner_mismatch: "The student on the link is not the student who owns the stored record",
  assignment_owner_mismatch: "The PKI project's assignment is missing or belongs to a different account",
};

export interface CohortLinkInfo { code: string; basis: LinkBasis; verifiedAt: string; verifiedBy: string; note: string; sourceValue: string | null; assurance: Assurance; issue: LinkIssue | null }

export interface LinkEventRow { id: string; action: "verified" | "withdrawn" | "legacy_import"; workflow: Workflow; recordId: string; ownerId: string; studentName: string; cohortCode: string; basis: string; reason: string; actorId: string; assurance: Assurance; createdAt: string }
export interface DanglingLink { workflow: Workflow; recordId: string; cohortCode: string; issue: LinkIssue; verifiedAt: string }

export interface SensitivityFlag { path: string; level: "withheld" | "omitted"; reasons: string[]; confidence?: "high" | "possible"; locations?: string[]; record?: string | null }

export interface ArchiveListRow {
  workflow: Workflow; recordId: string; ownerId: string; studentName: string; email: string | null;
  state: RecordState; stateDetail: string; recordStatus: string; isTest: boolean;
  /** The active cohort link, if any. `cohort.issue` set means the link is flagged and unusable for cohort export. */
  cohort: CohortLinkInfo | null;
  /** Set when the most recent link for this record was withdrawn. History is kept; the record is unlinked. */
  linkWithdrawn: { code: string; at: string; reason: string } | null;
  /** Cohort label already stored on the linked Week 11 record, if any. A suggestion only — never applied automatically. */
  sourceCohortLabel: string | null;
  completeness: CompletenessItem[]; lastUpdate: string;
}

export interface ArchiveCohort { code: string; title: string; notes: string; createdAt: string; verifiedRecords: number; inconsistentLinks: number; assurance: Assurance }
export interface ArchiveExportLogRow { id: string; scope: "individual" | "cohort"; cohortCode: string | null; recordCount: number; fileCount: number; manifestSha256: string; archiveSha256: string; createdAt: string; actorId: string; assurance: Assurance; withheldCount: number | null; excludedCount: number | null }

export interface ArchiveExportResult {
  filename: string; zipBase64: string; manifestJson: string; manifestSha256: string; archiveSha256: string;
  fileCount: number; bytes: number; recordCount: number; exportedAt: string; exportId: string;
  /** True when anything was withheld or a cohort record was excluded. The archive must not be described as complete. */
  partial: boolean; withheldCount: number;
  excluded: { record: string; issue: LinkIssue }[];
  flags: SensitivityFlag[];
}

export const INDIVIDUAL_CONFIRM = "EXPORT RECORD";
export const VERIFY_CONFIRM = "VERIFY";
export const WITHDRAW_CONFIRM = "WITHDRAW";
export const cohortConfirmPhrase = (code: string) => `EXPORT COHORT ${code}`;
export const COHORT_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/;

/** Evidence this application has no authorized, version-bound integration for. Always listed, never fabricated. */
export const EXTERNAL_EVIDENCE_CHECKLIST = [
  { key: "lab_tracker_grades", label: "Lab Tracker grades and evaluation record", status: "NOT INCLUDED", reason: "No authorized Lab Tracker integration exists in this application. Obtain from Lab Tracker and bind to this export by record ID and export ID." },
  { key: "lab_tracker_commit", label: "Lab Tracker evaluated commit / commit evidence", status: "NOT INCLUDED", reason: "This application does not record which repository commit was evaluated. Record the evaluated commit hash manually." },
  { key: "github_repository", label: "Student GitHub portfolio repository at the evaluated commit", status: "NOT INCLUDED", reason: "No GitHub integration exists. Downloading a portfolio ZIP in this application is not a submission and no repository state is stored here." },
  { key: "nexus_final_report", label: "Nexus approved final report", status: "NOT INCLUDED", reason: "No Nexus integration exists. Verify manually in Nexus and note the manifest SHA-256 of this export against the approved report." },
  { key: "externally_hosted_video", label: "Externally hosted video briefing file (when the video option was chosen)", status: "REFERENCE ONLY", reason: "Only the link, platform and stated duration are stored. The video itself is hosted elsewhere and was not downloaded." },
] as const;

/** Stated in every manifest so reviewers know what is never exported. */
export const EXCLUDED_BY_DESIGN = [
  "Week 11 answer key, readiness predicates and instructor key",
  "PKI scenario instructor guidance, calibration, answer guidance and unreleased or instructor-only event notes",
  "Raw Week 11 simulator state (contains scenario verification values); the student-facing activity export is included instead",
  "Secrets, signing keys, access or refresh tokens, credentials, session data and authentication records",
  "Signed, re-importable PKI project backups (they act as a restore credential for the student account)",
  "Unreviewed free-form payload columns (PKI evidence payload, Week 11 action results, idempotency keys)",
  "Records belonging to any other learner, instructor or administrator",
] as const;

/** Hard limits of one export. Stated in every manifest and on the archive screen. */
export const ARCHIVE_LIMITS = { maxRecordsPerExport: 120, maxArchiveBytes: 30 * 1024 * 1024, maxPkiRevisionsPerProject: 300 } as const;

/** What pattern screening can and cannot do. Stated wherever withheld content is reported. */
export const SCREENING_LIMITS = [
  "Screening looks for known secret formats, credential-style wording and credential-style field names. It is pattern matching, not understanding.",
  "It can miss a secret written in an unusual form, split across fields, encoded, or shown inside a pasted screenshot description. A clean result is not proof that no secret is present.",
  "It also withholds harmless text that merely looks like a credential, such as a student quoting an example password in a lab note. That is intended: doubtful content is held back, not released.",
  "A person must still review archives before they leave restricted storage, and withheld items are reviewed in the source system, never through this screen.",
] as const;
