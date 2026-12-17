/** SERVER-ONLY: administrator list rows and cohort-link planning. */
import type { Db } from "./load.server";
import { assuranceOf, isActiveLink, linkIssue, toLink } from "./load.server";
import { pkiCompleteness, pkiState, w12Completeness, w12QaReady, w12State, type PkiFacts, type W12Facts } from "./records.server";
import type { ArchiveCohort, ArchiveExportLogRow, ArchiveListRow, DanglingLink, LinkBasis, LinkEventRow, Workflow } from "./types";

type Row = Record<string, unknown>;
type Listing = Awaited<ReturnType<typeof import("./load.server").loadListing>>;
const s = (v: unknown) => (typeof v === "string" ? v : "");
const n = (v: unknown) => (typeof v === "number" ? v : 0);
const latest = (...xs: unknown[]) => xs.map(s).filter(Boolean).sort().pop() ?? "";
const group = (rows: Row[], key: string) => { const m = new Map<string, Row[]>(); for (const r of rows) { const k = s(r[key]); m.set(k, [...(m.get(k) ?? []), r]); } return m; };

export function buildListing(d: Listing): { rows: ArchiveListRow[]; cohorts: ArchiveCohort[]; exportLog: ArchiveExportLogRow[]; linkEvents: LinkEventRow[]; danglingLinks: DanglingLink[] } {
  const profile = new Map(d.profiles.map((p) => [s(p["id"]), p]));
  const link = new Map(d.links.map((l) => [`${s(l["workflow"])}:${s(l["record_id"])}`, l]));
  const w11 = new Map(d.w11.map((r) => [s(r["id"]), r]));
  const w12Rev = group(d.w12Reviews, "attempt_id"), w11Ev = group(d.w11Evidence, "attempt_id"), w11Rev = group(d.w11Reviews, "attempt_id");
  const assignment = new Map(d.assignments.map((r) => [s(r["id"]), r]));
  const sub = new Map(d.submissions.map((r) => [s(r["project_id"]), r]));
  const cps = group(d.checkpoints, "project_id"), ev = group(d.evidence, "project_id"), fb = group(d.feedback, "project_id");
  const def = new Map(d.defense.map((r) => [s(r["project_id"]), r]));
  const withdrawn = (l: Row | undefined) => (l && !isActiveLink(l) ? { code: s(l["cohort_code"]), at: s(l["status_changed_at"]), reason: s(l["status_reason"]) } : null);
  const usable = new Map<string, number>(), flagged = new Map<string, number>();
  const tally = (l: Row | undefined, issue: unknown) => { if (!isActiveLink(l)) return; const m = issue ? flagged : usable; m.set(s(l["cohort_code"]), (m.get(s(l["cohort_code"])) ?? 0) + 1); };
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
    const l = link.get(`w12:${id}`);
    const cohort = isActiveLink(l) ? toLink(l, linkIssue("w12", l, { exists: true, ownerId: owner || null })) : null;
    tally(l, cohort?.issue);
    rows.push({ workflow: "w12", recordId: id, ownerId: owner, ...who(owner), state: st.state, stateDetail: st.detail, recordStatus: s(a["status"]), isTest: false,
      cohort, linkWithdrawn: withdrawn(l), sourceCohortLabel: own && s(own["cohort_label"]).trim() ? s(own["cohort_label"]).trim() : null,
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
    const l = link.get(`pki:${id}`);
    const cohort = isActiveLink(l) ? toLink(l, linkIssue("pki", l, { exists: true, ownerId: owner || null, assignmentOwnerId: (as?.["user_id"] as string | null | undefined) ?? null })) : null;
    tally(l, cohort?.issue);
    rows.push({ workflow: "pki", recordId: id, ownerId: owner, ...who(owner), state: st.state, stateDetail: st.detail, recordStatus: s(as?.["state"]) || "assignment not found", isTest: as?.["is_test"] === true,
      cohort, linkWithdrawn: withdrawn(l), sourceCohortLabel: null, completeness: pkiCompleteness(facts),
      lastUpdate: latest(p["updated_at"], sb?.["submitted_at"], df?.["updated_at"], ...cp.map((c) => c["updated_at"]), ...mine(fb.get(id)).map((f) => f["updated_at"])) });
  }
  rows.sort((a, b) => (a.lastUpdate < b.lastUpdate ? 1 : -1));
  // An active link that points at no stored record is dangling: it is listed separately and never exported.
  const known = new Set(rows.map((r) => `${r.workflow}:${r.recordId}`));
  const danglingLinks: DanglingLink[] = [];
  for (const l of d.links) {
    if (!isActiveLink(l) || known.has(`${s(l["workflow"])}:${s(l["record_id"])}`)) continue;
    danglingLinks.push({ workflow: l["workflow"] as Workflow, recordId: s(l["record_id"]), cohortCode: s(l["cohort_code"]), issue: "record_missing", verifiedAt: s(l["verified_at"]) });
    tally(l, "record_missing");
  }
  return {
    rows, danglingLinks,
    linkEvents: d.linkEvents.map((e) => ({ id: s(e["id"]), action: e["action"] as LinkEventRow["action"], workflow: e["workflow"] as Workflow, recordId: s(e["record_id"]), ownerId: s(e["owner_user_id"]), studentName: who(s(e["owner_user_id"])).studentName, cohortCode: s(e["cohort_code"]), basis: s(e["basis"]), reason: s(e["reason"]), actorId: s(e["actor_id"]), assurance: assuranceOf(e), createdAt: s(e["created_at"]) })),
    cohorts: d.cohorts.map((c) => ({ code: s(c["code"]), title: s(c["title"]), notes: s(c["notes"]), createdAt: s(c["created_at"]), verifiedRecords: usable.get(s(c["code"])) ?? 0, inconsistentLinks: flagged.get(s(c["code"])) ?? 0, assurance: assuranceOf(c) })),
    exportLog: d.log.slice(0, 20).map((l) => ({ id: s(l["id"]), scope: l["scope"] as "individual" | "cohort", cohortCode: (l["cohort_code"] as string | null) ?? null, recordCount: Array.isArray(l["record_refs"]) ? l["record_refs"].length : 0, fileCount: n(l["file_count"]), manifestSha256: s(l["manifest_sha256"]), archiveSha256: s(l["archive_sha256"]), createdAt: s(l["created_at"]), actorId: s(l["actor_id"]), assurance: assuranceOf(l), withheldCount: typeof l["withheld_count"] === "number" ? l["withheld_count"] : null, excludedCount: typeof l["excluded_count"] === "number" ? l["excluded_count"] : null })),
  };
}

/**
 * Checks each selected record against the stored record before a link is requested: the record must exist, its
 * owner is read from the record itself (never from the caller), a PKI project's assignment must belong to the same
 * account, and the record must not already hold an active link. "source_cohort_label" is accepted only when the
 * linked Week 11 record already carries exactly that cohort code. The trusted database routine repeats every one
 * of these checks when it writes; this pass exists to refuse early with a clear message.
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
      const { data, error } = await db.from("projects").select("id,owner_id,assignment_id").eq("id", r.recordId).maybeSingle();
      if (error || !data) throw new Error("A selected PKI project was not found. No links were saved.");
      owner = data.owner_id;
      const a = await db.from("assignments").select("id,user_id").eq("id", data.assignment_id).maybeSingle();
      if (a.error) throw new Error("Could not read the PKI assignment. No links were saved.");
      if (!a.data || a.data.user_id !== owner) throw new Error("A selected PKI project's assignment is missing or belongs to a different account, so it cannot be attributed to a student. No links were saved.");
    }
    if (!owner) throw new Error("A selected record has no owner on file. No links were saved.");
    const existing = await db.from("archive_cohort_links").select("status,cohort_code").eq("workflow", r.workflow).eq("record_id", r.recordId).maybeSingle();
    if (existing.error) throw new Error("Could not read existing cohort links. No links were saved.");
    if (isActiveLink(existing.data)) throw new Error("One or more records already hold an active cohort link. A record belongs to one cohort at a time; withdraw the existing link (with a reason) first. No links were saved.");
    if (basis === "source_cohort_label" && label !== cohortCode) throw new Error("\"Existing cohort label\" can be used only when the Week 11 record already carries exactly this cohort code. No links were saved.");
    out.push({ workflow: r.workflow, record_id: r.recordId, owner_user_id: owner, source_value: label });
  }
  return out;
}
