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

export interface CohortLinkInfo { code: string; basis: LinkBasis; verifiedAt: string; verifiedBy: string; note: string; sourceValue: string | null }

export interface ArchiveListRow {
  workflow: Workflow; recordId: string; ownerId: string; studentName: string; email: string | null;
  state: RecordState; stateDetail: string; recordStatus: string; isTest: boolean;
  cohort: CohortLinkInfo | null;
  /** Cohort label already stored on the linked Week 11 record, if any. A suggestion only — never applied automatically. */
  sourceCohortLabel: string | null;
  completeness: CompletenessItem[]; lastUpdate: string;
}

export interface ArchiveCohort { code: string; title: string; notes: string; createdAt: string; verifiedRecords: number }
export interface ArchiveExportLogRow { id: string; scope: "individual" | "cohort"; cohortCode: string | null; recordCount: number; fileCount: number; manifestSha256: string; archiveSha256: string; createdAt: string; actorId: string }

export interface ArchiveExportResult {
  filename: string; zipBase64: string; manifestJson: string; manifestSha256: string; archiveSha256: string;
  fileCount: number; bytes: number; recordCount: number; exportedAt: string; exportId: string;
  flags: { path: string; level: "withheld" | "review" | "omitted"; reasons: string[] }[];
}

export const INDIVIDUAL_CONFIRM = "EXPORT RECORD";
export const VERIFY_CONFIRM = "VERIFY";
export const REMOVE_CONFIRM = "REMOVE";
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
