/**
 * SERVER-ONLY: Evidence Archive authorization and reads.
 * Every read uses the signed-in caller's own client, so database access rules still apply to the administrator.
 * The service-role client is never used here; the archive's own writes go through trusted.server.ts only.
 */
import { ARCHIVE_LIMITS, type Assurance, type CohortLinkInfo, type LinkBasis, type LinkIssue, type Workflow } from "./types";
import type { PkiBundle, StudentIdentity, W12Bundle } from "./records.server";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Db = { from: (table: string) => any };
type Row = Record<string, unknown>;

/** Administrator only. Instructors and students are refused; a failed role read is a refusal. */
export async function requireAdmin(db: Db, userId: string): Promise<void> {
  if (!userId) throw new Error("Forbidden");
  const { data, error } = await db.from("user_roles").select("role").eq("user_id", userId);
  if (error || !Array.isArray(data) || !data.some((r: { role?: string }) => r.role === "admin")) throw new Error("Forbidden");
}

const PAGE = 1000;
/** Reads every matching row. A failed read is an error, never an empty result. */
export async function readAll(query: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, what: string, max = 20000): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; from < max; ) {
    const { data, error } = await query(from, Math.min(from + PAGE, max) - 1);
    if (error) throw new Error(`Could not read ${what}. Nothing was exported.`);
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length === 0) break;
    from += rows.length;
  }
  return out;
}
async function one(q: PromiseLike<{ data: unknown; error: unknown }>, what: string): Promise<Row | null> {
  const { data, error } = await q;
  if (error) throw new Error(`Could not read ${what}. Nothing was exported.`);
  return (data as Row | null) ?? null;
}
const chunks = <T,>(xs: T[], n = 100) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
async function readIn(db: Db, table: string, cols: string, col: string, ids: string[], what: string): Promise<Row[]> {
  const out: Row[] = [];
  for (const part of chunks([...new Set(ids)])) out.push(...(await readAll((f, t) => db.from(table).select(cols).in(col, part).order("id").range(f, t), what)));
  return out;
}

export const isActiveLink = (r: Row | null | undefined): r is Row => !!r && (r["status"] ?? "active") === "active";
export const assuranceOf = (r: Row): Assurance => (r["assurance"] === "server_verified" ? "server_verified" : "legacy_client_write");

/** What the stored record itself says, read at the time of use. A link is never trusted over this. */
export interface Canonical { exists: boolean; ownerId: string | null; assignmentOwnerId?: string | null }

/**
 * Compares a cohort link with the stored record it points at. The link's own owner value is only ever a claim:
 * a link whose record is gone, whose owner differs from the record's owner, or whose PKI assignment belongs to
 * another account is flagged and kept out of cohort exports until an administrator reconciles it.
 */
export function linkIssue(workflow: Workflow, link: Row, c: Canonical): LinkIssue | null {
  if (!c.exists || !c.ownerId) return "record_missing";
  if (link["owner_user_id"] !== c.ownerId) return "owner_mismatch";
  if (workflow === "pki" && c.assignmentOwnerId !== c.ownerId) return "assignment_owner_mismatch";
  return null;
}

/** Only an active link is a cohort link. A withdrawn link is history. */
export const toLink = (r: Row | null | undefined, issue: LinkIssue | null = null): CohortLinkInfo | null => isActiveLink(r) ? { code: String(r["cohort_code"]), basis: r["basis"] as LinkBasis, verifiedAt: String(r["verified_at"]), verifiedBy: String(r["verified_by"]), note: String(r["note"] ?? ""), sourceValue: (r["source_value"] as string | null) ?? null, assurance: assuranceOf(r), issue } : null;

async function student(db: Db, userId: string): Promise<StudentIdentity> {
  const p = await one(db.from("profiles").select("id,display_name,email").eq("id", userId).maybeSingle(), "the student profile");
  return { userId, name: String(p?.["display_name"] ?? ""), email: (p?.["email"] as string | null) ?? null };
}
async function linkFor(db: Db, workflow: Workflow, recordId: string, c: Canonical) {
  const row = await one(db.from("archive_cohort_links").select("*").eq("workflow", workflow).eq("record_id", recordId).maybeSingle(), "the cohort link");
  return isActiveLink(row) ? toLink(row, linkIssue(workflow, row, c)) : null;
}

export async function loadW12Bundle(db: Db, attemptId: string): Promise<W12Bundle | null> {
  const attempt = await one(db.from("w12_attempts").select("*").eq("id", attemptId).maybeSingle(), "the Week 12 record");
  if (!attempt) return null;
  const w11Id = attempt["source_w11_attempt_id"] as string | null;
  const reviews = await readAll((f, t) => db.from("w12_reviews").select("*").eq("attempt_id", attemptId).order("created_at").order("id").range(f, t), "Week 12 reviews");
  const w11 = w11Id ? await one(db.from("w11_attempts").select("*").eq("id", w11Id).maybeSingle(), "the linked Week 11 record") : null;
  // Ownership binding: a Week 11 record owned by anyone else is never bundled.
  const own = w11 && w11["owner_user_id"] === attempt["owner_user_id"] ? w11 : null;
  const [w11Evidence, w11Reviews, w11Actions, resetsOld, resetsNew] = own ? await Promise.all([
    readAll((f, t) => db.from("w11_evidence").select("*").eq("attempt_id", own["id"]).order("created_at").order("id").range(f, t), "Week 11 evidence"),
    readAll((f, t) => db.from("w11_reviews").select("*").eq("attempt_id", own["id"]).order("created_at").order("id").range(f, t), "Week 11 reviews"),
    readAll((f, t) => db.from("w11_actions").select("id,seq,action_type,actor_kind,actor_user_id,request_hash,created_at").eq("attempt_id", own["id"]).order("seq").order("id").range(f, t), "the Week 11 action log"),
    readAll((f, t) => db.from("w11_reset_log").select("*").eq("old_attempt_id", own["id"]).order("id").range(f, t), "the Week 11 reset log"),
    readAll((f, t) => db.from("w11_reset_log").select("*").eq("new_attempt_id", own["id"]).order("id").range(f, t), "the Week 11 reset log"),
  ]) : [[], [], [], [], []];
  return { attempt, reviews, w11: own, w11Evidence: w11Evidence!, w11Reviews: w11Reviews!, w11Actions: w11Actions!, w11Resets: [...resetsOld!, ...resetsNew!], student: await student(db, String(attempt["owner_user_id"])), link: await linkFor(db, "w12", attemptId, { exists: true, ownerId: String(attempt["owner_user_id"] ?? "") || null }) };
}

export const MAX_REVISIONS = ARCHIVE_LIMITS.maxPkiRevisionsPerProject;
export async function loadPkiBundle(db: Db, projectId: string): Promise<PkiBundle | null> {
  const project = await one(db.from("projects").select("*").eq("id", projectId).maybeSingle(), "the PKI project");
  if (!project) return null;
  const assignmentId = String(project["assignment_id"]);
  const owned = (rows: Row[]) => rows.filter((r) => r["owner_id"] === project["owner_id"]);
  const [assignment, submission, revisions, checkpoints, evidence, feedback, defense, auditP, auditA, events] = await Promise.all([
    one(db.from("assignments").select("*").eq("id", assignmentId).maybeSingle(), "the assignment"),
    one(db.from("submissions").select("*").eq("project_id", projectId).maybeSingle(), "the submission"),
    readAll((f, t) => db.from("project_revisions").select("*").eq("project_id", projectId).order("revision", { ascending: false }).range(f, t), "project revisions", MAX_REVISIONS + 1),
    readAll((f, t) => db.from("checkpoints").select("*").eq("project_id", projectId).order("week").order("id").range(f, t), "checkpoints"),
    readAll((f, t) => db.from("evidence_items").select("*").eq("project_id", projectId).order("created_at").order("id").range(f, t), "evidence items"),
    readAll((f, t) => db.from("stage_feedback").select("*").eq("project_id", projectId).order("id").range(f, t), "stage feedback"),
    one(db.from("defense_records").select("*").eq("project_id", projectId).maybeSingle(), "the defense record"),
    readAll((f, t) => db.from("audit_log").select("*").eq("project_id", projectId).order("created_at").order("id").range(f, t), "audit events"),
    readAll((f, t) => db.from("audit_log").select("*").eq("assignment_id", assignmentId).is("project_id", null).order("created_at").order("id").range(f, t), "audit events"),
    readAll((f, t) => db.from("hidden_events").select("id,assignment_id,event_key,title,student_brief,activated_at,acknowledged_at,created_at").eq("assignment_id", assignmentId).order("id").range(f, t), "scenario events"),
  ]);
  // Ownership isolation: an assignment that belongs to another account contributes nothing — not its row, its
  // assignment-level audit events or its scenario events — and project audit events must name this assignment.
  const scopedAssignment = assignment && assignment["user_id"] === project["owner_id"] ? assignment : null;
  const projectAudit = auditP.filter((x) => x["assignment_id"] == null || x["assignment_id"] === project["assignment_id"]);
  const sub = submission && submission["owner_id"] === project["owner_id"] ? submission : null;
  return {
    project, assignment: scopedAssignment, submission: sub, revisions: owned(revisions).slice(0, MAX_REVISIONS), revisionsTruncated: revisions.length > MAX_REVISIONS,
    checkpoints: owned(checkpoints), evidence: owned(evidence), feedback: owned(feedback), defense: defense && defense["owner_id"] === project["owner_id"] ? defense : null,
    audit: scopedAssignment ? [...projectAudit, ...auditA] : projectAudit, events: scopedAssignment ? events : [],
    assignmentIssue: scopedAssignment ? null : "assignment_owner_mismatch",
    student: await student(db, String(project["owner_id"])), link: await linkFor(db, "pki", projectId, { exists: true, ownerId: String(project["owner_id"] ?? "") || null, assignmentOwnerId: (assignment?.["user_id"] as string | null | undefined) ?? null }),
  };
}

/** Light-weight facts for the administrator list. */
export async function loadListing(db: Db) {
  const [w12, projects, links, cohorts, log, linkEvents] = await Promise.all([
    readAll((f, t) => db.from("w12_attempts").select("id,owner_user_id,status,source_w11_attempt_id,source_snapshot,source_text_revision,source_state_revision,content,exec_option,text_revision,updated_at").order("id").range(f, t), "Week 12 records"),
    readAll((f, t) => db.from("projects").select("id,assignment_id,owner_id,revision,updated_at,state").order("id").range(f, t), "PKI projects"),
    readAll((f, t) => db.from("archive_cohort_links").select("*").order("id").range(f, t), "cohort links"),
    readAll((f, t) => db.from("archive_cohorts").select("*").order("code").range(f, t), "cohorts"),
    readAll((f, t) => db.from("archive_export_log").select("*").order("created_at", { ascending: false }).range(f, t), "the export log", 25),
    readAll((f, t) => db.from("archive_cohort_link_events").select("*").order("created_at", { ascending: false }).range(f, t), "the mapping history", 50),
  ]);
  const w12Ids = w12.map((r) => String(r["id"]));
  const w11Ids = w12.map((r) => r["source_w11_attempt_id"]).filter((x): x is string => typeof x === "string");
  const projIds = projects.map((r) => String(r["id"]));
  const ownerIds = [...w12.map((r) => String(r["owner_user_id"])), ...projects.map((r) => String(r["owner_id"])), ...linkEvents.map((r) => String(r["owner_user_id"]))];
  const [w12Reviews, w11, w11Evidence, w11Reviews, assignments, submissions, checkpoints, evidence, feedback, defense, profiles] = await Promise.all([
    readIn(db, "w12_reviews", "id,attempt_id,text_revision,created_at", "attempt_id", w12Ids, "Week 12 reviews"),
    readIn(db, "w11_attempts", "id,owner_user_id,cohort_label,text_revision,state_revision,updated_at", "id", w11Ids, "Week 11 records"),
    readIn(db, "w11_evidence", "id,attempt_id", "attempt_id", w11Ids, "Week 11 evidence"),
    readIn(db, "w11_reviews", "id,attempt_id", "attempt_id", w11Ids, "Week 11 reviews"),
    readIn(db, "assignments", "id,user_id,state,is_test", "id", projects.map((r) => String(r["assignment_id"])), "assignments"),
    readIn(db, "submissions", "id,project_id,owner_id,review_state,submitted_at,revision:snapshot->revision", "project_id", projIds, "submissions"),
    readIn(db, "checkpoints", "id,project_id,owner_id,review_state,updated_at", "project_id", projIds, "checkpoints"),
    readIn(db, "evidence_items", "id,project_id,owner_id", "project_id", projIds, "evidence items"),
    readIn(db, "stage_feedback", "id,project_id,owner_id,updated_at", "project_id", projIds, "stage feedback"),
    readIn(db, "defense_records", "id,project_id,owner_id,finalized_at,updated_at", "project_id", projIds, "defense records"),
    readIn(db, "profiles", "id,display_name,email", "id", ownerIds, "student profiles"),
  ]);
  return { w12, projects, links, cohorts, log, linkEvents, w12Reviews, w11, w11Evidence, w11Reviews, assignments, submissions, checkpoints, evidence, feedback, defense, profiles };
}
