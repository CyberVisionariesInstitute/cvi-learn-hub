import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { ArchiveFileSet, assertUuid, safePath, scanSensitive, sha256 } from "./bundle.server";
import { linkIssue, loadPkiBundle, requireAdmin, type Db } from "./load.server";
import type { ExportLogEntry, TrustedWrites } from "./trusted.server";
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
interface Fake extends Db { tables: Tables; writes: { table: string; op: string }[]; failRead?: string }
/** Stand-in for the server-only write path: records what the export asked the server to log. */
function fakeTrusted(fail = false): Pick<TrustedWrites, "logExport"> & { logged: { actorId: string; entry: ExportLogEntry }[] } {
  const t = { logged: [] as { actorId: string; entry: ExportLogEntry }[], async logExport(actorId: string, entry: ExportLogEntry) { if (fail) throw new Error("log failed"); t.logged.push({ actorId, entry }); } };
  return t;
}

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
          // The caller's own session has no write access to any archive table.
          if (table.startsWith("archive_")) return { error: { message: "permission denied for table" } };
          const list = Array.isArray(v) ? v : [v];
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
    archive_cohort_links: [], archive_cohort_link_events: [], archive_export_log: [], w11_attempts: [], w11_evidence: [], w11_reviews: [], w11_actions: [], w11_reset_log: [], w12_attempts: [], w12_reviews: [],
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
const link = (db: Fake, workflow: string, recordId: string, code: string, owner: string, extra: Row = {}) => db.tables["archive_cohort_links"]!.push({ id: `${workflow}-${recordId}`, cohort_code: code, workflow, record_id: recordId, owner_user_id: owner, basis: "admin_reviewed", source_value: null, note: "reviewed", verified_by: ADMIN, verified_at: "2026-07-30T00:00:00Z", status: "active", assurance: "server_verified", ...extra });
const exp = (db: Db, req: Parameters<typeof runExport>[3], trusted = fakeTrusted(), ...rest: [(() => Date)?, (() => string)?]) => runExport(db, trusted, actor, req, ...rest);
const allText = (a: { files: Record<string, Uint8Array> }) => Object.values(a.files).map((b) => strFromU8(b)).join("\n");
function open(res: { zipBase64: string }) {
  const zip = Buffer.from(res.zipBase64, "base64");
  const files = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(zip))).map(([k, v]) => [k, v]));
  const text = (p: string) => strFromU8(files[p]!);
  return { zip, files, text, manifest: JSON.parse(text("MANIFEST.json")) as { files: { path: string; sha256: string; bytes: number; kind: string }[]; records: any[]; scope: any; exportedBy: any; sensitivityReview: { items: any[]; limits: string[] }; evaluatedCommit: any; completeness: any; cohortExclusions: any[]; limits: any } };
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
      // The trusted write path is reached only after the role check, and the actor is always the verified session.
      if (body.includes("trustedWrites")) expect(body.indexOf("trustedWrites")).toBeGreaterThan(body.indexOf("requireAdmin("));
      for (const call of body.match(/\.(createCohort|verifyLinks|withdrawLink)\(([^,)]+)/g) ?? []) expect(call).toMatch(/\(context\.userId$/);
      for (const call of body.match(/runExport\(db, await trustedWrites\(\), \{ userId: ([^,]+)/g) ?? []) expect(call).toMatch(/userId: context\.userId$/);
      expect(body).not.toMatch(/\.(insert|update|delete|upsert)\(/);
    }
  });
  it("uses the privileged client only in the trusted write module, and there only to call the archive routines", () => {
    for (const f of readdirSync("src/lib/archive").filter((f) => !f.endsWith(".test.ts"))) {
      const src = readFileSync(`src/lib/archive/${f}`, "utf8");
      expect(src).not.toMatch(/SERVICE_ROLE|PHASE3_EXPORT_SECRET|process\.env|fetch\(/);
      if (f !== "trusted.server.ts") { expect(src).not.toMatch(/client\.server|supabaseAdmin/); continue; }
      expect(src.match(/supabaseAdmin\.\w+/g)!.every((c) => c === "supabaseAdmin.rpc")).toBe(true);
      expect([...src.matchAll(/\.rpc\("([^"]+)"/g)].map((m) => m[1]).sort()).toEqual(["archive_create_cohort", "archive_log_export", "archive_verify_links", "archive_withdraw_link"]);
      expect(src).not.toMatch(/\.from\(/);
    }
    // Nothing the browser loads may import the trusted module or the privileged client.
    for (const f of ["src/routes/admin.evidence-archive.tsx", "src/lib/archive/types.ts", "src/components/demo-lab/DemoLabShell.tsx", "src/hooks/useIsStaff.ts"]) expect(readFileSync(f, "utf8")).not.toMatch(/\.server|supabaseAdmin/);
  });
  it("the hardening migration removes every client write, keeps audit rows append-only and limits the routines to the server", () => {
    const sql = readFileSync("drizzle/migrations/0002_archive_hardening_trusted_writes.sql", "utf8");
    expect(sql).toMatch(/REVOKE ALL ON public\.archive_cohorts, public\.archive_cohort_links, public\.archive_export_log FROM PUBLIC, anon, authenticated, service_role;/);
    expect(sql).not.toMatch(/GRANT[^;]*(INSERT|UPDATE|DELETE|ALL)[^;]*ON public\.archive_[^;]*;/i);
    expect(sql).not.toMatch(/CREATE POLICY[^;]*FOR (INSERT|UPDATE|DELETE|ALL)/i);
    for (const t of ["archive_export_log", "archive_cohort_link_events"]) expect(sql).toMatch(new RegExp(`BEFORE UPDATE OR DELETE ON public\\.${t} FOR EACH ROW EXECUTE FUNCTION public\\.archive_block_change`));
    expect(sql).toMatch(/BEFORE DELETE ON public\.archive_cohort_links FOR EACH ROW/);
    const fns = [...sql.matchAll(/CREATE FUNCTION public\.(archive_\w+)\([^$]*?\$\$/g)];
    expect(fns.map((m) => m[1]).sort()).toEqual(["archive_assert_admin", "archive_block_change", "archive_create_cohort", "archive_log_export", "archive_verify_links", "archive_withdraw_link"]);
    for (const m of fns) expect(m[0]).toContain("SET search_path = ''");
    for (const name of ["archive_create_cohort", "archive_verify_links", "archive_withdraw_link", "archive_log_export"]) {
      const body = sql.slice(sql.indexOf(`CREATE FUNCTION public.${name}(`));
      expect(body.slice(0, body.indexOf("END $$"))).toContain("PERFORM public.archive_assert_admin(_actor);");
      expect(sql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon, authenticated;`));
    }
    expect([...sql.matchAll(/GRANT EXECUTE ON FUNCTION[^;]* TO ([^;]+);/g)].every((m) => m[1] === "service_role")).toBe(true);
    // The mapping history got the database's default permissions when it was created; a follow-up removes them.
    expect(readFileSync("drizzle/migrations/0003_archive_link_events_read_only.sql", "utf8")).toMatch(/REVOKE ALL ON public\.archive_cohort_link_events FROM PUBLIC, anon, authenticated, service_role;\s*GRANT SELECT ON public\.archive_cohort_link_events TO authenticated, service_role;/);
    // Actor, time and assurance are set by the routine, never supplied.
    expect(sql).not.toMatch(/_created_at|_verified_at|_assurance|_owner_user_id\b\s+uuid\s*[,)]/);
  });
  it("no migration carries example accounts or learner rows, and nothing in the app or its build runs the example data", () => {
    for (const f of readdirSync("drizzle/migrations").filter((f) => f.endsWith(".sql"))) {
      const sql = readFileSync(`drizzle/migrations/${f}`, "utf8");
      // Account routines may read the sign-in accounts; no migration may write them or carry example accounts.
      expect(sql).not.toMatch(/(INSERT INTO|UPDATE|DELETE FROM|ALTER TABLE|TRUNCATE)\s+auth\.|auth\.identities|example\.com|demo-archive/);
      for (const m of sql.matchAll(/(INSERT INTO|UPDATE|DELETE FROM)\s+public\.(\w+)/g)) expect(m[2]).toMatch(/^(archive_|admin_)/);
    }
    for (const f of ["package.json", "vite.config.ts", "drizzle.config.ts"]) expect(readFileSync(f, "utf8")).not.toMatch(/seed/i);
    const seed = readFileSync("db/seed.sql", "utf8");
    expect(seed.split("\n").find((l) => l.trim() && !l.startsWith("--"))).toContain("SEED_REFUSED_REAL_ACCOUNTS_PRESENT");
    const domains = [...seed.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)].map((m) => m[1]!);
    expect(domains.length).toBeGreaterThan(5);
    expect(domains.filter((d) => d !== "example.com" && !d.endsWith(".example.com") && !d.endsWith(".example"))).toEqual([]);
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

describe("sensitive content fails closed", () => {
  const cats = (text: string, isJson = false) => scanSensitive(text, isJson).map((f) => `${f.confidence}:${f.category}`);
  it("recognises high-confidence and merely possible secrets, and leaves clean writing alone", () => {
    expect(cats("-----BEGIN PRIVATE KEY-----")).toEqual(["high:private key block"]);
    expect(cats('"refresh_token": "abcdefghijklmnop"')).toEqual(["high:access or refresh token value"]);
    expect(cats("Authorization: Bearer abcdef123456")).toEqual(["high:authorization header value"]);
    expect(cats("the lab password: Winter2026!")).toEqual(["possible:possible password"]);
    expect(cats("client_secret=abcd1234efgh")).toEqual(["possible:possible API key or secret"]);
    expect(cats("see postgres://svc:hunter2pass@db.internal/app")).toEqual(["possible:URL with embedded credentials"]);
    for (const clean of ["ordinary student writing about private keys, passwords and API secrets in general", "Reset the user's password and rotate the key.", "https://video.example.com/watch/abc", "Sign-in at 09:14: MFA satisfied"]) expect(cats(clean)).toEqual([]);
  });
  it("screens nested and escaped JSON, including values under credential-style field names, and reports where without the value", () => {
    const nested = JSON.stringify({ a: { list: [{ note: "ok" }, { note: "line one\npassword: Winter2026!" }] }, cfg: { apiKey: "zzzz-not-pattern" }, url: "https://u:p4ssw0rd@host.example/x" });
    const found = scanSensitive(nested, true);
    expect(found.map((f) => f.location).sort()).toEqual(["$.a.list[1].note", "$.cfg.apiKey", "$.url"]);
    expect(JSON.stringify(found)).not.toMatch(/Winter2026|zzzz-not-pattern|p4ssw0rd/);
    // The raw serialized form hides the key/value pair from a plain text scan; the nested scan still finds it.
    expect(scanSensitive(JSON.stringify({ password: "Winter2026!" }), true)).toHaveLength(1);
  });
  it("withholds both kinds as whole files with a notice, a hash and no value; clean evidence is included unaltered", () => {
    const set = new ArchiveFileSet();
    const key = "x -----BEGIN EC PRIVATE KEY----- y", possible = JSON.stringify({ items: [{ body: "db password: Winter2026!" }] }), clean = JSON.stringify({ items: [{ body: "Reviewed the certificate chain." }] });
    set.add(["s", "a.json"], key, "source_record", "pki:1");
    set.add(["s", "b.json"], possible, "source_record", "pki:1");
    set.add(["s", "c.json"], clean, "source_record", "pki:1");
    expect(set.files.map((f) => f.path)).toEqual(["s/a.json.WITHHELD.json", "s/b.json.WITHHELD.json", "s/c.json"]);
    expect(strFromU8(set.files[2]!.bytes)).toBe(clean);
    const notice = JSON.parse(strFromU8(set.files[1]!.bytes));
    expect(notice).toMatchObject({ status: "WITHHELD — NOT IN THIS ARCHIVE", withheldSha256: sha256(possible), matchedValuesIncluded: false, categories: ["possible password"], matchLocations: ["$.items[0].body — possible password"] });
    expect(set.files.map((f) => strFromU8(f.bytes)).join("\n")).not.toMatch(/BEGIN EC PRIVATE KEY|Winter2026/);
    expect(set.flags.map((f) => [f.level, f.confidence])).toEqual([["withheld", "high"], ["withheld", "possible"]]);
    expect(JSON.stringify(set.flags)).not.toMatch(/Winter2026/);
  });
  it("withholds a file added earlier or later that repeats a matched value in another form", () => {
    const set = new ArchiveFileSet();
    set.add(["d", "before.md"], "Notes\n\n| field | value |\n| secret | Tr0ub4dor-and-3 |\n", "derived_artifact", "pki:1");
    set.add(["s", "state.json"], JSON.stringify({ secret: "Tr0ub4dor-and-3" }), "source_record", "pki:1");
    set.add(["d", "after.md"], "value was Tr0ub4dor-and-3 here", "derived_artifact", "pki:1");
    set.sweep();
    expect(set.files.map((f) => f.path).sort()).toEqual(["d/after.md.WITHHELD.json", "d/before.md.WITHHELD.json", "s/state.json.WITHHELD.json"]);
    expect(set.files.map((f) => strFromU8(f.bytes)).join("\n")).not.toContain("Tr0ub4dor");
  });
  it("replaces a matching value in archive-written summaries with a marker and refuses to finish if one remains", () => {
    const set = new ArchiveFileSet();
    const meta = set.sanitizeMeta({ url: "https://user:s3cretpass@video.example.com/v", ok: "plain" }, "records/x/record.json", "w12:1");
    expect(meta.ok).toBe("plain");
    expect(meta.url).toContain("WITHHELD FROM THIS ARCHIVE");
    expect(JSON.stringify([meta, set.flags])).not.toContain("s3cretpass");
    const bad = new ArchiveFileSet();
    bad.add(["note.json"], JSON.stringify({ note: "password: Winter2026!" }), "archive_metadata");
    expect(() => bad.assertMetadataClean()).toThrow("ARCHIVE_METADATA_SENSITIVE");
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
    const trusted = fakeTrusted();
    const res = await exp(db, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } }, trusted, fixed, () => id(777));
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
    // Nothing is written through the caller's session; the server logs the digests it computed from the released bytes.
    expect(db.writes).toEqual([]);
    expect(trusted.logged).toEqual([{ actorId: ADMIN, entry: { exportId: id(777), scope: "individual", cohortCode: null, recordRefs: [`w12:${id(11, "e")}`], fileCount: res.fileCount, manifestSha256: sha256(a.files["MANIFEST.json"]!), archiveSha256: sha256(a.zip), archiveBytes: a.zip.length, withheldCount: 0, excludedCount: 0 } }]);
    expect(res.partial).toBe(false);
    expect(a.manifest.completeness.status).toBe("NO IN-APPLICATION CONTENT WITHHELD");
    expect(a.manifest.completeness.statement).toContain("never a complete record");
    expect(a.manifest.limits).toMatchObject({ maxRecordsPerExport: 120, maxPkiRevisionsPerProject: 300 });
    expect(a.manifest.sensitivityReview.limits.join(" ")).toContain("not proof");
    expect(res.filename).toMatch(/^cvi-evidence-archive_RESTRICTED_w12_[0-9a-f-]{36}_20260801T120000Z\.zip$/);
  });

  it("keeps a video as a reference marked not downloaded, and labels an unevaluated draft as a draft", async () => {
    const a = open(await exp(fakeDb(fixture()), { type: "individual", record: { workflow: "w12", recordId: id(12, "e") } }));
    const ext = JSON.parse(a.text(`records/w12/${id(12, "e")}/external-references.json`));
    expect(ext).toMatchObject({ downloaded: false, url: "https://video.example.com/watch/abc" });
    expect(ext.notice).toContain("NOT DOWNLOADED");
    expect(Object.keys(a.files).some((p) => /\.(mp4|mov|webm)$/i.test(p))).toBe(false);
    expect(a.manifest.records[0].versionState.state).toBe("draft");
    expect(a.text(`records/w12/${id(12, "e")}/derived/week-12/README.md`)).toContain("DRAFT");
    expect(Object.keys(a.files)).toContain(`records/w12/${id(12, "e")}/derived/week-12/video-briefing.md`);
  });

  it("reports missing sources instead of inventing them", async () => {
    const a = open(await exp(fakeDb(fixture()), { type: "individual", record: { workflow: "w12", recordId: id(14, "e") } }));
    const rec = a.manifest.records[0];
    expect(rec.sources.week11Current).toBeNull();
    expect(rec.missing.join("\n")).toContain("Linked Week 11 attempt record");
    expect(rec.missing.join("\n")).toContain("Week 12 instructor review");
    expect(Object.keys(a.files).some((p) => p.includes("/week11/"))).toBe(false);
  });

  it("never bundles a Week 11 record owned by a different student", async () => {
    const t = fixture();
    t["w12_attempts"]!.find((r) => r["id"] === id(12, "e"))!["source_w11_attempt_id"] = id(11, "b");
    const a = open(await exp(fakeDb(t), { type: "individual", record: { workflow: "w12", recordId: id(12, "e") } }));
    expect(Object.keys(a.files).some((p) => p.includes(id(11, "b")))).toBe(false);
    expect(Object.values(a.files).map((b) => strFromU8(b)).join("\n")).not.toContain("Avery Stone wrote this");
  });

  it("separates the PKI submission snapshot from later working state and includes review records", async () => {
    const a = open(await exp(fakeDb(fixture()), { type: "individual", record: { workflow: "pki", recordId: id(11, "3") } }));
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
    const a = open(await exp(fakeDb(fixture()), { type: "individual", record: { workflow: "pki", recordId: id(12, "3") } }));
    expect(Object.keys(a.files).some((p) => p.includes("submission-snapshot"))).toBe(false);
    expect(a.manifest.records[0].versionState).toMatchObject({ state: "draft", formalSubmission: { recorded: false } });
    expect(a.manifest.records[0].missing.join("\n")).toContain("Formal submission snapshot");
  });

  it("withholds a suspected password and marks the export partial everywhere it is reported", async () => {
    const trusted = fakeTrusted();
    const res = await exp(fakeDb(fixture()), { type: "individual", record: { workflow: "pki", recordId: id(12, "3") } }, trusted, fixed);
    const a = open(res);
    const base = `records/pki/${id(12, "3")}`;
    expect(Object.keys(a.files)).toContain(`${base}/source/evidence-items.json.WITHHELD.json`);
    expect(Object.keys(a.files)).not.toContain(`${base}/source/evidence-items.json`);
    expect(allText(a)).not.toContain("example-not-real-1");
    expect(JSON.stringify(res.flags) + res.manifestJson + res.filename).not.toContain("example-not-real-1");
    expect(res.partial).toBe(true);
    expect(res.withheldCount).toBeGreaterThanOrEqual(1);
    expect(res.filename).toContain("_RESTRICTED_PARTIAL_pki_");
    expect(a.manifest.completeness).toMatchObject({ status: "PARTIAL — content was withheld or records were excluded", withheldItems: res.withheldCount });
    expect(a.manifest.records[0].withheldFromThisArchive).toContain(`${base}/source/evidence-items.json`);
    expect(a.text("README-RESTRICTED-ARCHIVE.md")).toContain("**PARTIAL**");
    const review = JSON.parse(a.text("WITHHELD-FOR-CONTROLLED-REVIEW.json"));
    expect(review.items.some((i: { path: string; categories: string[] }) => i.path.endsWith("evidence-items.json") && i.categories.includes("possible password"))).toBe(true);
    expect(review.procedure.join(" ")).toContain("no override");
    expect(trusted.logged[0]!.entry.withheldCount).toBe(res.withheldCount);
    // Every withheld file is absent, and each notice's hash matches the manifest.
    for (const f of a.manifest.files) expect(sha256(a.files[f.path]!)).toBe(f.sha256);
  });

  it("withholds a video link that carries credentials instead of archiving it", async () => {
    const t = fixture();
    (t["w12_attempts"]!.find((r) => r["id"] === id(12, "e"))!["content"] as { video: { url: string } }).video.url = "https://viewer:Open-Sesame-99@video.example.com/watch/abc";
    const res = await exp(fakeDb(t), { type: "individual", record: { workflow: "w12", recordId: id(12, "e") } });
    const a = open(res);
    expect(allText(a) + res.manifestJson).not.toContain("Open-Sesame-99");
    expect(JSON.parse(a.text(`records/w12/${id(12, "e")}/external-references.json`)).url).toContain("WITHHELD FROM THIS ARCHIVE");
    expect(Object.keys(a.files)).toContain(`records/w12/${id(12, "e")}/source/week12-content.json.WITHHELD.json`);
    expect(res.partial).toBe(true);
  });

  it("withholds evidence containing a private key and says so", async () => {
    const res = await exp(fakeDb(fixture()), { type: "individual", record: { workflow: "pki", recordId: id(13, "3") } });
    const a = open(res);
    expect(Object.keys(a.files)).toContain(`records/pki/${id(13, "3")}/source/evidence-items.json.WITHHELD.json`);
    expect(Object.values(a.files).map((b) => strFromU8(b)).join("\n")).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(res.flags.some((f) => f.level === "withheld" && f.confidence === "high")).toBe(true);
    expect(res.partial).toBe(true);
  });

  it("still exports a student whose access was revoked", async () => {
    const t = fixture();
    t["user_roles"] = t["user_roles"]!.filter((r) => r["user_id"] !== DEVON);
    const a = open(await exp(fakeDb(t), { type: "individual", record: { workflow: "pki", recordId: id(14, "3") } }));
    expect(JSON.parse(a.text(`records/pki/${id(14, "3")}/source/assignment.json`)).state).toBe("revoked");
    expect(a.manifest.records[0].versionState.state).toBe("submitted");
  });

  it("never exports answer keys, instructor guidance, unreleased events, payloads or other learners' rows", async () => {
    const db = fakeDb(fixture());
    for (const rec of [{ workflow: "w12" as const, recordId: id(11, "e") }, { workflow: "pki" as const, recordId: id(11, "3") }, { workflow: "pki" as const, recordId: id(12, "3") }]) {
      const a = open(await exp(db, { type: "individual", record: rec }));
      const all = allText(a);
      for (const c of CANARIES) expect(all).not.toContain(c);
      expect(Object.keys(a.files).some((p) => /instructor-key|answer|readiness/i.test(p))).toBe(false);
    }
  });

  it("fails closed: a failed read or an unlogged export releases nothing", async () => {
    const db = fakeDb(fixture());
    db.failRead = "w11_evidence";
    await expect(exp(db, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } })).rejects.toThrow(/Nothing was exported/);
    const db2 = fakeDb(fixture());
    await expect(exp(db2, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } }, fakeTrusted(true))).rejects.toThrow(/no archive was released/);
    expect(db2.writes).toEqual([]);
    await expect(exp(fakeDb(fixture()), { type: "individual", record: { workflow: "pki", recordId: id(404, "3") } })).rejects.toThrow(/not found/);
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
    await expect(exp(db, { type: "cohort", cohortCode: "2026-07", workflow: "all" })).rejects.toThrow(/no verified records/);
    await expect(exp(db, { type: "cohort", cohortCode: "2030-01", workflow: "all" })).rejects.toThrow(/does not exist/);
    await expect(exp(db, { type: "cohort", cohortCode: "../2026-07", workflow: "all" })).rejects.toThrow(/rejected/);
    expect(db.writes).toEqual([]);
  });

  it("exports only records verified for the requested cohort", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(11, "e"), "2026-07", AVERY); link(db, "pki", id(11, "3"), "2026-07", AVERY); link(db, "w12", id(13, "e"), "2026-01", CASEY);
    expect(selectCohortRecords(db.tables["archive_cohort_links"] as never, "2026-07", "all")).toHaveLength(2);
    const res = await exp(db, { type: "cohort", cohortCode: "2026-07", workflow: "all" }, fakeTrusted(), fixed);
    const a = open(res);
    expect(a.manifest.scope).toMatchObject({ type: "cohort", code: "2026-07", verifiedRecordCount: 2 });
    expect(a.manifest.records.map((r: { recordId: string }) => r.recordId).sort()).toEqual([id(11, "3"), id(11, "e")].sort());
    const paths = Object.keys(a.files).join("\n");
    for (const other of [id(12, "e"), id(13, "e"), id(14, "e"), id(12, "3"), id(13, "3"), id(14, "3")]) expect(paths).not.toContain(other);
    const all = allText(a);
    for (const name of ["Blake Rivera", "Casey Lin", "Devon Park"]) expect(all).not.toContain(name);
    for (const f of a.manifest.files) expect(sha256(a.files[f.path]!)).toBe(f.sha256);
    expect(res.filename).toContain("cohort_2026-07_");
    const only = open(await exp(db, { type: "cohort", cohortCode: "2026-07", workflow: "pki" }));
    expect(only.manifest.records).toHaveLength(1);
  });

  it("denies cross-cohort use: a record is exported only for the cohort its own active link names", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(11, "e"), "2026-07", AVERY);
    expect(selectCohortRecords(db.tables["archive_cohort_links"] as never, "2026-01", "all")).toEqual([]);
    await expect(exp(db, { type: "cohort", cohortCode: "2026-01", workflow: "all" })).rejects.toThrow(/no verified records/);
    await expect(planLinks(db, [{ workflow: "w12", recordId: id(11, "e") }], "admin_reviewed", "2026-01")).rejects.toThrow(/already hold an active cohort link/);
  });

  it("flags a link whose owner, record or PKI assignment no longer matches the stored record", () => {
    const l = { owner_user_id: AVERY };
    expect(linkIssue("w12", l, { exists: true, ownerId: AVERY })).toBeNull();
    expect(linkIssue("w12", l, { exists: true, ownerId: BLAKE })).toBe("owner_mismatch");
    expect(linkIssue("w12", l, { exists: false, ownerId: null })).toBe("record_missing");
    expect(linkIssue("pki", l, { exists: true, ownerId: AVERY, assignmentOwnerId: AVERY })).toBeNull();
    expect(linkIssue("pki", l, { exists: true, ownerId: AVERY, assignmentOwnerId: BLAKE })).toBe("assignment_owner_mismatch");
    expect(linkIssue("pki", l, { exists: true, ownerId: AVERY, assignmentOwnerId: null })).toBe("assignment_owner_mismatch");
  });

  it("excludes stale, mismatched and dangling links from a cohort export and says so, never attributing them to a student", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(11, "e"), "2026-07", AVERY);
    link(db, "w12", id(12, "e"), "2026-07", AVERY);            // forged or stale: the stored record belongs to Blake
    link(db, "pki", id(404, "3"), "2026-07", AVERY);           // dangling: no such project
    link(db, "pki", id(13, "3"), "2026-07", CASEY);
    db.tables["assignments"]!.find((r) => r["id"] === id(13, "2"))!["user_id"] = DEVON; // assignment now belongs to another account
    const trusted = fakeTrusted();
    const res = await exp(db, { type: "cohort", cohortCode: "2026-07", workflow: "all" }, trusted, fixed);
    const a = open(res);
    expect(a.manifest.records.map((r: { recordId: string }) => r.recordId)).toEqual([id(11, "e")]);
    expect([...res.excluded].sort((x, y) => (x.record < y.record ? -1 : 1))).toEqual([{ record: `pki:${id(13, "3")}`, issue: "assignment_owner_mismatch" }, { record: `pki:${id(404, "3")}`, issue: "record_missing" }, { record: `w12:${id(12, "e")}`, issue: "owner_mismatch" }]);
    expect(a.manifest.cohortExclusions).toHaveLength(3);
    expect(a.manifest.scope).toMatchObject({ verifiedRecordCount: 4, exportedRecordCount: 1 });
    expect(a.manifest.completeness.cohortRecordsExcluded).toBe(3);
    expect(res.partial).toBe(true);
    expect(res.filename).toContain("_PARTIAL_cohort_2026-07_");
    const text = allText(a);
    for (const name of ["Blake Rivera", "Casey Lin"]) expect(text).not.toContain(name);
    for (const other of [id(12, "e"), id(13, "3")]) expect(Object.keys(a.files).join("\n")).not.toContain(other);
    expect(trusted.logged[0]!.entry).toMatchObject({ recordRefs: [`w12:${id(11, "e")}`], excludedCount: 3 });
    // The listing shows the same picture before anyone exports.
    const listing = buildListing(await loadListing(db));
    expect(listing.rows.find((r) => r.recordId === id(12, "e"))!.cohort).toMatchObject({ code: "2026-07", issue: "owner_mismatch" });
    expect(listing.rows.find((r) => r.recordId === id(13, "3"))!.cohort!.issue).toBe("assignment_owner_mismatch");
    expect(listing.danglingLinks).toEqual([expect.objectContaining({ recordId: id(404, "3"), issue: "record_missing" })]);
    expect(listing.cohorts.find((c) => c.code === "2026-07")).toMatchObject({ verifiedRecords: 1, inconsistentLinks: 3 });
  });

  it("refuses a cohort export when every verified link is flagged, and ignores withdrawn links", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(12, "e"), "2026-07", AVERY);
    await expect(exp(db, { type: "cohort", cohortCode: "2026-07", workflow: "all" })).rejects.toThrow(/Reconcile the cohort links first/);
    const db2 = fakeDb(fixture());
    link(db2, "w12", id(11, "e"), "2026-07", AVERY, { status: "withdrawn", status_changed_at: "2026-08-01T00:00:00Z", status_reason: "Wrong cohort" });
    await expect(exp(db2, { type: "cohort", cohortCode: "2026-07", workflow: "all" })).rejects.toThrow(/no verified records/);
    const row = buildListing(await loadListing(db2)).rows.find((r) => r.recordId === id(11, "e"))!;
    expect(row.cohort).toBeNull();
    expect(row.linkWithdrawn).toMatchObject({ code: "2026-07", reason: "Wrong cohort" });
    // The individual archive of a withdrawn-link record carries no cohort link.
    expect(open(await exp(db2, { type: "individual", record: { workflow: "w12", recordId: id(11, "e") } })).manifest.records[0].cohortLink).toBeNull();
  });

  it("marks pre-hardening links and log entries as legacy, and still checks them against the stored record", async () => {
    const db = fakeDb(fixture());
    link(db, "w12", id(11, "e"), "2026-07", AVERY, { assurance: "legacy_client_write", status: undefined });
    db.tables["archive_export_log"]!.push({ id: id(5), actor_id: ADMIN, scope: "individual", cohort_code: null, record_refs: ["w12:x"], file_count: 3, manifest_sha256: "a".repeat(64), archive_sha256: "b".repeat(64), created_at: "2026-07-01T00:00:00Z", assurance: "legacy_client_write", withheld_count: null, excluded_count: null });
    db.tables["archive_cohort_link_events"]!.push({ id: id(6), link_id: "x", action: "legacy_import", workflow: "w12", record_id: id(11, "e"), owner_user_id: AVERY, cohort_code: "2026-07", basis: "admin_reviewed", reason: "Recorded before server-only writes were enforced.", actor_id: ADMIN, assurance: "legacy_client_write", created_at: "2026-07-30T00:00:00Z" });
    const listing = buildListing(await loadListing(db));
    expect(listing.rows.find((r) => r.recordId === id(11, "e"))!.cohort).toMatchObject({ assurance: "legacy_client_write", issue: null });
    expect(listing.exportLog[0]).toMatchObject({ assurance: "legacy_client_write", withheldCount: null });
    expect(listing.linkEvents[0]).toMatchObject({ action: "legacy_import", assurance: "legacy_client_write", studentName: "Avery Stone" });
    const a = open(await exp(db, { type: "cohort", cohortCode: "2026-07", workflow: "all" }));
    expect(a.manifest.records[0].cohortLink).toMatchObject({ assurance: "legacy_client_write", usableForCohortExport: true });
  });

  it("keeps PKI assignment-level evidence out when the assignment belongs to another account", async () => {
    const t = fixture();
    const asg = id(12, "2"), proj = id(12, "3");
    t["audit_log"]!.push({ id: id(120, "9"), actor_id: BLAKE, assignment_id: asg, project_id: null, action: "assignment.note", detail: { reason: "ASSIGNMENT-LEVEL-EVENT" }, created_at: "2026-07-12T00:00:00Z" });
    t["audit_log"]!.push({ id: id(121, "9"), actor_id: AVERY, assignment_id: id(11, "2"), project_id: proj, action: "project.saved", detail: { reason: "OTHER-ASSIGNMENT-EVENT" }, created_at: "2026-07-12T00:00:00Z" });
    const ok = (await loadPkiBundle(fakeDb(t), proj))!;
    expect(ok.assignmentIssue).toBeNull();
    expect(ok.audit.map((x) => x["id"]).sort()).toEqual([id(12, "9"), id(120, "9")].sort());
    t["assignments"]!.find((r) => r["id"] === asg)!["user_id"] = AVERY;
    const db = fakeDb(t);
    const b = (await loadPkiBundle(db, proj))!;
    expect(b.assignment).toBeNull();
    expect(b.assignmentIssue).toBe("assignment_owner_mismatch");
    expect(b.audit.map((x) => x["id"])).toEqual([id(12, "9")]);
    expect(b.events).toEqual([]);
    const a = open(await exp(db, { type: "individual", record: { workflow: "pki", recordId: proj } }));
    expect(allText(a)).not.toMatch(/ASSIGNMENT-LEVEL-EVENT|OTHER-ASSIGNMENT-EVENT|Released event/);
    expect(a.manifest.records[0].ownershipIssue).toContain("different account");
    await expect(planLinks(db, [{ workflow: "pki", recordId: proj }], "admin_reviewed", "2026-07")).rejects.toThrow(/cannot be attributed/);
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
