/** SERVER-ONLY: turns loaded rows into archive files. Pure — every field written here is on an explicit allowlist. */
import { ArchiveFileSet, assertUuid, json, sha256 } from "./bundle.server";
import { ARCHIVE_LIMITS, LINK_ISSUE_LABEL, type CohortLinkInfo, type CompletenessItem, type LinkIssue, type RecordState } from "./types";
import { computeQA, type ExecOption, type SourceSnapshot, type W12Content } from "@/lib/week12/model";
import { buildWeek12Files } from "@/lib/week12/export.server";
import { buildFiles as buildWeek11Files } from "@/lib/week11/export.server";
import { computeReadiness } from "@/lib/week11/readiness.server";
import { buildPortfolioFiles } from "@/lib/capstone/portfolio.server";
import { normalizeState } from "@/lib/capstone/project-state";
import { getScenarioPublic } from "@/lib/capstone/scenarios/registry.server";

type Row = Record<string, unknown>;
const pick = (row: Row | null | undefined, keys: readonly string[]) => Object.fromEntries(keys.map((k) => [k, row?.[k] ?? null]));
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : null);

export interface StudentIdentity { userId: string; name: string; email: string | null }

/* ================================ Week 12 ================================ */

export interface W12Bundle {
  attempt: Row; reviews: Row[];
  w11: Row | null; w11Evidence: Row[]; w11Reviews: Row[]; w11Actions: Row[]; w11Resets: Row[];
  student: StudentIdentity; link: CohortLinkInfo | null;
}

export interface W12Facts {
  textRevision: number; reviewRevisions: number[]; qaReady: boolean; execOption: string; hasContent: boolean; hasSnapshot: boolean;
  sourceCompleteWhenCopied: boolean; w11Linked: boolean; w11Present: boolean; w11EvidenceCount: number; w11ReviewCount: number;
  w11ChangedSinceSnapshot: boolean | null; videoUrl: string;
}

export function w12QaReady(snapshot: unknown, content: unknown, exec: unknown): boolean {
  try { return computeQA(snapshot as SourceSnapshot, content as W12Content, (exec ?? "") as ExecOption).ready; } catch { return false; }
}

export function w12State(f: Pick<W12Facts, "textRevision" | "reviewRevisions" | "qaReady">): { state: RecordState; detail: string } {
  if (f.reviewRevisions.length) {
    const latest = f.reviewRevisions[f.reviewRevisions.length - 1]!;
    if (latest === f.textRevision) return { state: "evaluated", detail: `Evaluated at text revision ${latest}; the stored content is still at that revision.` };
    return { state: "changed_after_evaluation", detail: `Evaluated at text revision ${latest}; content is now at revision ${f.textRevision}. The platform keeps only the latest content, so the evaluated wording is not separately preserved.` };
  }
  if (f.qaReady) return { state: "qa_complete", detail: "Final QA complete; no evaluation recorded. Week 12 has no in-platform submission record." };
  return { state: "draft", detail: "Working draft; Final QA incomplete and no evaluation recorded." };
}

export function w12Completeness(f: W12Facts): CompletenessItem[] {
  return [
    { key: "w12_content", label: "Week 12 report content", present: f.hasContent },
    { key: "w12_exec_option", label: "Executive option selected", present: f.execOption === "written" || f.execOption === "video", detail: f.execOption || "none chosen" },
    { key: "w12_final_qa", label: "Week 12 Final QA complete", present: f.qaReady },
    { key: "w12_source_snapshot", label: "Frozen Week 11 source snapshot", present: f.hasSnapshot, detail: f.hasSnapshot ? (f.sourceCompleteWhenCopied ? "source complete when copied" : "source was a draft when copied") : "" },
    { key: "w11_attempt", label: "Linked Week 11 attempt record", present: f.w11Present, detail: !f.w11Linked ? "no Week 11 attempt ID stored on the Week 12 record" : f.w11Present ? (f.w11ChangedSinceSnapshot ? "changed since Week 12 copied it" : "") : "linked attempt row not found" },
    { key: "w11_evidence", label: "Week 11 captured evidence", present: f.w11EvidenceCount > 0, detail: `${f.w11EvidenceCount} item(s)` },
    { key: "w11_review", label: "Week 11 instructor review", present: f.w11ReviewCount > 0 },
    { key: "w12_review", label: "Week 12 instructor review", present: f.reviewRevisions.length > 0 },
    ...(f.execOption === "video" ? [{ key: "w12_video_link", label: "Video briefing link (reference only)", present: !!f.videoUrl.trim() }] : []),
  ];
}

export function w12Facts(b: Pick<W12Bundle, "attempt" | "reviews" | "w11" | "w11Evidence" | "w11Reviews">): W12Facts {
  const a = b.attempt;
  const content = (a["content"] ?? null) as Partial<W12Content> | null;
  const snap = (a["source_snapshot"] ?? null) as Partial<SourceSnapshot> | null;
  const exec = str(a["exec_option"]);
  const w11 = b.w11;
  return {
    textRevision: num(a["text_revision"]) ?? 0,
    reviewRevisions: [...b.reviews].sort((x, y) => (str(x["created_at"]) < str(y["created_at"]) ? -1 : 1)).map((r) => num(r["text_revision"]) ?? -1),
    qaReady: w12QaReady(snap, content, exec), execOption: exec,
    hasContent: !!content && Object.keys(content).length > 0, hasSnapshot: !!snap && snap.version === 1,
    sourceCompleteWhenCopied: snap?.sourceComplete === true,
    w11Linked: !!a["source_w11_attempt_id"], w11Present: !!w11, w11EvidenceCount: b.w11Evidence.length, w11ReviewCount: b.w11Reviews.length,
    w11ChangedSinceSnapshot: w11 ? w11["text_revision"] !== a["source_text_revision"] || w11["state_revision"] !== a["source_state_revision"] : null,
    videoUrl: str(content?.video?.url),
  };
}

const W12_ATTEMPT_FIELDS = ["id", "owner_user_id", "status", "source_w11_attempt_id", "source_snapshot_hash", "source_text_revision", "source_state_revision", "source_captured_at", "exec_option", "text_revision", "volunteer_status", "presenter_selected", "presenter_selected_at", "created_at", "updated_at"] as const;
const REVIEW_FIELDS = ["id", "attempt_id", "instructor_id", "scores", "feedback", "text_revision", "created_at"] as const;
const W11_ATTEMPT_FIELDS = ["id", "owner_user_id", "cohort_label", "seed_version", "status", "state_revision", "action_seq", "text_revision", "supersedes_attempt_id", "reset_reason", "created_at", "updated_at", "archived_at"] as const;
const W11_EVIDENCE_FIELDS = ["id", "attempt_id", "evidence_key", "slot", "mission", "title", "snapshot", "content_hash", "captured_revision", "created_at"] as const;
const W11_ACTION_FIELDS = ["id", "seq", "action_type", "actor_kind", "actor_user_id", "request_hash", "created_at"] as const;
const W11_RESET_FIELDS = ["id", "old_attempt_id", "new_attempt_id", "owner_user_id", "actor_user_id", "actor_kind", "reason", "created_at"] as const;

export function addW12Record(set: ArchiveFileSet, b: W12Bundle) {
  const id = assertUuid(b.attempt["id"]);
  const base = ["records", "w12", id];
  const ref = `w12:${id}`;
  const facts = w12Facts(b);
  const version = w12State(facts);
  const completeness = w12Completeness(facts);
  const missing = completeness.filter((c) => !c.present).map((c) => `${c.label}${c.detail ? ` — ${c.detail}` : ""}`);
  const a = b.attempt;
  const content = (a["content"] ?? {}) as W12Content;
  const snap = a["source_snapshot"] as SourceSnapshot;
  const exec = str(a["exec_option"]) as ExecOption;

  set.add([...base, "source", "week12-attempt.json"], json(pick(a, W12_ATTEMPT_FIELDS)), "source_record", ref);
  set.add([...base, "source", "week12-content.json"], json({ note: "Week 12 content as currently stored (latest saved revision).", text_revision: a["text_revision"], content }), "source_record", ref);
  if (facts.hasSnapshot) set.add([...base, "source", "week11-frozen-source-snapshot.json"], json({ note: "Frozen student-safe copy of the Week 11 Case File that Week 12 was written from. storedHash was computed by the application at capture time.", storedHash: a["source_snapshot_hash"], capturedAt: a["source_captured_at"], snapshot: snap }), "source_record", ref);
  set.add([...base, "source", "week12-reviews.json"], json(b.reviews.map((r) => pick(r, REVIEW_FIELDS))), "source_record", ref);

  const video = content?.video;
  const external = exec === "video"
    ? set.sanitizeMeta({ type: "externally_hosted_video", downloaded: false, notice: "EXTERNALLY HOSTED — NOT DOWNLOADED. Only this reference is archived; the video file is not in this archive and its availability is not guaranteed.", url: str(video?.url) || null, platform: str(video?.platform) || null, statedDuration: str(video?.duration) || null, studentConfirmedLinkAccess: video?.accessChecked === true }, `${base.join("/")}/external-references.json`, ref)
    : null;
  if (external) set.add([...base, "external-references.json"], json(external), "archive_metadata", ref);

  let derivedW12 = false;
  if (facts.hasSnapshot) {
    try {
      const files = buildWeek12Files({ snapshot: snap, snapshotHash: str(a["source_snapshot_hash"]), capturedAt: str(a["source_captured_at"]), content, execOption: exec });
      for (const [p, text] of Object.entries(files)) set.add([...base, "derived", ...p.split("/")], text, "derived_artifact", ref);
      derivedW12 = true;
    } catch { missing.push("Generated Week 12 portfolio files — could not be generated from the stored record"); }
  }

  let w11Info: Row | null = null;
  if (b.w11) {
    const w11Id = assertUuid(b.w11["id"]);
    const wbase = [...base, "week11", w11Id];
    set.add([...wbase, "source", "attempt.json"], json(pick(b.w11, W11_ATTEMPT_FIELDS)), "source_record", ref);
    set.add([...wbase, "source", "learner-writing.json"], json({ note: "Student-authored Week 11 writing (answers, findings, case file) as currently stored.", text_revision: b.w11["text_revision"], learner: b.w11["learner"] ?? {} }), "source_record", ref);
    set.add([...wbase, "source", "evidence.json"], json(b.w11Evidence.map((e) => pick(e, W11_EVIDENCE_FIELDS))), "source_record", ref);
    set.add([...wbase, "source", "reviews.json"], json(b.w11Reviews.map((r) => pick(r, REVIEW_FIELDS))), "source_record", ref);
    set.add([...wbase, "source", "action-log.json"], json({ note: "Action log with allowlisted columns only. Result payloads and idempotency keys are omitted.", actions: b.w11Actions.map((x) => pick(x, W11_ACTION_FIELDS)) }), "source_record", ref);
    set.add([...wbase, "source", "reset-log.json"], json(b.w11Resets.map((x) => pick(x, W11_RESET_FIELDS))), "source_record", ref);
    set.flagOmitted(`${wbase.join("/")}/source/action-log.json`, "Week 11 action result payloads and idempotency keys omitted (unreviewed payload columns).", ref);
    set.flagOmitted(`${wbase.join("/")}/source/attempt.json`, "Raw simulator state omitted; student-facing activity is in derived/week-11/labs/evidence/simulator-activity.json.", ref);
    let derivedW11 = false;
    try {
      const state = b.w11["state"] as never, learner = (b.w11["learner"] ?? {}) as never, evidence = b.w11Evidence as never;
      const readiness = computeReadiness(state, learner, evidence);
      const files = buildWeek11Files({ attemptLabel: `attempt ${w11Id.replace(/-/g, "").slice(0, 6).toUpperCase()}`, revision: num(b.w11["state_revision"]) ?? 0, textRevision: num(b.w11["text_revision"]) ?? 0, state, learner, evidence, readiness });
      for (const [p, text] of Object.entries(files)) set.add([...wbase, "derived", ...p.split("/")], text, "derived_artifact", ref);
      derivedW11 = true;
    } catch { missing.push("Generated Week 11 case file and lab files — could not be generated from the stored record"); }
    w11Info = { attemptId: w11Id, status: b.w11["status"], cohortLabel: b.w11["cohort_label"] ?? null, stateRevision: b.w11["state_revision"], textRevision: b.w11["text_revision"], updatedAt: b.w11["updated_at"], archivedAt: b.w11["archived_at"] ?? null, evidenceCount: b.w11Evidence.length, reviewCount: b.w11Reviews.length, derivedFilesGenerated: derivedW11,
      bindingToWeek12: facts.w11ChangedSinceSnapshot ? "CHANGED SINCE SNAPSHOT — the current Week 11 record differs from the revisions Week 12 copied. The frozen snapshot is what Week 12 was written from." : "Current Week 11 revisions match the revisions Week 12 copied." };
  }

  const record = {
    workflow: "w12", recordId: id, student: b.student, cohortLink: cohortLinkMeta(b.link),
    versionState: { state: version.state, detail: version.detail, finalQaComplete: facts.qaReady, formalSubmission: { recorded: false, note: "Week 12 has no in-platform submission record. Downloading a portfolio is not a submission; submission happens in the course system." } },
    sources: {
      week12: { attemptId: id, status: a["status"], textRevision: a["text_revision"], execOption: exec || null, createdAt: a["created_at"], updatedAt: a["updated_at"], reviews: b.reviews.map((r) => ({ reviewId: r["id"], evaluatedTextRevision: r["text_revision"], createdAt: r["created_at"] })), derivedFilesGenerated: derivedW12 },
      frozenWeek11Source: { week11AttemptId: a["source_w11_attempt_id"] ?? null, storedSnapshotSha256: a["source_snapshot_hash"] ?? null, textRevision: a["source_text_revision"], stateRevision: a["source_state_revision"], capturedAt: a["source_captured_at"], completeWhenCopied: facts.sourceCompleteWhenCopied },
      week11Current: w11Info,
    },
    externalReferences: external ? [external] : [],
    completeness, missing,
  };
  const safe = set.sanitizeMeta(record, `${base.join("/")}/record.json`, ref);
  set.add([...base, "record.json"], json({ ...safe, withheldFromThisArchive: "See MANIFEST.json (records[].withheldFromThisArchive and sensitivityReview) — the manifest is authoritative for this export." }), "archive_metadata", ref);
  return safe as Record<string, unknown>;
}

/** A cohort link is written into the archive with its assurance and any integrity issue stated. */
function cohortLinkMeta(link: CohortLinkInfo | null) {
  if (!link) return null;
  return { ...link, usableForCohortExport: !link.issue, issueMeaning: link.issue ? LINK_ISSUE_LABEL[link.issue] : null };
}

/* ================================== PKI ================================== */

export interface PkiBundle {
  project: Row; assignment: Row | null; submission: Row | null; revisions: Row[]; revisionsTruncated: boolean;
  checkpoints: Row[]; evidence: Row[]; feedback: Row[]; defense: Row | null; audit: Row[]; events: Row[];
  student: StudentIdentity; link: CohortLinkInfo | null;
  /** Set when the project's assignment is missing or belongs to a different account. */
  assignmentIssue: LinkIssue | null;
}

export interface PkiFacts {
  revision: number; hasState: boolean; submitted: boolean; reviewState: string; submittedRevision: number | null;
  checkpointCount: number; checkpointReviewed: number; evidenceCount: number; feedbackCount: number; defensePresent: boolean; defenseFinalized: boolean;
}

export function pkiState(f: PkiFacts): { state: RecordState; detail: string } {
  if (!f.submitted) return { state: "draft", detail: "Working state only. No formal submission record exists for this project." };
  const drift = f.submittedRevision !== null && f.submittedRevision !== f.revision ? ` The project is now at revision ${f.revision}; the submission snapshot holds revision ${f.submittedRevision}.` : "";
  if (f.reviewState && f.reviewState !== "submitted") return { state: "evaluated", detail: `Formal submission recorded and reviewed (${f.reviewState}).${drift}` };
  return { state: "submitted", detail: `Formal submission recorded; awaiting review.${drift}` };
}

export function pkiCompleteness(f: PkiFacts): CompletenessItem[] {
  return [
    { key: "pki_state", label: "Project working state", present: f.hasState, detail: `revision ${f.revision}` },
    { key: "pki_submission", label: "Formal submission snapshot", present: f.submitted },
    { key: "pki_submission_review", label: "Submission review", present: f.submitted && f.reviewState !== "submitted" && !!f.reviewState },
    { key: "pki_checkpoints", label: "Stage checkpoints", present: f.checkpointCount > 0, detail: `${f.checkpointCount} recorded, ${f.checkpointReviewed} reviewed` },
    { key: "pki_evidence", label: "Evidence items", present: f.evidenceCount > 0, detail: `${f.evidenceCount} item(s)` },
    { key: "pki_feedback", label: "Stage feedback", present: f.feedbackCount > 0 },
    { key: "pki_defense", label: "Finalized defense record", present: f.defenseFinalized, detail: f.defensePresent && !f.defenseFinalized ? "present but not finalized" : "" },
  ];
}

export function pkiFacts(b: Pick<PkiBundle, "project" | "submission" | "checkpoints" | "evidence" | "feedback" | "defense">): PkiFacts {
  const state = b.project["state"];
  const snap = (b.submission?.["snapshot"] ?? null) as Row | null;
  return {
    revision: num(b.project["revision"]) ?? 0, hasState: !!state && typeof state === "object" && Object.keys(state as object).length > 0,
    submitted: !!b.submission, reviewState: str(b.submission?.["review_state"]), submittedRevision: b.submission ? num(snap?.["revision"]) : null,
    checkpointCount: b.checkpoints.length, checkpointReviewed: b.checkpoints.filter((c) => str(c["review_state"]) && str(c["review_state"]) !== "not_reviewed").length,
    evidenceCount: b.evidence.length, feedbackCount: b.feedback.length, defensePresent: !!b.defense, defenseFinalized: !!b.defense?.["finalized_at"],
  };
}

const PROJECT_FIELDS = ["id", "assignment_id", "owner_id", "scenario_code", "scenario_version", "revision", "created_at", "updated_at"] as const;
const ASSIGNMENT_FIELDS = ["id", "user_id", "scenario_package_id", "scenario_code", "scenario_version", "state", "assigned_by", "is_test", "created_at", "updated_at"] as const;
const SUBMISSION_FIELDS = ["id", "project_id", "owner_id", "snapshot", "defense_notes", "submitted_at", "review_state", "reviewer_id", "reviewer_notes", "rubric"] as const;
const REVISION_FIELDS = ["id", "project_id", "owner_id", "revision", "state", "note", "created_at"] as const;
const CHECKPOINT_FIELDS = ["id", "project_id", "owner_id", "week", "stage", "student_state", "review_state", "reviewer_id", "reviewer_notes", "rubric", "completed_at", "created_at", "updated_at"] as const;
const EVIDENCE_FIELDS = ["id", "project_id", "owner_id", "stage", "week", "title", "body", "created_at"] as const;
const FEEDBACK_FIELDS = ["id", "project_id", "assignment_id", "owner_id", "stage_group", "mark", "body", "reviewer_id", "created_at", "updated_at"] as const;
const DEFENSE_FIELDS = ["id", "project_id", "assignment_id", "owner_id", "reviewer_id", "scheduled_at", "presentation_notes", "panel_questions", "scores", "total_points", "max_points", "outcome", "finalized_at", "created_at", "updated_at"] as const;
const EVENT_FIELDS = ["id", "assignment_id", "event_key", "title", "student_brief", "activated_at", "acknowledged_at", "created_at"] as const;
const AUDIT_DETAIL_KEYS = new Set(["revision", "stage", "stage_group", "mark", "state", "outcome", "total", "max", "files", "from", "to", "result", "ruleVersion", "scenario", "version", "key", "reason", "instance", "id"]);

function auditDetail(detail: unknown) {
  if (!detail || typeof detail !== "object") return {};
  return Object.fromEntries(Object.entries(detail as Row).filter(([k, v]) => AUDIT_DETAIL_KEYS.has(k) && (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= 200))));
}

export function addPkiRecord(set: ArchiveFileSet, b: PkiBundle) {
  const id = assertUuid(b.project["id"]);
  const base = ["records", "pki", id];
  const ref = `pki:${id}`;
  const facts = pkiFacts(b);
  const version = pkiState(facts);
  const completeness = pkiCompleteness(facts);
  const missing = completeness.filter((c) => !c.present).map((c) => `${c.label}${c.detail ? ` — ${c.detail}` : ""}`);

  set.add([...base, "source", "project.json"], json(pick(b.project, PROJECT_FIELDS)), "source_record", ref);
  if (b.assignment) set.add([...base, "source", "assignment.json"], json(pick(b.assignment, ASSIGNMENT_FIELDS)), "source_record", ref);
  else missing.push("Assignment record — not found, or it belongs to a different account and was left out (with its assignment-level audit and scenario events)");
  set.add([...base, "source", "project-working-state.json"], json({ label: "CURRENT WORKING STATE — not a submission. May have changed after any submission or review.", revision: b.project["revision"], updated_at: b.project["updated_at"], state: b.project["state"] ?? {} }), "source_record", ref);
  if (b.submission) set.add([...base, "source", "submission-snapshot.json"], json({ label: "ORIGINAL SUBMISSION SNAPSHOT as stored at submission. A later resubmission replaces this row; only the latest submission is kept by the platform.", ...pick(b.submission, SUBMISSION_FIELDS) }), "source_record", ref);
  const seenRev = new Set<number>();
  for (const r of b.revisions) {
    const n = num(r["revision"]);
    if (n === null || n < 0 || !Number.isInteger(n) || seenRev.has(n)) continue;
    seenRev.add(n);
    set.add([...base, "source", "revisions", `revision-${String(n).padStart(6, "0")}.json`], json(pick(r, REVISION_FIELDS)), "source_record", ref);
  }
  if (b.revisionsTruncated) missing.push(`Revision history — only the ${ARCHIVE_LIMITS.maxPkiRevisionsPerProject} most recent saved revisions are included (limit reached); earlier revisions are NOT in this archive`);
  set.add([...base, "source", "checkpoints.json"], json(b.checkpoints.map((c) => pick(c, CHECKPOINT_FIELDS))), "source_record", ref);
  set.add([...base, "source", "evidence-items.json"], json(b.evidence.map((e) => {
    const payload = e["payload"];
    const has = !!payload && typeof payload === "object" && Object.keys(payload as object).length > 0;
    return { ...pick(e, EVIDENCE_FIELDS), payload: has ? { omitted: true, reason: "Unreviewed payload column omitted pending controlled review.", sha256OfStoredJson: sha256(JSON.stringify(payload)) } : null };
  })), "source_record", ref);
  if (b.evidence.some((e) => e["payload"] && typeof e["payload"] === "object" && Object.keys(e["payload"] as object).length > 0)) set.flagOmitted(`${base.join("/")}/source/evidence-items.json`, "Evidence payload column omitted for one or more items (unreviewed payload).", ref);
  set.add([...base, "source", "stage-feedback.json"], json(b.feedback.map((f) => pick(f, FEEDBACK_FIELDS))), "source_record", ref);
  if (b.defense) set.add([...base, "source", "defense-record.json"], json(pick(b.defense, DEFENSE_FIELDS)), "source_record", ref);
  set.add([...base, "source", "audit-events.json"], json({ note: "Audit events scoped to this project or its assignment. Detail values are limited to an allowlist of short fields.", events: b.audit.map((x) => ({ ...pick(x, ["id", "actor_id", "assignment_id", "project_id", "action", "created_at"]), detail: auditDetail(x["detail"]) })) }), "source_record", ref);
  set.add([...base, "source", "released-scenario-events.json"], json({ note: "Only events released to the student. Instructor notes are never exported.", events: b.events.filter((e) => !!e["activated_at"]).map((e) => pick(e, EVENT_FIELDS)) }), "source_record", ref);

  let derived = false;
  const scenario = getScenarioPublic(str(b.project["scenario_code"]), str(b.project["scenario_version"]));
  if (scenario) {
    try {
      const files = buildPortfolioFiles({
        displayName: b.student.name || null, scenario, state: normalizeState(b.project["state"]),
        evidence: b.evidence.map((e) => ({ stage: str(e["stage"]), week: num(e["week"]), title: str(e["title"]), body: typeof e["body"] === "string" ? e["body"] : null })),
        activatedEvents: b.events.filter((e) => !!e["activated_at"]).map((e) => ({ title: str(e["title"]), studentBrief: str(e["student_brief"]) })),
        submitted: !!b.submission, generatedAt: str(b.project["updated_at"]),
      });
      for (const [p, text] of Object.entries(files)) set.add([...base, "derived", "portfolio", ...p.split("/")], text, "derived_artifact", ref);
      derived = true;
    } catch { missing.push("Generated portfolio files — could not be generated from the stored project state"); }
  } else missing.push("Generated portfolio files — released scenario content is unavailable for this scenario version");

  const snap = (b.submission?.["snapshot"] ?? null) as Row | null;
  const record = {
    workflow: "pki", recordId: id, student: b.student, cohortLink: cohortLinkMeta(b.link), ownershipIssue: b.assignmentIssue ? LINK_ISSUE_LABEL[b.assignmentIssue] : null,
    versionState: { state: version.state, detail: version.detail, formalSubmission: b.submission ? { recorded: true, submissionId: b.submission["id"], submittedAt: b.submission["submitted_at"], submittedRevision: num(snap?.["revision"]), reviewState: b.submission["review_state"] } : { recorded: false, note: "No submission row exists. The project state in this archive is working state and must not be treated as a final submission." } },
    sources: {
      project: { projectId: id, assignmentId: b.project["assignment_id"], scenarioCode: b.project["scenario_code"], scenarioVersion: b.project["scenario_version"], revision: b.project["revision"], createdAt: b.project["created_at"], updatedAt: b.project["updated_at"] },
      assignment: b.assignment ? { state: b.assignment["state"], isTest: b.assignment["is_test"] === true } : null,
      revisionsIncluded: seenRev.size, revisionsTruncated: b.revisionsTruncated,
      checkpoints: b.checkpoints.length, evidenceItems: b.evidence.length, stageFeedback: b.feedback.length, auditEvents: b.audit.length,
      defense: b.defense ? { finalizedAt: b.defense["finalized_at"] ?? null, outcome: b.defense["outcome"] } : null,
      derivedFilesGenerated: derived,
    },
    externalReferences: [], completeness, missing,
  };
  const safe = set.sanitizeMeta(record, `${base.join("/")}/record.json`, ref);
  set.add([...base, "record.json"], json({ ...safe, withheldFromThisArchive: "See MANIFEST.json (records[].withheldFromThisArchive and sensitivityReview) — the manifest is authoritative for this export." }), "archive_metadata", ref);
  return safe as Record<string, unknown>;
}
