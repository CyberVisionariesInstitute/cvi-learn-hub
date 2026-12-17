import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { ArchiveFileSet, assertUuid, safePath, scanSensitive, sha256 } from "./bundle.server";
import { requireAdmin, type Db } from "./load.server";
import { runExport, selectCohortRecords } from "./export.server";
import { buildListing, planLinks } from "./listing.server";
import { loadListing } from "./load.server";
import { pkiState, w12State } from "./records.server";
import { cohortConfirmPhrase } from "./types";
import { createSeedState } from "@/lib/week11/engine";
import { historicalAudit, historicalSignins, SEED_VERSION } from "@/lib/week11/seed";
import { buildSnapshot, snapshotHash } from "@/lib/week12/source.server";
import { seedContent } from "@/lib/week12/model";
import { emptyPhase3State } from "@/lib/capstone/project-state";

/* ------------------------- In-memory synthetic database ------------------------- */

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;
interface Fake extends Db { tables: Tables; writes: { table: string; op: string }[]; failRead?: string; failInsert?: string }

function fakeDb(tables: Tables): Fake {
  const db: Fake = {
    tables, writes: [],
    from(table: string) {
      let rows = [...(tables[table] ?? [])];
      let range: [number, number] | null = null;
      let op: "select" | "delete" = "select";
      const run = () => {
        if (db.failRead === table) return { data: null, error: { message: "read failed" } };
        if (op === "delete") { db.writes.push({ table, op: "delete" }); tables[table] = (tables[table] ?? []).filter((r) => !rows.includes(r)); return { data: null, error: null }; }
        return { data: range ? rows.slice(range[0], range[1] + 1) : rows, error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => { rows = rows.filter((r) => r[c] === v); return q; },
        in: (c: string, vs: unknown[]) => { rows = rows.filter((r) => vs.includes(r[c])); return q; },
        is: (c: string, v: unknown) => { rows = rows.filter((r) => (r[c] ?? null) === v); return q; },
        order: (c: string, o?: { ascending?: boolean }) => { rows = [...rows].sort((a, b) => (String(a[c]) < String(b[c]) ? -1 : 1) * (o?.ascending === false ? -1 : 1)); return q; },
        range: (f: number, t: number) => { range = [f, t]; return q; },
        maybeSingle: async () => { const r = run(); return r.error ? r : { data: (r.data as Row[])[0] ?? null, error: null }; },
        delete: () => { op = "delete"; return q; },
        insert: async (v: Row | Row[]) => {
          db.writes.push({ table, op: "insert" });
          if (db.failInsert === table) return { error: { message: "insert failed" } };
          const list = Array.isArray(v) ? v : [v];
          if (table === "archive_cohort_links" && list.some((n) => (tables[table] ?? []).some((e) => e["workflow"] === n["workflow"] && e["record_id"] === n["record_id"]))) return { error: { message: "duplicate key value" } };
          tables[table] = [...(tables[table] ?? []), ...list];
          return { error: null };
        },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
      };
      return q;
    },
  };
  return db;
}

const id = (n: number, g = "a") => `00000000-0000-4000-${g}000-${String(n).padStart(12, "0")}`;
const ADMIN = id(1), INSTRUCTOR = id(2), AVERY = id(11), BLAKE = id(12), CASEY = id(13), DEVON = id(14);
const CANARIES = ["ANSWER-GUIDANCE-CANARY", "INSTRUCTOR-NOTES-CANARY", "UNRELEASED-EVENT-CANARY", "EVIDENCE-PAYLOAD-CANARY", "AUDIT-DETAIL-CANARY", "ACTION-RESULT-CANARY", "OTHER-LEARNER-CANARY", "hrId"];

function fixture(): Tables {
  const t: Tables = {
    user_roles: [{ user_id: ADMIN, role: "student" }, { user_id: ADMIN, role: "admin" }, { user_id: INSTRUCTOR, role: "instructor" }, { user_id: AVERY, role: "student" }],
    profiles: [AVERY, BLAKE, CASEY, DEVON].map((p, i) => ({ id: p, display_name: ["Avery Stone", "Blake Rivera", "Casey Lin", "Devon Park"][i], email: `student${i}@example.com` })),
    scenario_packages: [{ id: id(1, "1"), answer_guidance: { canary: "ANSWER-GUIDANCE-CANARY" } }],
    archive_cohorts: [{ code: "2026-07", title: "July 2026", notes: "", created_at: "2026-07-01T00:00:00Z" }, { code: "2026-01", title: "January 2026", notes: "", created_at: "2026-01-01T00:00:00Z" }],
    archive_cohort_links: [], archive_export_log: [], w11_attempts: [], w11_evidence: [], w11_reviews: [], w11_actions: [], w11_reset_log: [], w12_attempts: [], w12_reviews: [],
    assignments: [], projects: [], project_revisions: [], submissions: [], checkpoints: [], evidence_items: [], stage_feedback: [], defense_records: [], audit_log: [], hidden_events: [],
  };
  const w11 = (n: number, owner: string, cohort: string | null, name: string) => {
    const learner = { displayName: name, findings: [{ key: "F1", title: "Example", refs: [historicalSignins[0]!.event_id, historicalAudit[0]!.event_id], observation: "obs", hypothesis: "hyp", conclusion: `${name} wrote this example conclusion.`, uncertainty: "unc", nextAction: "next", priority: "low", rationale: "why" }], report: { limitations: "Simulated." } };
    const row = { id: id(n, "b"), owner_user_id: owner, cohort_label: cohort, seed_version: SEED_VERSION, status: "active", state_revision: 3, action_seq: 1, text_revision: 4, state: createSeedState(), learner, supersedes_attempt_id: null, reset_reason: null, created_at: "2026-07-06T00:00:00Z", updated_at: "2026-07-10T00:00:00Z", archived_at: null };
    const ev = { id: id(n, "c"), attempt_id: row.id, evidence_key: `EV-${n}-001`, slot: "E17", mission: "M06", title: "Example capture", snapshot: { historical: [historicalSignins[0]] }, content_hash: "c".repeat(64), captured_revision: 3, created_at: "2026-07-09T00:00:00Z" };
    t["w11_attempts"]!.push(row); t["w11_evidence"]!.push(ev);
    t["w11_actions"]!.push({ id: id(n, "d"), attempt_id: row.id, seq: 1, idempotency_key: "idem", request_hash: "h", action_type: "run_access_test", actor_kind: "learner", actor_user_id: owner, result: { canary: "ACTION-RESULT-CANARY" }, created_at: "2026-07-07T00:00:00Z" });
    return { row, ev, learner };
  };
  const w12 = (n: number, owner: string, src: ReturnType<typeof w11> | null, exec: string, textRev: number, reviewedAt: number | null) => {
    const base = src ?? w11(900 + n, owner, null, "x");
    const snap = buildSnapshot({ id: base.row.id, status: "active", archived_at: null, learner: base.learner as never, text_revision: 4, state_revision: 3 }, [base.ev] as never, { ready: false, missing: ["Example missing item"] });
    const content = seedContent(snap);
    if (exec === "video") content.video = { url: "https://video.example.com/watch/abc", platform: "Example Video", duration: "2:30", accessChecked: true, outline: "notes", reflection: "" };
    t["w12_attempts"]!.push({ id: id(n, "e"), owner_user_id: owner, status: "active", source_w11_attempt_id: src ? src.row.id : null, source_snapshot: snap, source_snapshot_hash: snapshotHash(snap), source_text_revision: 4, source_state_revision: 3, source_captured_at: "2026-07-13T00:00:00Z", exec_option: exec, content, text_revision: textRev, volunteer_status: "none", presenter_selected: false, presenter_selected_at: null, created_at: "2026-07-13T00:00:00Z", updated_at: "2026-07-17T00:00:00Z" });
    if (reviewedAt !== null) t["w12_reviews"]!.push({ id: id(n, "f"), attempt_id: id(n, "e"), instructor_id: INSTRUCTOR, scores: { clarity: 3 }, feedback: "Example feedback.", text_revision: reviewedAt, created_at: "2026-07-20T00:00:00Z" });
  };
  w12(11, AVERY, w11(11, AVERY, "2026-07", "Avery Stone"), "written", 9, 9);
  w12(12, BLAKE, w11(12, BLAKE, null, "Blake Rivera"), "video", 5, null);
  w12(13, CASEY, w11(13, CASEY, null, "Casey Lin"), "written", 12, 10);
  w12(14, DEVON, null, "", 1, null);
  if (!t["w11_attempts"]!.some((r) => r["id"] === id(914, "b"))) throw new Error("fixture");
  t["w11_attempts"] = t["w11_attempts"]!.filter((r) => r["id"] !== id(914, "b"));

  const pki = (n: number, owner: string, o: { state?: string; submitted?: boolean; reviewed?: boolean; body?: string }) => {
    const asg = id(n, "2"), proj = id(n, "3");
    const working = { ...emptyPhase3State(), notes: { analyze: `WORKING-STATE-${n}` } };
    const submitted = { ...emptyPhase3State(), notes: { analyze: `SUBMITTED-STATE-${n}` } };
    t["assignments"]!.push({ id: asg, user_id: owner, scenario_package_id: id(1, "1"), scenario_code: "cedar-valley-health", scenario_version: "1.0.0", state: o.state ?? "active", assigned_by: INSTRUCTOR, is_test: false, created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-21T00:00:00Z" });
    t["projects"]!.push({ id: proj, assignment_id: asg, owner_id: owner, scenario_code: "cedar-valley-health", scenario_version: "1.0.0", state: working, revision: 3, created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-21T00:00:00Z" });
    [1, 2, 3].forEach((r) => t["project_revisions"]!.push({ id: id(n * 10 + r, "4"), project_id: proj, owner_id: owner, revision: r, state: r === 2 ? submitted : working, note: `save ${r}`, created_at: `2026-07-1${r}T00:00:00Z` }));
    t["evidence_items"]!.push({ id: id(n, "5"), project_id: proj, owner_id: owner, stage: "analyze", week: 17, title: "Example evidence", body: o.body ?? "Example body.", payload: { canary: "EVIDENCE-PAYLOAD-CANARY" }, created_at: "2026-07-11T00:00:00Z" });
    t["checkpoints"]!.push({ id: id(n, "6"), project_id: proj, owner_id: owner, week: 17, stage: "analyze", student_state: "complete", review_state: o.reviewed ? "approved" : "not_reviewed", reviewer_id: o.reviewed ? INSTRUCTOR : null, reviewer_notes: o.reviewed ? "Checkpoint reviewer note." : null, rubric: o.reviewed ? { completeness: 4 } : {}, completed_at: null, created_at: "2026-07-11T00:00:00Z", updated_at: "2026-07-11T00:00:00Z" });
    t["hidden_events"]!.push({ id: id(n, "7"), assignment_id: asg, event_key: "released", title: "Released event", student_brief: "Visible brief.", instructor_notes: "INSTRUCTOR-NOTES-CANARY", activated_at: "2026-07-15T00:00:00Z", acknowledged_at: null, created_at: "2026-07-14T00:00:00Z" });
    t["hidden_events"]!.push({ id: id(n, "8"), assignment_id: asg, event_key: "unreleased", title: "UNRELEASED-EVENT-CANARY", student_brief: "x", instructor_notes: "INSTRUCTOR-NOTES-CANARY", activated_at: null, acknowledged_at: null, created_at: "2026-07-14T00:00:00Z" });
    t["audit_log"]!.push({ id: id(n, "9"), actor_id: owner, assignment_id: asg, project_id: proj, action: "project.saved", detail: { revision: 3, extra: "AUDIT-DETAIL-CANARY" }, created_at: "2026-07-12T00:00:00Z" });
    if (o.submitted) t["submissions"]!.push({ id: id(n, "1"), project_id: proj, owner_id: owner, snapshot: { scenario_code: "cedar-valley-health", scenario_version: "1.0.0", revision: 2, state: submitted, evidence: [], submitted_at: "2026-07-18T00:00:00Z" }, defense_notes: "Defense notes.", submitted_at: "2026-07-18T00:00:00Z", review_state: o.reviewed ? "approved" : "submitted", reviewer_id: o.reviewed ? INSTRUCTOR : null, reviewer_notes: o.reviewed ? "Submission reviewer note." : null, rubric: o.reviewed ? { architecture: 18 } : {} });
    if (o.reviewed) {
      t["stage_feedback"]!.push({ id: id(n, "0"), project_id: proj, assignment_id: asg, owner_id: owner, stage_group: "stage1", mark: "on_track", body: "Stage feedback body.", reviewer_id: INSTRUCTOR, created_at: "2026-07-19T00:00:00Z", updated_at: "2026-07-19T00:00:00Z" });
      t["defense_records"]!.push({ id: id(n, "c"), project_id: proj, assignment_id: asg, owner_id: owner, reviewer_id: INSTRUCTOR, scheduled_at: null, presentation_notes: "Panel notes.", panel_questions: [], scores: { architecture: 18 }, total_points: 82, max_points: 100, outcome: "pass", finalized_at: "2026-07-24T00:00:00Z", created_at: "2026-07-24T00:00:00Z", updated_at: "2026-07-24T00:00:00Z" });
    }
  };
  pki(11, AVERY, { state: "submitted", submitted: true, reviewed: true });
  pki(12, BLAKE, { body: "Lab note - password: example-not-real-1" });
  pki(13, CASEY, { body: "-----BEGIN RSA PRIVATE KEY-----\nRkFLRQ==\n-----END RSA PRIVATE KEY-----" });
  pki(14, DEVON, { state: "revoked", submitted: true });
  // A stray row owned by someone else but pointing at Avery's project must never be bundled.
  t["evidence_items"]!.push({ id: id(99, "5"), project_id: id(11, "3"), owner_id: BLAKE, stage: "analyze", week: 17, title: "OTHER-LEARNER-CANARY", body: "x", payload: {}, created_at: "2026-07-11T00:00:00Z" });
  return t;
}

const actor = { userId: ADMIN, email: "admin@example.com" };
const fixed = () => new Date("2026-08-01T12:00:00.000Z");
const link = (db: Fake, workflow: string, recordId: string, code: string) => db.tables["archive_cohort_links"]!.push({ id: `${workflow}-${recordId}`, cohort_code: code, workflow, record_id: recordId, owner_user_id: "x", basis: "admin_reviewed", source_value: null, note: "reviewed", verified_by: ADMIN, verified_at: "2026-07-30T00:00:00Z" });
function open(res: { zipBase64: string }) {
  const zip = Buffer.from(res.zipBase64, "base64");
  const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(zip))).map(([k, v]) => [k, v]));
  const text = (p: string) => strFromU8(files[p]!);
  return { zip, files, text, manifest: JSON.parse(text("MANIFEST.json")) as { files: { path: string; sha256: string; bytes: number; kind: string }[]; records: any[]; scope: any; exportedBy: any; sensitivityReview: any[]; evaluatedCommit: any } };
}

/* ---------------------------------- Authorization ---------------------------------- */

describe("administrator-only authorization", () => {
  it("refuses signed-out, student and instructor callers and a failed role read", async () => {
    const db = fakeDb(fixture());
    await expect(requireAdmin(db, "")).rejects.toThrow("Forbidden");
    await expect(requireAdmin(db, AVERY)).rejects.toThrow("Forbidden");
    await expect(requireAdmin(db, INSTRUCTOR)).rejects.toThrow("Forbidden");
    await expect(requireAdmin(db, id(404))).rejects.toThrow("Forbidden");
    db.failRead = "user_roles";
    await expect(requireAdmin(db, ADMIN)).rejects.toThrow("Forbidden");
  });
  it("allows an administrator", async () => { await expect(requireAdmin(fakeDb(fixture()), ADMIN)).resolves.toBeUndefined(); });
  it("every archive endpoint checks the administrator role before doing anything, behind sign-in", () => {
    const src = readFileSync("src/lib/archive/archive.functions.ts", "utf8");
    const handlers = src.split("createServerFn(").slice(1);
    expect(handlers.length).toBe(6);
    for (const h of handlers) {
      expect(h).toContain(".middleware([requireSupabaseAuth])");
      const body = h.slice(h.indexOf(".handler("));
      const firstAwait = body.match(/await [^;]+;/g) ?? [];
      expect(firstAwait[0]).toContain('import("./load.server")');
      expect(firstAwait[1]).toMatch(/^await requireAdmin\(/);
    }
  });
  it("never uses the service-role client, a signing secret or a network call", () => {
    for (const f of readdirSync("src/lib/archive").filter((f) => !f.endsWith(".test.ts"))) {
      const src = readFileSync(`src/lib/archive/${f}`, "utf8");
      expect(src).not.toMatch(/client\.server|supabaseAdmin|SERVICE_ROLE|PHASE3_EXPORT_SECRET|process\.env|fetch\(/);
    }
  });
});

/* ------------------------------------ Path safety ------------------------------------ */

describe("archive paths", () => {
  it("rejects traversal, separators, hidden names and non-ID record identifiers", () => {
    for (const bad of [["..", "x"], ["a/b"], ["a\\b"], [".hidden"], [""], ["a..b"], ["name."], ["x y"], ["%2e%2e"]]) expect(() => safePath(bad)).toThrow(/rejected/);
    expect(() => assertUuid("../../etc/passwd")).toThrow();
    expect(() => assertUuid("Avery Stone")).toThrow();
    expect(safePath(["records", "w12", id(1), "source", "a_b-1.json"])).toBe(`records/w12/${id(1)}/source/a_b-1.json`);
  });
  it("refuses colliding paths, including case-only differences", () => {
    const set = new ArchiveFileSet();
    set.add(["a", "File.json"], "{}", "archive_metadata");
    expect(() => set.add(["a", "file.json"], "{}", "archive_metadata")).toThrow(/collision/);
  });
});

/* ------------------------------------ Sensitivity ------------------------------------ */

describe("sensitive content", () => {
  it("withholds secret material with an explicit notice and flags weaker matches without altering them", () => {
    expect(scanSensitive("-----BEGIN PRIVATE KEY-----").withhold).toHaveLength(1);
    expect(scanSensitive('"refresh_token": "abcdefghijklmnop"').withhold).toHaveLength(1);
    expect(scanSensitive("ordinary student writing about private keys and passwords").withhold).toHaveLength(0);
    const set = new ArchiveFileSet();
    const secret = "x -----BEGIN EC PRIVATE KEY----- y";
    set.add(["s", "a.json"], secret, "source_record");
    set.add(["s", "b.json"], "password: example-1", "source_record");
    expect(set.files.map((f) => f.path)).toEqual(["s/a.json.WITHHELD.json", "s/b.json"]);
    const notice = JSON.parse(strFromU8(set.files[0]!.bytes));
    expect(notice.withheldSha256).toBe(sha256(secret));
    expect(strFromU8(set.files[0]!.bytes)).not.toContain("BEGIN EC PRIVATE KEY");
    expect(strFromU8(set.files[1]!.bytes)).toBe("password: example-1");
    expect(set.flags.map((f) => f.level)).toEqual(["withheld", "review"]);
  });
});

/* -------------------------------- Version-state labels -------------------------------- */

describe("draft versus finalized labelling", () => {
  it("never calls Week 12 work submitted, and separates evaluated from changed-after-evaluation", () => {
    expect(w12State({ textRevision: 5, reviewRevisions: [], qaReady: false }).state).toBe("draft");
    expect(w12State({ textRevision: 5, reviewRevisions: [], qaReady: true }).state).toBe("qa_complete");
    expect(w12State({ textRevision: 9, reviewRevisions: [7, 9], qaReady: true }).state).toBe("evaluated");
    const changed = w12State({ textRevision: 12, reviewRevisions: [10], qaReady: true });
    expect(changed.state).toBe("changed_after_evaluation");
    expect(changed.detail).toContain("not separately preserved");
  });
  it("labels a PKI project submitted only when a submission row exists", () => {
    const base = { revision: 3, hasState: true, checkpointCount: 0, checkpointReviewed: 0, evidenceCount: 0, feedbackCount: 0, defensePresent: false, defenseFinalized: false };
    expect(pkiState({ ...base, submitted: false, reviewState: "", submittedRevision: null }).state).toBe("draft");
    expect(pkiState({ ...base, submitted: true, reviewState: "submitted", submittedRevision: 2 }).state).toBe("submitted");
    expect(pkiState({ ...base, submitted: true, reviewState: "approved", submittedRevision: 2 }).detail).toContain("submission snapshot holds revision 2");
  });
});

/* ------------------------------------ Individual export ------------------------------------ */

describe("individual export", () => {
  it("produces a complete archive whose every hash verifies, and writes only the export log", async () => {
    const db = fakeDb(fixture());
    const res = await runExport(db, actor, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } }, fixed, () => id(777));
    const a = open(res);
    expect(sha256(a.zip)).toBe(res.archiveSha256);
    expect(sha256(a.files["MANIFEST.json"]!)).toBe(res.manifestSha256);
    expect(a.text("MANIFEST.sha256")).toBe(`${res.manifestSha256}  MANIFEST.json\n`);
    const listed = a.manifest.files.map((f) => f.path).sort();
    expect(listed).toEqual(Object.keys(a.files).filter((p) => !p.startsWith("MANIFEST")).sort());
    for (const f of a.manifest.files) { expect(sha256(a.files[f.path]!)).toBe(f.sha256); expect(a.files[f.path]!.length).toBe(f.bytes); }
    const base = `records/w12/${id(11, "e")}`;
    for (const p of ["record.json", "source/week12-attempt.json", "source/week12-content.json", "source/week11-frozen-source-snapshot.json", "source/week12-reviews.json", "derived/week-12/README.md", "derived/week-12/technical-incident-report.md", "derived/week-12/executive-summary.md", "derived/week-12/source/week11-source-manifest.json",
      `week11/${id(11, "b")}/source/attempt.json`, `week11/${id(11, "b")}/source/learner-writing.json`, `week11/${id(11, "b")}/source/evidence.json`, `week11/${id(11, "b")}/source/action-log.json`, `week11/${id(11, "b")}/derived/week-11/labs/lab-06-identity-investigation-case-file.md`, `week11/${id(11, "b")}/derived/week-11/labs/evidence/week11-evidence.json`]) expect(Object.keys(a.files)).toContain(`${base}/${p}`);
    expect(a.manifest.files.find((f) => f.path.endsWith("source/week12-content.json"))!.kind).toBe("source_record");
    expect(a.manifest.files.find((f) => f.path.endsWith("technical-incident-report.md"))!.kind).toBe("derived_artifact");
    expect(a.manifest.exportedBy.userId).toBe(ADMIN);
    expect(a.manifest.scope.type).toBe("individual");
    expect(a.manifest.evaluatedCommit.value).toBeNull();
    const rec = a.manifest.records[0];
    expect(rec.versionState.state).toBe("evaluated");
    expect(rec.versionState.formalSubmission.recorded).toBe(false);
    expect(rec.sources.week12.reviews[0].evaluatedTextRevision).toBe(9);
    expect(rec.sources.frozenWeek11Source.storedSnapshotSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(db.writes).toEqual([{ table: "archive_export_log", op: "insert" }]);
    expect(db.tables["archive_export_log"]![0]).toMatchObject({ id: id(777), actor_id: ADMIN, scope: "individual", archive_sha256: res.archiveSha256, manifest_sha256: res.manifestSha256 });
    expect(res.filename).toMatch(/^cvi-evidence-archive_RESTRICTED_w12_[0-9a-f-]{36}_20260801T120000Z\.zip$/);
  });

  it("keeps a video as a reference marked not downloaded, and labels an unevaluated draft as a draft", async () => {
    const a = open(await runExport(fakeDb(fixture()), actor, { type: "individual", record: { workflow: "w12", recordId: id(12, "e") } }));
    const ext = JSON.parse(a.text(`records/w12/${id(12, "e")}/external-references.json`));
    expect(ext).toMatchObject({ downloaded: false, url: "https://video.example.com/watch/abc" });
    expect(ext.notice).toContain("NOT DOWNLOADED");
    expect(Object.keys(a.files).some((p) => /\.(mp4|mov|webm)$/i.test(p))).toBe(false);
    expect(a.manifest.records[0].versionState.state).toBe("draft");
    expect(a.text(`records/w12/${id(12, "e")}/derived/week-12/README.md`)).toContain("DRAFT");
    expect(Object.keys(a.files)).toContain(`records/w12/${id(12, "e")}/derived/week-12/video-briefing.md`);
  });

  it("reports missing sources instead of inventing them", async () => {
    const a = open(await runExport(fakeDb(fixture()), actor, { type: "individual", record: { workflow: "w12", recordId: id(14, "e") } }));
    const rec = a.manifest.records[0];
    expect(rec.sources.week11Current).toBeNull();
    expect(rec.missing.join("\n")).toContain("Linked Week 11 attempt record");
    expect(rec.missing.join("\n")).toContain("Week 12 instructor review");
    expect(Object.keys(a.files).some((p) => p.includes("/week11/"))).toBe(false);
  });

  it("never bundles a Week 11 record owned by a different student", async () => {
    const t = fixture();
    t["w12_attempts"]!.find((r) => r["id"] === id(12, "e"))!["source_w11_attempt_id"] = id(11, "b");
    const a = open(await runExport(fakeDb(t), actor, { type: "individual", record: { workflow: "w12", recordId: id(12, "e") } }));
    expect(Object.keys(a.files).some((p) => p.includes(id(11, "b")))).toBe(false);
    expect(Object.values(a.files).map((b) => strFromU8(b)).join("\n")).not.toContain("Avery Stone wrote this");
  });

  it("separates the PKI submission snapshot from later working state and includes review records", async () => {
    const a = open(await runExport(fakeDb(fixture()), actor, { type: "individual", record: { workflow: "pki", recordId: id(11, "3") } }));
    const base = `records/pki/${id(11, "3")}`;
    expect(a.text(`${base}/source/submission-snapshot.json`)).toContain("SUBMITTED-STATE-11");
    expect(a.text(`${base}/source/submission-snapshot.json`)).not.toContain("WORKING-STATE-11");
    expect(a.text(`${base}/source/project-working-state.json`)).toContain("CURRENT WORKING STATE");
    for (const p of ["revisions/revision-000001.json", "revisions/revision-000002.json", "revisions/revision-000003.json", "checkpoints.json", "evidence-items.json", "stage-feedback.json", "defense-record.json", "audit-events.json", "released-scenario-events.json", "assignment.json"]) expect(Object.keys(a.files)).toContain(`${base}/source/${p}`);
    expect(a.text(`${base}/source/checkpoints.json`)).toContain("Checkpoint reviewer note.");
    expect(a.text(`${base}/source/submission-snapshot.json`)).toContain("Submission reviewer note.");
    expect(Object.keys(a.files)).toContain(`${base}/derived/portfolio/README.md`);
    expect(a.manifest.records[0].versionState.formalSubmission).toMatchObject({ recorded: true, submittedRevision: 2 });
  });

  it("does not present a PKI project without a submission as submitted or final", async () => {
    const a = open(await runExport(fakeDb(fixture()), actor, { type: "individual", record: { workflow: "pki", recordId: id(12, "3") } }));
    expect(Object.keys(a.files).some((p) => p.includes("submission-snapshot"))).toBe(false);
    expect(a.manifest.records[0].versionState).toMatchObject({ state: "draft", formalSubmission: { recorded: false } });
    expect(a.manifest.records[0].missing.join("\n")).toContain("Formal submission snapshot");
    expect(a.manifest.sensitivityReview.some((f: { level: string }) => f.level === "review")).toBe(true);
  });

  it("withholds evidence containing a private key and says so", async () => {
    const res = await runExport(fakeDb(fixture()), actor, { type: "individual", record: { workflow: "pki", recordId: id(13, "3") } });
    const a = open(res);
    expect(Object.keys(a.files)).toContain(`records/pki/${id(13, "3")}/source/evidence-items.json.WITHHELD.json`);
    expect(Object.values(a.files).map((b) => strFromU8(b)).join("\n")).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(res.flags.some((f) => f.level === "withheld")).toBe(true);
  });

  it("still exports a student whose access was revoked", async () => {
    const t = fixture();
    t["user_roles"] = t["user_roles"]!.filter((r) => r["user_id"] !== DEVON);
    const a = open(await runExport(fakeDb(t), actor, { type: "individual", record: { workflow: "pki", recordId: id(14, "3") } }));
    expect(JSON.parse(a.text(`records/pki/${id(14, "3")}/source/assignment.json`)).state).toBe("revoked");
    expect(a.manifest.records[0].versionState.state).toBe("submitted");
  });

  it("never exports answer keys, instructor guidance, unreleased events, payloads or other learners' rows", async () => {
    const db = fakeDb(fixture());
    for (const rec of [{ workflow: "w12" as const, recordId: id(11, "e") }, { workflow: "pki" as const, recordId: id(11, "3") }, { workflow: "pki" as const, recordId: id(12, "3") }]) {
      const a = open(await runExport(db, actor, { type: "individual", record: rec }));
      const all = Object.values(a.files).map((b) => strFromU8(b)).join("\n");
      for (const c of CANARIES) expect(all).not.toContain(c);
      expect(Object.keys(a.files).some((p) => /instructor-key|answer|readiness/i.test(p))).toBe(false);
    }
  });

  it("fails closed: a failed read or an unlogged export releases nothing", async () => {
    const db = fakeDb(fixture());
    db.failRead = "w11_evidence";
    await expect(runExport(db, actor, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } })).rejects.toThrow(/Nothing was exported/);
    const db2 = fakeDb(fixture());
    db2.failInsert = "archive_export_log";
    await expect(runExport(db2, actor, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } })).rejects.toThrow(/no archive was released/);
    await expect(runExport(fakeDb(fixture()), actor, { type: "individual", record: { workflow: "pki", recordId: id(404, "3") } })).rejects.toThrow(/not found/);
  });
});

/* ------------------------------------- Cohort export ------------------------------------- */

describe("cohort mapping and isolation", () => {
  it("shows records with no verified mapping as unlinked and never assigns them", async () => {
    const db = fakeDb(fixture());
    const { rows } = buildListing(await loadListing(db));
    expect(rows).toHaveLength(8);
    expect(rows.every((r) => r.cohort === null)).toBe(true);
    const avery = rows.find((r) => r.recordId === id(11, "e"))!;
    expect(avery.sourceCohortLabel).toBe("2026-07");
    expect(rows.find((r) => r.recordId === id(12, "e"))!.sourceCohortLabel).toBeNull();
    expect(rows.filter((r) => r.workflow === "pki").every((r) => r.sourceCohortLabel === null)).toBe(true);
    expect(db.writes).toEqual([]);
  });

  it("refuses a cohort export with no verified mapping, an unknown cohort or a traversal-style code", async () => {
    const db = fakeDb(fixture());
    await expect(runExport(db, actor, { type: "cohort", cohortCode: "2026-07", workflow: "all" })).rejects.toThrow(/no verified records/);
    await expect(runExport(db, actor, { type: "cohort", cohortCode: "2030-01", workflow: "all" })).rejects.toThrow(/does not exist/);
    await expect(runExport(db, actor, { type: "cohort", cohortCode: "../2026-07", workflow: "all" })).rejects.toThrow(/rejected/);
    expect(db.writes).toEqual([]);
  });

  it("exports only records verified for the requested cohort", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(11, "e"), "2026-07"); link(db, "pki", id(11, "3"), "2026-07"); link(db, "w12", id(13, "e"), "2026-01");
    expect(selectCohortRecords(db.tables["archive_cohort_links"] as never, "2026-07", "all")).toHaveLength(2);
    const res = await runExport(db, actor, { type: "cohort", cohortCode: "2026-07", workflow: "all" }, fixed);
    const a = open(res);
    expect(a.manifest.scope).toMatchObject({ type: "cohort", code: "2026-07", verifiedRecordCount: 2 });
    expect(a.manifest.records.map((r: { recordId: string }) => r.recordId).sort()).toEqual([id(11, "3"), id(11, "e")].sort());
    const paths = Object.keys(a.files).join("\n");
    for (const other of [id(12, "e"), id(13, "e"), id(14, "e"), id(12, "3"), id(13, "3"), id(14, "3")]) expect(paths).not.toContain(other);
    const all = Object.values(a.files).map((b) => strFromU8(b)).join("\n");
    for (const name of ["Blake Rivera", "Casey Lin", "Devon Park"]) expect(all).not.toContain(name);
    for (const f of a.manifest.files) expect(sha256(a.files[f.path]!)).toBe(f.sha256);
    expect(res.filename).toContain("cohort_2026-07_");
    const only = open(await runExport(db, actor, { type: "cohort", cohortCode: "2026-07", workflow: "pki" }));
    expect(only.manifest.records).toHaveLength(1);
  });

  it("denies cross-cohort use: a record belongs to one cohort and cannot be claimed by another", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(11, "e"), "2026-07");
    const again = await db.from("archive_cohort_links").insert([{ workflow: "w12", record_id: id(11, "e"), cohort_code: "2026-01" }]);
    expect(again.error.message).toContain("duplicate");
    expect(selectCohortRecords(db.tables["archive_cohort_links"] as never, "2026-01", "all")).toEqual([]);
    // A link row that does not match the record's own verified cohort is refused at export.
    const forged = selectCohortRecords([{ workflow: "w12", record_id: id(11, "e"), cohort_code: "2026-01" }], "2026-01", "all");
    expect(forged).toHaveLength(1);
    db.tables["archive_cohort_links"]!.push({ id: "forged", cohort_code: "2026-01", workflow: "pki", record_id: id(404, "3") });
    await expect(runExport(db, actor, { type: "cohort", cohortCode: "2026-01", workflow: "all" })).rejects.toThrow(/not found|not verified/);
  });

  it("requires an existing authoritative label for the label basis and an existing record for every link", async () => {
    const db = fakeDb(fixture());
    await expect(planLinks(db, [{ workflow: "w12", recordId: id(11, "e") }], "source_cohort_label", "2026-07")).resolves.toEqual([{ workflow: "w12", record_id: id(11, "e"), owner_user_id: AVERY, source_value: "2026-07" }]);
    await expect(planLinks(db, [{ workflow: "w12", recordId: id(11, "e") }], "source_cohort_label", "2026-01")).rejects.toThrow(/exactly this cohort code/);
    await expect(planLinks(db, [{ workflow: "w12", recordId: id(12, "e") }], "source_cohort_label", "2026-07")).rejects.toThrow(/exactly this cohort code/);
    await expect(planLinks(db, [{ workflow: "pki", recordId: id(12, "3") }], "source_cohort_label", "2026-07")).rejects.toThrow();
    await expect(planLinks(db, [{ workflow: "pki", recordId: id(404, "3") }], "admin_reviewed", "2026-07")).rejects.toThrow(/not found/);
    await expect(planLinks(db, [{ workflow: "pki", recordId: id(12, "3") }], "admin_reviewed", "2026-07")).resolves.toEqual([{ workflow: "pki", record_id: id(12, "3"), owner_user_id: BLAKE, source_value: null }]);
    expect(db.writes).toEqual([]);
  });

  it("names the cohort in the confirmation phrase", () => { expect(cohortConfirmPhrase("2026-07")).toBe("EXPORT COHORT 2026-07"); });
});
