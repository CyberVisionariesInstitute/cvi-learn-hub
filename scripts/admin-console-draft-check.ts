/**
 * Administration Console — isolated draft check with invented accounts only.
 *
 * Runs the real account routines and the real server-side operations against a draft's own local backend.
 * It REFUSES to run anywhere else: the backend address must be local and every account in it must be an
 * @example.com account. It creates fx-*@example.com accounts, exercises refusals, deactivation, a failed deletion
 * and a deliberate deletion, then removes the fixtures it created. Run: bun scripts/admin-console-draft-check.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  adminDeps,
  deleteAccount,
  loadDetail,
  loadDirectory,
  setMembership,
  setStatus,
  type AdminDeps,
} from "../src/lib/admin/accounts.server";
import type { Attestation } from "../src/lib/admin/types";

const URL = process.env["SUPABASE_URL"] ?? "";
const SERVICE = process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "";
const ANON = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? process.env["SUPABASE_ANON_KEY"] ?? "";
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(URL))
  throw new Error("REFUSED: this check runs only against a draft's local backend.");

function sql(text: string): string {
  const r = Bun.spawnSync(["psql", "-v", "ON_ERROR_STOP=1", "-AtX", "-c", text]);
  if (r.exitCode !== 0) throw new Error(`psql failed: ${r.stderr.toString().slice(0, 400)}`);
  return r.stdout.toString().trim();
}
if (
  sql("select count(*) from auth.users where email is null or email not like '%@example.com'") !==
  "0"
)
  throw new Error("REFUSED: a non-example account exists in this database.");

const service = createClient(URL, SERVICE, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const anon = () =>
  createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
const ADMIN = "00000000-0000-4000-a000-000000000001";
const INSTRUCTOR = "00000000-0000-4000-a000-000000000002";
const PW = "fx-draft-only-1";
const SEED = {
  w11: "00000000-0000-4000-b000-000000000011",
  w12: "00000000-0000-4000-e000-000000000011",
  asg: "00000000-0000-4000-2000-000000000011",
  prj: "00000000-0000-4000-3000-000000000011",
};

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, extra = "") {
  if (ok) passed += 1;
  else failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !extra ? "" : `  [${extra}]`}`);
}
async function refused(name: string, run: () => Promise<unknown>, pattern: RegExp) {
  try {
    const r = await run();
    check(name, false, `not refused: ${JSON.stringify(r).slice(0, 160)}`);
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    check(name, pattern.test(m), m);
  }
}

async function makeUser(tag: string): Promise<string> {
  const email = `fx-${tag}@example.com`;
  const old = sql(`select id from auth.users where email='${email}'`);
  if (old) await service.auth.admin.deleteUser(old);
  const { data, error } = await service.auth.admin.createUser({
    email,
    password: PW,
    email_confirm: true,
    user_metadata: { display_name: `Fixture ${tag}` },
  });
  if (error || !data.user) throw new Error(`fixture ${tag}: ${error?.message}`);
  return data.user.id;
}
const uuid = () => crypto.randomUUID();
function clone(table: string, where: string, over: string) {
  sql(
    `insert into public.${table} select (jsonb_populate_record(null::public.${table}, to_jsonb(x) || ${over})).* from public.${table} x where ${where}`,
  );
}
/** Gives an invented account a full set of Week 11, Week 12 and PKI records copied from the example student. */
function giveRecords(user: string) {
  const a0 = uuid();
  const a1 = uuid();
  const w12 = uuid();
  const asg = uuid();
  const prj = uuid();
  clone(
    "w11_attempts",
    `x.id='${SEED.w11}'`,
    `jsonb_build_object('id','${a0}','owner_user_id','${user}','status','archived')`,
  );
  clone(
    "w11_attempts",
    `x.id='${SEED.w11}'`,
    `jsonb_build_object('id','${a1}','owner_user_id','${user}','supersedes_attempt_id','${a0}')`,
  );
  for (const t of ["w11_evidence", "w11_reviews"])
    clone(
      t,
      `x.attempt_id='${SEED.w11}'`,
      `jsonb_build_object('id',gen_random_uuid(),'attempt_id','${a1}')`,
    );
  clone(
    "w11_actions",
    `x.attempt_id='${SEED.w11}'`,
    `jsonb_build_object('id',gen_random_uuid(),'attempt_id','${a1}','idempotency_key',gen_random_uuid()::text,'actor_user_id','${user}')`,
  );
  sql(
    `insert into public.w11_reset_log (old_attempt_id,new_attempt_id,owner_user_id,actor_user_id,actor_kind,reason,idempotency_key) values ('${a0}','${a1}','${user}','${user}','learner','Fixture reset','fx-${uuid()}')`,
  );
  clone(
    "w12_attempts",
    `x.id='${SEED.w12}'`,
    `jsonb_build_object('id','${w12}','owner_user_id','${user}','source_w11_attempt_id','${a1}')`,
  );
  clone(
    "w12_reviews",
    `x.attempt_id='${SEED.w12}'`,
    `jsonb_build_object('id',gen_random_uuid(),'attempt_id','${w12}')`,
  );
  clone(
    "assignments",
    `x.id='${SEED.asg}'`,
    `jsonb_build_object('id','${asg}','user_id','${user}')`,
  );
  clone(
    "projects",
    `x.id='${SEED.prj}'`,
    `jsonb_build_object('id','${prj}','owner_id','${user}','assignment_id','${asg}')`,
  );
  for (const t of [
    "project_revisions",
    "evidence_items",
    "submissions",
    "checkpoints",
    "defense_records",
  ])
    clone(
      t,
      `x.project_id='${SEED.prj}'`,
      `jsonb_build_object('id',gen_random_uuid(),'owner_id','${user}','project_id','${prj}')`,
    );
  clone(
    "stage_feedback",
    `x.project_id='${SEED.prj}'`,
    `jsonb_build_object('id',gen_random_uuid(),'owner_id','${user}','project_id','${prj}','assignment_id','${asg}')`,
  );
  clone(
    "hidden_events",
    `x.assignment_id='${SEED.asg}'`,
    `jsonb_build_object('id',gen_random_uuid(),'assignment_id','${asg}')`,
  );
  return { a1, w12, prj, asg };
}

const OTHERS = (u: string) => {
  const w11 = `(select id from public.w11_attempts where owner_user_id='${u}')`;
  const w12 = `(select id from public.w12_attempts where owner_user_id='${u}')`;
  const asg = `(select id from public.assignments where user_id='${u}')`;
  return {
    profiles: `id<>'${u}'`,
    user_roles: `user_id<>'${u}'`,
    w11_attempts: `owner_user_id<>'${u}'`,
    w11_evidence: `attempt_id not in ${w11}`,
    w11_actions: `attempt_id not in ${w11}`,
    w11_reviews: `attempt_id not in ${w11}`,
    w11_reset_log: `owner_user_id<>'${u}'`,
    w12_attempts: `owner_user_id<>'${u}'`,
    w12_reviews: `attempt_id not in ${w12}`,
    assignments: `user_id<>'${u}'`,
    projects: `owner_id<>'${u}'`,
    project_revisions: `owner_id<>'${u}'`,
    evidence_items: `owner_id<>'${u}'`,
    submissions: `owner_id<>'${u}'`,
    checkpoints: `owner_id<>'${u}'`,
    defense_records: `owner_id<>'${u}'`,
    stage_feedback: `owner_id<>'${u}'`,
    hidden_events: `assignment_id not in ${asg}`,
    audit_log: "true",
    scenario_packages: "true",
    scenario_student_views: "true",
    archive_cohorts: "true",
    archive_cohort_links: "true",
    archive_cohort_link_events: "true",
    archive_export_log: "true",
    admin_cohort_memberships: "true",
    admin_account_status: "true",
  } as Record<string, string>;
};
/** A fingerprint of every row that does NOT belong to the given account, table by table. */
function fingerprintOthers(u: string): string {
  const parts = Object.entries(OTHERS(u)).map(
    ([t, w]) =>
      `select '${t}:' || count(*) || ':' || coalesce(md5(string_agg(md5(x::text), '' order by md5(x::text))), '') from public.${t} x where ${w}`,
  );
  parts.push(
    `select 'auth.users:' || count(*) || ':' || coalesce(md5(string_agg(id::text || coalesce(email,'') || coalesce(banned_until::text,''), '' order by id)), '') from auth.users where id<>'${u}'`,
  );
  return sql(parts.join(" union all "));
}
const exists = (u: string) => sql(`select count(*) from auth.users where id='${u}'`) === "1";
/** Counts, with plain queries, every stored record that still belongs to an account ID. */
function leftover(
  u: string,
  recordIds: { a1: string; w12: string; prj: string; asg: string },
): string {
  const q = [
    `select count(*) from public.profiles where id='${u}'`,
    `select count(*) from public.user_roles where user_id='${u}'`,
    `select count(*) from public.w11_attempts where owner_user_id='${u}'`,
    `select count(*) from public.w11_evidence where attempt_id='${recordIds.a1}'`,
    `select count(*) from public.w11_actions where attempt_id='${recordIds.a1}'`,
    `select count(*) from public.w11_reviews where attempt_id='${recordIds.a1}'`,
    `select count(*) from public.w11_reset_log where owner_user_id='${u}'`,
    `select count(*) from public.w12_attempts where owner_user_id='${u}'`,
    `select count(*) from public.w12_reviews where attempt_id='${recordIds.w12}'`,
    `select count(*) from public.assignments where user_id='${u}'`,
    `select count(*) from public.projects where owner_id='${u}'`,
    ...[
      "project_revisions",
      "evidence_items",
      "submissions",
      "checkpoints",
      "defense_records",
      "stage_feedback",
    ].map(
      (t) =>
        `select count(*) from public.${t} where owner_id='${u}' or project_id='${recordIds.prj}'`,
    ),
    `select count(*) from public.hidden_events where assignment_id='${recordIds.asg}'`,
  ];
  return sql(
    `select sum(c) from (${q
      .map((x) => `(${x})`)
      .join(" union all ")
      .replace(/\(select count\(\*\)/g, "(select count(*) as c")}) z`,
  );
}
async function signIn(tag: string): Promise<SupabaseClient> {
  const c = anon();
  const { error } = await c.auth.signInWithPassword({
    email: tag.includes("@") ? tag : `fx-${tag}@example.com`,
    password: tag.includes("@") ? "demo-archive-1" : PW,
  });
  if (error) throw new Error(`sign-in ${tag}: ${error.message}`);
  return c;
}
const att = (over: Partial<Attestation> = {}): Attestation => ({
  refType: "manual",
  exportId: "",
  checksum: "",
  manualRef: "SharePoint / Example Archive / FX-0001",
  verifiedOn: "2026-08-01",
  note: "Opened the archive and compared every file.",
  allArchived: true,
  noOtherAssignment: true,
  irreversible: true,
  activePkiFinished: true,
  ...over,
});

const deps = await adminDeps();
const created: string[] = [];
try {
  // ---------- fixtures ----------
  const del = await makeUser("delete");
  const ctrl = await makeUser("control");
  const unknown = await makeUser("unknown");
  const multi = await makeUser("multi");
  const exp = await makeUser("export");
  created.push(del, ctrl, unknown, multi, exp);
  const delRec = giveRecords(del);
  giveRecords(ctrl);
  giveRecords(unknown);
  giveRecords(multi);
  const expRec = giveRecords(exp);
  await setMembership(deps, ADMIN, {
    userId: del,
    cohortCode: "EXAMPLE-2026-07",
    status: "completed",
    note: "Fixture: invented roster check.",
  });
  await setMembership(deps, ADMIN, {
    userId: exp,
    cohortCode: "EXAMPLE-2026-07",
    status: "completed",
    note: "Fixture: invented roster check.",
  });
  await setMembership(deps, ADMIN, {
    userId: ctrl,
    cohortCode: "EXAMPLE-2026-07",
    status: "active",
    note: "Fixture: invented roster check.",
  });
  await setMembership(deps, ADMIN, {
    userId: multi,
    cohortCode: "EXAMPLE-2026-01",
    status: "transferred",
    note: "Fixture: moved cohorts.",
  });
  await setMembership(deps, ADMIN, {
    userId: multi,
    cohortCode: "EXAMPLE-2026-07",
    status: "active",
    note: "Fixture: joined after transfer.",
  });
  // Evidence Archive link and export entries for the accounts that will be deleted, through the archive's own routines.
  for (const r of [delRec, expRec]) {
    const v = await service.rpc("archive_verify_links", {
      _actor: ADMIN,
      _cohort_code: "EXAMPLE-2026-07",
      _basis: "admin_reviewed",
      _note: "Fixture link for an invented record.",
      _records: [{ workflow: "w12", recordId: r.w12 }],
    });
    if (v.error) throw new Error(`archive link: ${v.error.message}`);
  }
  const exportId = uuid();
  const exportSha = "ab".repeat(32);
  const lg = await service.rpc("archive_log_export", {
    _actor: ADMIN,
    _export_id: exportId,
    _scope: "individual",
    _cohort_code: null as never,
    _record_refs: [`w12:${expRec.w12}`],
    _file_count: 3,
    _manifest_sha256: "cd".repeat(32),
    _archive_sha256: exportSha,
    _archive_bytes: 1234,
    _withheld_count: 0,
    _excluded_count: 0,
  });
  if (lg.error) throw new Error(`archive export log: ${lg.error.message}`);
  const lg2 = await service.rpc("archive_log_export", {
    _actor: ADMIN,
    _export_id: uuid(),
    _scope: "individual",
    _cohort_code: null as never,
    _record_refs: [`w12:${delRec.w12}`],
    _file_count: 3,
    _manifest_sha256: "ef".repeat(32),
    _archive_sha256: "12".repeat(32),
    _archive_bytes: 1234,
    _withheld_count: 0,
    _excluded_count: 0,
  });
  if (lg2.error) throw new Error(`archive export log: ${lg2.error.message}`);

  // ---------- 1. direct unauthorised access ----------
  const learner = await signIn("control");
  const instructor = await signIn("demo-instructor@example.com");
  const adminBrowser = await signIn("demo-admin@example.com");
  for (const [who, c] of [
    ["student", learner],
    ["instructor", instructor],
    ["administrator browser session", adminBrowser],
  ] as const) {
    for (const [fn, args] of [
      ["admin_directory", { _actor: ADMIN }],
      ["admin_account_detail", { _actor: ADMIN, _user: del }],
      [
        "admin_set_account_status",
        { _actor: ADMIN, _user: del, _status: "deactivated", _reason: "bypass attempt" },
      ],
      [
        "admin_set_cohort_membership",
        {
          _actor: ADMIN,
          _user: del,
          _cohort: "EXAMPLE-2026-07",
          _status: "completed",
          _note: "bypass attempt",
        },
      ],
      [
        "admin_begin_account_deletion",
        { _actor: ADMIN, _user: del, _fingerprint: "x", _typed: "x", _att: att() },
      ],
      ["admin_finish_account_deletion", { _actor: ADMIN, _event: uuid(), _error: "" }],
      [
        "admin_log_event",
        {
          _actor: ADMIN,
          _user: del,
          _action: "delete_account",
          _outcome: "deleted",
          _ref: null,
          _details: {},
        },
      ],
      ["admin_account_counts", { _user: del }],
    ] as const) {
      const r = await c.rpc(fn as never, args as never);
      check(
        `${who} cannot call ${fn} directly`,
        !!r.error && r.data == null,
        JSON.stringify(r.data).slice(0, 80),
      );
    }
    for (const t of ["admin_account_status", "admin_cohort_memberships", "admin_account_events"]) {
      const ins = await c.from(t as never).insert({
        user_id: del,
        status: "deactivated",
        changed_by: ADMIN,
        cohort_code: "EXAMPLE-2026-07",
        note: "bypass",
        verified_by: ADMIN,
        updated_by: ADMIN,
        actor_id: ADMIN,
        account_id: del,
        action: "deactivate",
        outcome: "ok",
      } as never);
      check(`${who} cannot insert into ${t}`, !!ins.error);
      const upd = await c
        .from(t as never)
        .update({ status: "active" } as never)
        .neq("status" as never, "zz" as never)
        .select();
      check(`${who} cannot update ${t}`, !!upd.error || (upd.data ?? []).length === 0);
      const sel = await c.from(t as never).select("*");
      check(
        `${who} ${who.startsWith("admin") ? "can" : "cannot"} read ${t}`,
        who.startsWith("admin") ? !sel.error : (sel.data ?? []).length === 0,
      );
    }
  }
  await refused(
    "a non-administrator actor is refused by the routines themselves",
    () => loadDirectory(deps, INSTRUCTOR),
    /Forbidden/,
  );
  await refused(
    "a student actor is refused by the routines themselves",
    () => setStatus(deps, ctrl, { userId: del, status: "deactivated", reason: "bypass attempt" }),
    /Forbidden/,
  );

  // ---------- 2. directory ----------
  const dir = await loadDirectory(deps, ADMIN);
  const row = dir.accounts.find((a) => a.id === del);
  check(
    "directory lists the fixture with counts",
    !!row &&
      row.w11Attempts === 2 &&
      row.w11Evidence >= 1 &&
      row.w12Attempts === 1 &&
      row.pkiAssignments === 1 &&
      row.archiveLinks === 1,
  );
  check(
    "directory shows unknown cohort as unknown, with no inferred membership",
    dir.accounts.find((a) => a.id === unknown)?.memberships.length === 0,
  );
  check(
    "directory shows both memberships for a transfer",
    dir.accounts.find((a) => a.id === multi)?.memberships.length === 2,
  );
  check(
    "a record-level archive link did not create a cohort membership",
    sql(`select count(*) from admin_cohort_memberships where user_id='${unknown}'`) === "0",
  );

  // ---------- 3. deactivate / reactivate ----------
  await refused(
    "cannot deactivate your own account",
    () => setStatus(deps, ADMIN, { userId: ADMIN, status: "deactivated", reason: "self test" }),
    /own account/,
  );
  await refused(
    "cannot deactivate an instructor",
    () =>
      setStatus(deps, ADMIN, {
        userId: INSTRUCTOR,
        status: "deactivated",
        reason: "protected test",
      }),
    /protected/,
  );
  check(
    "protected and self refusals changed nothing",
    sql(
      `select count(*) from admin_account_status where user_id in ('${ADMIN}','${INSTRUCTOR}')`,
    ) === "0",
  );
  const open = await signIn("delete");
  const before = await open.from("w11_attempts").select("id");
  check(
    "before deactivation the student reads their own Week 11 attempts",
    (before.data ?? []).length === 2,
  );
  const s1 = await setStatus(deps, ADMIN, {
    userId: del,
    status: "deactivated",
    reason: "Fixture: course ended.",
  });
  check(
    "deactivation completes (records restriction + sign-in block)",
    s1.complete && s1.signinBlocked,
  );
  for (const t of [
    "w11_attempts",
    "w11_evidence",
    "w12_attempts",
    "projects",
    "evidence_items",
    "submissions",
    "assignments",
    "project_revisions",
    "checkpoints",
  ]) {
    const r = await open.from(t as never).select("id");
    check(
      `deactivated account's still-open session reads nothing from ${t}`,
      !r.error && (r.data ?? []).length === 0,
      r.error?.message,
    );
  }
  const wr = await open.from("evidence_items").insert({
    project_id: delRec.prj,
    owner_id: del,
    stage: "analyze",
    week: 1,
    title: "x",
    body: "x",
    payload: {},
  } as never);
  check("deactivated account's still-open session cannot write PKI evidence", !!wr.error);
  const up = await open
    .from("projects")
    .update({ updated_at: new Date().toISOString() } as never)
    .eq("id", delRec.prj)
    .select("id");
  check(
    "deactivated account's still-open session cannot update its project",
    !!up.error || (up.data ?? []).length === 0,
  );
  check(
    "the database reports the open session as blocked",
    (await open.rpc("account_access_blocked" as never)).data === true,
  );
  const again = await anon().auth.signInWithPassword({
    email: "fx-delete@example.com",
    password: PW,
  });
  check("deactivated account cannot sign in again", !!again.error, again.error?.message);
  const sess = (await open.auth.getSession()).data.session;
  const ref = await anon().auth.refreshSession({ refresh_token: sess?.refresh_token ?? "" });
  check("deactivated account's session cannot be renewed", !!ref.error, ref.error?.message);
  check(
    "administrator still reads the deactivated account's records",
    ((await adminBrowser.from("w11_attempts").select("id").eq("owner_user_id", del)).data ?? [])
      .length === 2,
  );
  check(
    "instructor still reads the deactivated account's records",
    ((await instructor.from("w12_attempts").select("id").eq("owner_user_id", del)).data ?? [])
      .length === 1,
  );
  check(
    "another active student is unaffected",
    ((await learner.from("w11_attempts").select("id")).data ?? []).length === 2 &&
      (await learner.rpc("account_access_blocked" as never)).data === false,
  );
  check(
    "deactivation deleted nothing",
    sql(`select count(*) from w11_attempts where owner_user_id='${del}'`) === "2" && exists(del),
  );
  const s2 = await setStatus(deps, ADMIN, {
    userId: del,
    status: "active",
    reason: "Fixture: restored for the test.",
  });
  check("reactivation completes", s2.complete && s2.status === "active");
  const back = await signIn("delete");
  check(
    "reactivated account signs in and reads its records again",
    ((await back.from("w11_attempts").select("id")).data ?? []).length === 2,
  );
  // Sign-in block failing: the result must say so and must not claim completion.
  const flaky: AdminDeps = { ...deps, setSigninBlocked: async () => "503 unavailable" };
  const s3 = await setStatus(flaky, ADMIN, {
    userId: exp,
    status: "deactivated",
    reason: "Fixture: sign-in block failure.",
  });
  check(
    "a failed sign-in block is reported as partly done, not complete",
    !s3.complete && !s3.signinBlocked && /Partly done/.test(s3.message),
  );
  check(
    "the failed sign-in block is in the account history",
    sql(
      `select count(*) from admin_account_events where account_id='${exp}' and action='signin_block' and outcome='failed'`,
    ) === "1",
  );
  await refused(
    "deletion is refused while sign-in is not blocked",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: exp,
        fingerprint: (await loadDetail(deps, ADMIN, exp)).fingerprint,
        typed: "DELETE fx-export@example.com",
        attestation: att(),
      }),
    /Sign-in is not blocked/,
  );
  check(
    "retrying deactivation finishes the sign-in block",
    (
      await setStatus(deps, ADMIN, {
        userId: exp,
        status: "deactivated",
        reason: "Fixture: retry.",
      })
    ).complete,
  );

  // ---------- 4. deletion refusals ----------
  const fp = async (u: string) => (await loadDetail(deps, ADMIN, u)).fingerprint;
  await refused(
    "cannot delete your own account",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: ADMIN,
        fingerprint: await fp(ADMIN),
        typed: "DELETE demo-admin@example.com",
        attestation: att(),
      }),
    /own account/,
  );
  await refused(
    "cannot delete an instructor",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: INSTRUCTOR,
        fingerprint: await fp(INSTRUCTOR),
        typed: "DELETE demo-instructor@example.com",
        attestation: att(),
      }),
    /protected/,
  );
  await refused(
    "cannot delete an active account in an active cohort",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: ctrl,
        fingerprint: await fp(ctrl),
        typed: "DELETE fx-control@example.com",
        attestation: att(),
      }),
    /deactivated first.*active in a cohort|active in a cohort/,
  );
  await refused(
    "cannot delete an active account even with ended cohort",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: await fp(del),
        typed: "DELETE fx-delete@example.com",
        attestation: att(),
      }),
    /must be deactivated first/,
  );
  await setStatus(deps, ADMIN, {
    userId: del,
    status: "deactivated",
    reason: "Fixture: course ended.",
  });
  await setStatus(deps, ADMIN, {
    userId: unknown,
    status: "deactivated",
    reason: "Fixture: course ended.",
  });
  await setStatus(deps, ADMIN, {
    userId: multi,
    status: "deactivated",
    reason: "Fixture: course ended.",
  });
  await refused(
    "cannot delete when cohort is unknown",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: unknown,
        fingerprint: await fp(unknown),
        typed: "DELETE fx-unknown@example.com",
        attestation: att(),
      }),
    /Cohort is unknown/,
  );
  await refused(
    "cannot delete when one of several memberships is active",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: multi,
        fingerprint: await fp(multi),
        typed: "DELETE fx-multi@example.com",
        attestation: att(),
      }),
    /active in a cohort/,
  );
  const good = await fp(del);
  await refused(
    "refused without the 'everything is archived' confirmation",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ allArchived: false as never }),
      }),
    /Every confirmation/,
  );
  await refused(
    "refused without the 'no other assignment' confirmation",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ noOtherAssignment: false as never }),
      }),
    /Every confirmation/,
  );
  await refused(
    "refused without the 'permanent' confirmation",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ irreversible: false as never }),
      }),
    /Every confirmation/,
  );
  await refused(
    "refused with no archive reference",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ manualRef: "" }),
      }),
    /archive reference was not accepted/,
  );
  await refused(
    "refused with a future verification date",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ verifiedOn: "2999-01-01" }),
      }),
    /verification date/,
  );
  await refused(
    "refused with an impossible verification date",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ verifiedOn: "2026-02-31" }),
      }),
    /verification date/,
  );
  await refused(
    "refused with a missing evidence note",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ note: "ok" }),
      }),
    /evidence note/,
  );
  await refused(
    "refused with an export reference that is not in the export log",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ refType: "export", exportId: uuid(), checksum: "00".repeat(32) }),
      }),
    /archive reference was not accepted/,
  );
  await refused(
    "refused with a real export ID but the wrong checksum",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att({ refType: "export", exportId, checksum: "00".repeat(32) }),
      }),
    /archive reference was not accepted/,
  );
  await refused(
    "an export log entry alone does not make an account deletable (no attestation given)",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: {} as never,
      }),
    /Every confirmation/,
  );
  await refused(
    "refused when the typed identity is another account's",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-control@example.com",
        attestation: att(),
      }),
    /does not match this account/,
  );
  await refused(
    "refused when the typed identity differs in case or spacing",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "delete fx-delete@example.com ",
        attestation: att(),
      }),
    /does not match this account/,
  );
  await refused(
    "refused with a preview from another account",
    async () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: await fp(exp),
        typed: "DELETE fx-delete@example.com",
        attestation: att(),
      }),
    /changed after the preview/,
  );
  // Stale preview: a record is added after the preview was taken.
  clone(
    "w11_evidence",
    `x.attempt_id='${SEED.w11}'`,
    `jsonb_build_object('id',gen_random_uuid(),'attempt_id','${delRec.a1}','evidence_key','EV-STALE-001')`,
  );
  await refused(
    "refused when records changed after the preview (stale preview)",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: good,
        typed: "DELETE fx-delete@example.com",
        attestation: att(),
      }),
    /changed after the preview/,
  );
  const stale2 = await fp(del);
  await setMembership(deps, ADMIN, {
    userId: del,
    cohortCode: "EXAMPLE-2026-01",
    status: "withdrawn",
    note: "Fixture: added after the preview.",
  });
  await refused(
    "refused when cohort membership changed after the preview",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: stale2,
        typed: "DELETE fx-delete@example.com",
        attestation: att(),
      }),
    /changed after the preview/,
  );
  check(
    "every refusal left the accounts in place",
    [ADMIN, INSTRUCTOR, ctrl, del, unknown, multi, exp].every(exists),
  );
  check(
    "refusals recorded no deletion attempt",
    sql(
      `select count(*) from admin_account_events where action='delete_account' and account_id in ('${del}','${ctrl}','${unknown}','${multi}','${exp}')`,
    ) === "0",
  );

  // ---------- 5. failure path ----------
  const othersBefore = fingerprintOthers(del);
  const linksBefore =
    sql("select count(*) from archive_cohort_links") +
    "/" +
    sql("select count(*) from archive_cohort_link_events") +
    "/" +
    sql("select count(*) from archive_export_log");
  const broken: AdminDeps = { ...deps, deleteUser: async () => "500 Database error deleting user" };
  const f = await deleteAccount(broken, ADMIN, {
    userId: del,
    fingerprint: await fp(del),
    typed: "DELETE fx-delete@example.com",
    attestation: att(),
  });
  check(
    "a failed removal is reported as failed, never as deleted",
    f.outcome === "failed" && /not deleted/.test(f.message),
  );
  check(
    "after the failed removal the account and its records are intact",
    exists(del) && sql(`select count(*) from w11_attempts where owner_user_id='${del}'`) === "2",
  );
  check(
    "the failed attempt is recorded (started + failed)",
    sql(
      `select string_agg(outcome, ',' order by seq) from admin_account_events where account_id='${del}' and action='delete_account'`,
    ) === "started,failed",
  );
  const lost: AdminDeps = {
    ...deps,
    deleteUser: async () => "503",
    rpc: async (n, a) =>
      n === "admin_finish_account_deletion"
        ? { data: null, error: { message: "connection lost" } }
        : deps.rpc(n, a),
  };
  const u = await deleteAccount(lost, ADMIN, {
    userId: del,
    fingerprint: await fp(del),
    typed: "DELETE fx-delete@example.com",
    attestation: att(),
  });
  check(
    "an outcome that could not be recorded is reported as unknown, not as success",
    u.outcome === "unrecorded" && /could not be recorded/.test(u.message),
  );

  // ---------- 6. deliberate deletion of the invented learner ----------
  const detail = await loadDetail(deps, ADMIN, del);
  check(
    "preview lists what will be deleted and what is kept",
    detail.blockers.length === 0 &&
      Number(detail.counts.deleted["w11_attempts"]) === 2 &&
      Number(detail.counts.deleted["w11_reset_log"]) === 1 &&
      Number(detail.counts.deleted["pki_projects"]) === 1 &&
      Number(detail.counts.kept["archive_cohort_links"]) === 1 &&
      Number(detail.counts.kept["archive_exports"]) === 1,
  );
  const expected = Object.values(detail.counts.deleted).reduce((a, b) => a + Number(b), 0);
  const ok = await deleteAccount(deps, ADMIN, {
    userId: del,
    fingerprint: detail.fingerprint,
    typed: "DELETE fx-delete@example.com",
    attestation: att(),
  });
  check(
    `deliberate deletion succeeds (${expected} records previewed)`,
    ok.outcome === "deleted" && ok.remaining === 0,
    ok.message,
  );
  check("the sign-in account is gone", !exists(del));
  const left = leftover(del, delRec);
  check("every Week 11, Week 12 and PKI record of the deleted account is gone", left === "0", left);
  check(
    "no other account, record, cohort, archive entry or membership changed",
    fingerprintOthers(del) === othersBefore,
  );
  check(
    "archive links, link history and export log entries were kept",
    sql("select count(*) from archive_cohort_links") +
      "/" +
      sql("select count(*) from archive_cohort_link_events") +
      "/" +
      sql("select count(*) from archive_export_log") ===
      linksBefore,
  );
  check(
    "the kept archive link still names the deleted record and owner",
    sql(
      `select count(*) from archive_cohort_links where owner_user_id='${del}' and record_id='${delRec.w12}'`,
    ) === "1",
  );
  check(
    "verified cohort membership history was kept",
    sql(`select count(*) from admin_cohort_memberships where user_id='${del}'`) === "2",
  );
  const ev = sql(
    `select outcome || '|' || account_email || '|' || actor_email || '|' || (details->>'accountStillExists') from admin_account_events where account_id='${del}' and action='delete_account' order by seq desc limit 1`,
  );
  check(
    "the deletion outcome is recorded with account, actor and result",
    ev === "deleted|fx-delete@example.com|demo-admin@example.com|false",
    ev,
  );
  const st = sql(
    `select (details->'archiveReference'->>'manualRef') || '|' || (details->>'verifiedOn') || '|' || (details->'recordsAtDeletion'->>'w11_attempts') from admin_account_events where account_id='${del}' and action='delete_account' and outcome='started' order by seq desc limit 1`,
  );
  check(
    "the deletion record holds the archive reference, verification date and record counts",
    st === "SharePoint / Example Archive / FX-0001|2026-08-01|2",
    st,
  );
  check(
    "the deletion record holds no evidence content or credentials",
    sql(
      `select count(*) from admin_account_events where account_id='${del}' and (details::text ~* 'observation|conclusion|password|snapshot|token')`,
    ) === "0",
  );
  const directoryAfter = await loadDirectory(deps, ADMIN);
  check(
    "the deleted account left the directory and appears in recent deletions",
    !directoryAfter.accounts.some((a) => a.id === del) &&
      directoryAfter.recentDeletions.some((d) => d.accountId === del && d.outcome === "deleted"),
  );
  await refused(
    "a deleted account cannot be deleted again",
    () =>
      deleteAccount(deps, ADMIN, {
        userId: del,
        fingerprint: detail.fingerprint,
        typed: "DELETE fx-delete@example.com",
        attestation: att(),
      }),
    /no longer exists/,
  );

  // Deletion with a verified Evidence Archive export reference.
  const d2 = await loadDetail(deps, ADMIN, exp);
  const ok2 = await deleteAccount(deps, ADMIN, {
    userId: exp,
    fingerprint: d2.fingerprint,
    typed: "DELETE fx-export@example.com",
    attestation: att({
      refType: "export",
      exportId: exportId.toUpperCase(),
      checksum: exportSha.toUpperCase(),
      manualRef: "",
    }),
  });
  check(
    "deletion with a matching export ID and checksum succeeds",
    ok2.outcome === "deleted" && !exists(exp),
  );
  check(
    "the export reference is stored with the deletion record",
    sql(
      `select details->'archiveReference'->>'exportId' from admin_account_events where account_id='${exp}' and outcome='started'`,
    ) === exportId,
  );

  // ---------- 7. history is append-only, even for the server's privileged client ----------
  const u1 = await service
    .from("admin_account_events")
    .update({ outcome: "ok" } as never)
    .eq("account_id", del)
    .select("id");
  const d1 = await service.from("admin_account_events").delete().eq("account_id", del).select("id");
  check(
    "account history cannot be edited or removed",
    (!!u1.error || (u1.data ?? []).length === 0) &&
      (!!d1.error || (d1.data ?? []).length === 0) &&
      Number(sql(`select count(*) from admin_account_events where account_id='${del}'`)) >= 6,
  );
  const m1 = await service
    .from("admin_cohort_memberships")
    .delete()
    .eq("user_id", del)
    .select("id");
  check("cohort membership history cannot be removed", !!m1.error || (m1.data ?? []).length === 0);
} finally {
  // Remove the invented accounts this check created. History entries about them are permanent and stay.
  for (const id of created) if (exists(id)) await service.auth.admin.deleteUser(id);
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
