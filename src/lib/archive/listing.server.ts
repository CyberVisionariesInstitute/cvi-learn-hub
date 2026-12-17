/** SERVER-ONLY: administrator list rows and cohort-link planning. */
import type { Db } from "./load.server";
import { toLink } from "./load.server";
import { pkiCompleteness, pkiState, w12Completeness, w12QaReady, w12State, type PkiFacts, type W12Facts } from "./records.server";
import type { ArchiveCohort, ArchiveExportLogRow, ArchiveListRow, LinkBasis, Workflow } from "./types";

type Row = Record<string, unknown>;
type Listing = Awaited<ReturnType<typeof import("./load.server").loadListing>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" ? v : 0);
const latest = (...xs: unknown[]) => xs.map(s).filter(Boolean).sort().pop() ?? "";
const group = (rows: Row[], key: string) => { const m = new Map<string, Row[]>(); for (const r of rows) { const k = s(r[key]); m.set(k, [...(m.get(k) ?? []), r]); } return m; };

export function buildListing(d: Listing): { rows: ArchiveListRow[]; cohorts: ArchiveCohort[]; exportLog: ArchiveExportLogRow[] } {
  const profile = new Map(d.profiles.map((p) => [s(p["id"]), p]));
  const link = new Map(d.links.map((l) => [`${s(l["workflow"])}:${s(l["record_id"])}`, l]));
  const w11 = new Map(d.w11.map((r) => [s(r["id"]), r]));
  const w12Rev = group(d.w12Reviews, "attempt_id"), w11Ev = group(d.w11Evidence, "attempt_id"), w11Rev = group(d.w11Reviews, "attempt_id");
  const assignment = new Map(d.assignments.map((r) => [s(r["id"]), r]));
  const sub = new Map(d.submissions.map((r) => [s(r["project_id"]), r]));
  const cps = group(d.checkpoints, "project_id"), ev = group(d.evidence, "project_id"), fb = group(d.feedback, "project_id");
  const def = new Map(d.defense.map((r) => [s(r["project_id"]), r]));
  const who = (id: string) => ({ studentName: s(profile.get(id)?.["display_name"]), email: (profile.get(id)?.["email"] as string | null | undefined) ?? null });

  const rows: ArchiveListRow[] = [];
  for (const a of d.w12) {
    const id = s(a["id"]), owner = s(a["owner_user_id"]);
    const src = w11.get(s(a["source_w11_attempt_id"]));
    const own = src && src["owner_user_id"] === owner ? src : undefined;
    const reviews = [...(w12Rev.get(id) ?? [])].sort((x, y) => (s(x["created_at"]) < s(y["created_at"]) ? -1 : 1));
    const content = a["content"] as { video?: { url?: string } } | null, snap = a["source_snapshot"] as { version?: number; sourceComplete?: boolean } | null;
    const facts: W12Facts = {
      textRevision: n(a["text_revision"]), reviewRevisions: reviews.map((r) => n(r["text_revision"])), qaReady: w12QaReady(snap, content, a["exec_option"]), execOption: s(a["exec_option"]),
      hasContent: !!content && Object.keys(content).length > 0, hasSnapshot: snap?.version === 1, sourceCompleteWhenCopied: snap?.sourceComplete === true,
      w11Linked: !!a["source_w11_attempt_id"], w11Present: !!own, w11EvidenceCount: own ? (w11Ev.get(s(own["id"])) ?? []).length : 0, w11ReviewCount: own ? (w11Rev.get(s(own["id"])) ?? []).length : 0,
      w11ChangedSinceSnapshot: own ? own["text_revision"] !== a["source_text_revision"] || own["state_revision"] !== a["source_state_revision"] : null, videoUrl: s(content?.video?.url),
    };
    const st = w12State(facts);
    rows.push({ workflow: "w12", recordId: id, ownerId: owner, ...who(owner), state: st.state, stateDetail: st.detail, recordStatus: s(a["status"]), isTest: false,
      cohort: toLink(link.get(`w12:${id}`)), sourceCohortLabel: own && s(own["cohort_label"]).trim() ? s(own["cohort_label"]).trim() : null,
      completeness: w12Completeness(facts), lastUpdate: latest(a["updated_at"], own?.["updated_at"], ...reviews.map((r) => r["created_at"])) });
  }
  for (const p of d.projects) {
    const id = s(p["id"]), owner = s(p["owner_id"]);
    const mine = (rs: Row[] | undefined) => (rs ?? []).filter((r) => r["owner_id"] === owner);
    const sb = sub.get(id), as = assignment.get(s(p["assignment_id"])), df = def.get(id), cp = mine(cps.get(id));
    const state = p["state"];
    const facts: PkiFacts = {
      revision: n(p["revision"]), hasState: !!state && typeof state === "object" && Object.keys(state as object).length > 0, submitted: !!sb, reviewState: s(sb?.["review_state"]),
      submittedRevision: sb && typeof sb["revision"] === "number" ? sb["revision"] : null, checkpointCount: cp.length, checkpointReviewed: cp.filter((c) => s(c["review_state"]) && s(c["review_state"]) !== "not_reviewed").length,
      evidenceCount: mine(ev.get(id)).length, feedbackCount: mine(fb.get(id)).length, defensePresent: !!df, defenseFinalized: !!df?.["finalized_at"],
    };
    const st = pkiState(facts);
    rows.push({ workflow: "pki", recordId: id, ownerId: owner, ...who(owner), state: st.state, stateDetail: st.detail, recordStatus: s(as?.["state"]) || "assignment not found", isTest: as?.["is_test"] === true,
      cohort: toLink(link.get(`pki:${id}`)), sourceCohortLabel: null, completeness: pkiCompleteness(facts),
      lastUpdate: latest(p["updated_at"], sb?.["submitted_at"], df?.["updated_at"], ...cp.map((c) => c["updated_at"]), ...mine(fb.get(id)).map((f) => f["updated_at"])) });
  }
  rows.sort((a, b) => (a.lastUpdate < b.lastUpdate ? 1 : -1));
  const counts = new Map<string, number>();
  for (const l of d.links) counts.set(s(l["cohort_code"]), (counts.get(s(l["cohort_code"])) ?? 0) + 1);
  return {
    rows,
    cohorts: d.cohorts.map((c) => ({ code: s(c["code"]), title: s(c["title"]), notes: s(c["notes"]), createdAt: s(c["created_at"]), verifiedRecords: counts.get(s(c["code"])) ?? 0 })),
    exportLog: d.log.slice(0, 20).map((l) => ({ id: s(l["id"]), scope: l["scope"] as "individual" | "cohort", cohortCode: (l["cohort_code"] as string | null) ?? null, recordCount: Array.isArray(l["record_refs"]) ? l["record_refs"].length : 0, fileCount: n(l["file_count"]), manifestSha256: s(l["manifest_sha256"]), archiveSha256: s(l["archive_sha256"]), createdAt: s(l["created_at"]), actorId: s(l["actor_id"]) })),
  };
}

/**
 * Resolves each selected record to its owner before a link is written. Every record must exist.
 * "source_cohort_label" is accepted only when the linked Week 11 record already carries exactly that cohort code.
 */
export async function planLinks(db: Db, records: { workflow: Workflow; recordId: string }[], basis: LinkBasis, cohortCode: string) {
  const seen = new Set<string>();
  const out: { workflow: Workflow; record_id: string; owner_user_id: string; source_value: string | null }[] = [];
  for (const r of records) {
    const key = `${r.workflow}:${r.recordId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let owner = "", label: string | null = null;
    if (r.workflow === "w12") {
      const { data, error } = await db.from("w12_attempts").select("id,owner_user_id,source_w11_attempt_id").eq("id", r.recordId).maybeSingle();
      if (error || !data) throw new Error("A selected Week 12 record was not found. No links were saved.");
      owner = data.owner_user_id;
      if (data.source_w11_attempt_id) {
        const w = await db.from("w11_attempts").select("owner_user_id,cohort_label").eq("id", data.source_w11_attempt_id).maybeSingle();
        if (w.error) throw new Error("Could not read the linked Week 11 record. No links were saved.");
        if (w.data && w.data.owner_user_id === owner && typeof w.data.cohort_label === "string" && w.data.cohort_label.trim()) label = w.data.cohort_label.trim();
      }
    } else {
      const { data, error } = await db.from("projects").select("id,owner_id").eq("id", r.recordId).maybeSingle();
      if (error || !data) throw new Error("A selected PKI project was not found. No links were saved.");
      owner = data.owner_id;
    }
    if (basis === "source_cohort_label" && label !== cohortCode) throw new Error("\"Existing cohort label\" can be used only when the Week 11 record already carries exactly this cohort code. No links were saved.");
    out.push({ workflow: r.workflow, record_id: r.recordId, owner_user_id: owner, source_value: label });
  }
  return out;
}
