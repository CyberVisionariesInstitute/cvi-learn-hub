import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { adminError, deleteAccount, setMembership, setStatus, type AdminDeps } from "./accounts.server";
import { decideAccess } from "./account-guard.server";
import {
  UNKNOWN_COHORT,
  attestationSchema,
  cohortSummary,
  deleteConfirmPhrase,
  filterDirectory,
  historyNote,
  isProtected,
  roleSummary,
  type Attestation,
  type DirectoryAccount,
} from "./types";

const acct = (over: Partial<DirectoryAccount>): DirectoryAccount => ({
  id: "00000000-0000-4000-a000-0000000000aa",
  email: "pat@example.com",
  name: "Pat Example",
  createdAt: "2026-01-01T00:00:00Z",
  lastSignInAt: null,
  signinBlocked: false,
  roles: ["student"],
  status: "active",
  memberships: [],
  w11Attempts: 0,
  w11Evidence: 0,
  w12Attempts: 0,
  pkiAssignments: 0,
  pkiActive: 0,
  pkiEvidence: 0,
  pkiSubmissions: 0,
  archiveLinks: 0,
  ...over,
});
const att = (over: Record<string, unknown> = {}) => ({
  refType: "manual",
  manualRef: "SharePoint / Example / 0001",
  verifiedOn: "2026-08-01",
  note: "Opened and compared every file.",
  allArchived: true,
  noOtherAssignment: true,
  irreversible: true,
  ...over,
});

type Call = [string, Record<string, unknown>];
function fake(
  over: Partial<AdminDeps> & { fail?: Record<string, string>; data?: Record<string, unknown> } = {},
) {
  const calls: Call[] = [];
  const auth: string[] = [];
  const deps: AdminDeps = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (over.fail?.[name]) return { data: null, error: { message: over.fail[name]! } };
      return { data: over.data?.[name] ?? "11111111-1111-4111-8111-111111111111", error: null };
    },
    setSigninBlocked:
      over.setSigninBlocked ??
      (async (_u, blocked) => {
        auth.push(blocked ? "block" : "unblock");
        return null;
      }),
    deleteUser:
      over.deleteUser ??
      (async () => {
        auth.push("delete");
        return null;
      }),
  };
  return { deps, calls, auth, names: () => calls.map((c) => c[0]) };
}
const ACTOR = "00000000-0000-4000-a000-000000000001";
const TARGET = "00000000-0000-4000-a000-0000000000aa";
const input = {
  userId: TARGET,
  fingerprint: "a".repeat(64),
  typed: "DELETE pat@example.com",
  attestation: attestationSchema.parse(att()) as Attestation,
};

describe("student cohort assignments", () => {
  it("records only the selected student and cohort using the verified actor", async () => {
    const f = fake();
    await setMembership(f.deps, ACTOR, { userId: TARGET, cohortCode: "CF-2027", status: "active", note: "Checked the class roster" });
    expect(f.calls).toEqual([["admin_set_cohort_membership", {
      _actor: ACTOR, _user: TARGET, _cohort: "CF-2027", _status: "active", _note: "Checked the class roster",
    }]]);
    expect(f.auth).toEqual([]);
  });

  it("does not confirm an assignment when persistence fails", async () => {
    const f = fake({ fail: { admin_set_cohort_membership: "write failed" } });
    await expect(setMembership(f.deps, ACTOR, { userId: TARGET, cohortCode: "CF-2027", status: "active", note: "Checked roster" })).rejects.toThrow("Cohort membership not saved.");
  });
});

describe("directory helpers", () => {
  it("never states a cohort that was not verified", () => {
    expect(cohortSummary([])).toBe("Unknown");
    expect(cohortSummary([{ cohort: "C1", status: "recorded_in_error" }])).toBe("Unknown");
    expect(
      cohortSummary([
        { cohort: "C1", status: "transferred" },
        { cohort: "C2", status: "active" },
      ], [
        { code: "C1", title: "CyberFoundations Autumn" },
        { code: "C2", title: "CyberFoundations Winter" },
      ]),
    ).toBe("CyberFoundations Autumn (transferred out), CyberFoundations Winter (active in this cohort)");
  });
  it("does not substitute an internal identifier when the cohort name is unavailable", () => {
    expect(cohortSummary([{ cohort: "cohort-123456", status: "active" }]))
      .toBe("Cohort name unavailable (active in this cohort)");
  });
  it("treats administrators and instructors as protected", () => {
    expect(isProtected({ roles: ["student", "instructor"] })).toBe(true);
    expect(isProtected({ roles: ["admin"] })).toBe(true);
    expect(isProtected({ roles: ["student"] })).toBe(false);
    expect(roleSummary(["student", "admin", "instructor"])).toBe("Administrator + Instructor");
    expect(roleSummary([])).toBe("Student");
  });
  it("filters by search, role, status and verified cohort, including unknown", () => {
    const list = [
      acct({
        id: "1",
        name: "Avery",
        email: "avery@example.com",
        memberships: [{ cohort: "C1", status: "active" }],
      }),
      acct({ id: "2", name: "Blake", email: "blake@example.com", status: "deactivated" }),
      acct({ id: "3", name: "Staff", email: "staff@example.com", roles: ["instructor"] }),
      acct({
        id: "4",
        name: "Devon",
        email: "devon@example.com",
        memberships: [{ cohort: "C1", status: "recorded_in_error" }],
      }),
    ];
    expect(filterDirectory(list, { q: "BLAKE" }).map((a) => a.id)).toEqual(["2"]);
    expect(filterDirectory(list, { role: "staff" }).map((a) => a.id)).toEqual(["3"]);
    expect(filterDirectory(list, { role: "student" }).map((a) => a.id)).toEqual(["1", "2", "4"]);
    expect(filterDirectory(list, { status: "deactivated" }).map((a) => a.id)).toEqual(["2"]);
    expect(filterDirectory(list, { cohort: "C1" }).map((a) => a.id)).toEqual(["1"]);
    expect(filterDirectory(list, { cohort: UNKNOWN_COHORT }).map((a) => a.id)).toEqual([
      "2",
      "3",
      "4",
    ]);
  });
  it("shows only known history fields", () => {
    expect(historyNote({ reason: "Course ended", secret: "sk_live_x" })).toBe(
      " · reason: Course ended",
    );
    expect(
      historyNote({
        archiveReference: { refType: "manual", manualRef: "Box 7" },
        verifiedOn: "2026-08-01",
      }),
    ).toBe(" · archive reference: Box 7 · verified on 2026-08-01");
    expect(historyNote(null)).toBe("");
  });
});

describe("deletion attestation", () => {
  it("requires the exact account identity to be typed", () => {
    expect(deleteConfirmPhrase("pat@example.com")).toBe("DELETE pat@example.com");
  });
  it("accepts a complete manual or export reference", () => {
    expect(attestationSchema.safeParse(att()).success).toBe(true);
    expect(
      attestationSchema.safeParse(
        att({
          refType: "export",
          manualRef: "",
          exportId: "11111111-1111-4111-8111-111111111111",
          checksum: "ab".repeat(32),
        }),
      ).success,
    ).toBe(true);
  });
  it.each([
    ["an unticked archive confirmation", { allArchived: false }],
    ["an unticked assignment confirmation", { noOtherAssignment: false }],
    ["an unticked permanence confirmation", { irreversible: false }],
    ["a missing verification date", { verifiedOn: "" }],
    ["a short evidence note", { note: "ok" }],
    ["a short manual reference", { manualRef: "x" }],
    [
      "an export reference without a checksum",
      { refType: "export", exportId: "11111111-1111-4111-8111-111111111111", checksum: "" },
    ],
    [
      "an export reference with a malformed ID",
      { refType: "export", exportId: "not-an-id", checksum: "ab".repeat(32) },
    ],
    ["an unknown reference type", { refType: "none" }],
  ])("rejects %s", (_name, over) => {
    expect(attestationSchema.safeParse(att(over)).success).toBe(false);
  });
});

describe("refusal messages", () => {
  it("names every reason a deletion is blocked", () => {
    const m = adminError(
      { message: "ADMIN_DELETE_BLOCKED:PROTECTED_ROLE,COHORT_UNKNOWN" },
      "x",
    ).message;
    expect(m).toMatch(/protected/);
    expect(m).toMatch(/Cohort is unknown/);
    expect(m).toMatch(/Nothing was deleted/);
  });
  it("does not pass database text through", () => {
    expect(
      adminError({ message: 'relation "auth.users" permission denied' }, "Fallback.").message,
    ).toBe("Fallback.");
    expect(adminError({ message: "ADMIN_ATTESTATION_INVALID:date" }, "x").message).toMatch(
      /verification date/,
    );
  });
});

describe("deactivate and reactivate", () => {
  it("restricts records first, then blocks sign-in, and records the step", async () => {
    const f = fake();
    const r = await setStatus(f.deps, ACTOR, {
      userId: TARGET,
      status: "deactivated",
      reason: "Course ended",
    });
    expect(r).toMatchObject({ status: "deactivated", signinBlocked: true, complete: true });
    expect(f.names()).toEqual(["admin_set_account_status", "admin_record_signin_step"]);
    expect(f.auth).toEqual(["block"]);
    expect(f.calls[1]![1]).toMatchObject({ _blocked: true, _ok: true });
  });
  it("does not block sign-in when the database refuses", async () => {
    const f = fake({ fail: { admin_set_account_status: "ADMIN_PROTECTED_ROLE" } });
    await expect(
      setStatus(f.deps, ACTOR, { userId: TARGET, status: "deactivated", reason: "Course ended" }),
    ).rejects.toThrow(/protected/);
    expect(f.auth).toEqual([]);
  });
  it("says so when the sign-in block fails or the service is unreachable", async () => {
    for (const setSigninBlocked of [
      async () => "503 down",
      async () => {
        throw new Error("network");
      },
    ]) {
      const f = fake({ setSigninBlocked });
      const r = await setStatus(f.deps, ACTOR, {
        userId: TARGET,
        status: "deactivated",
        reason: "Course ended",
      });
      expect(r.complete).toBe(false);
      expect(r.signinBlocked).toBe(false);
      expect(r.message).toMatch(/Partly done/);
      expect(f.calls[1]![1]).toMatchObject({ _ok: false });
    }
  });
  it("keeps the account deactivated when the sign-in block cannot be lifted", async () => {
    const f = fake({ setSigninBlocked: async () => "503 down" });
    const r = await setStatus(f.deps, ACTOR, {
      userId: TARGET,
      status: "active",
      reason: "Restored",
    });
    expect(r).toMatchObject({ status: "deactivated", complete: false });
    expect(f.names()).not.toContain("admin_set_account_status");
  });
  it("reactivates only after sign-in is allowed again", async () => {
    const f = fake();
    const r = await setStatus(f.deps, ACTOR, {
      userId: TARGET,
      status: "active",
      reason: "Restored",
    });
    expect(r).toMatchObject({ status: "active", complete: true });
    expect(f.auth).toEqual(["unblock"]);
    expect(f.names()).toEqual([
      "admin_account_preview",
      "admin_set_account_status",
      "admin_record_signin_step",
    ]);
  });
});

describe("account deletion", () => {
  it("refuses the actor's own account before anything else", async () => {
    const f = fake();
    await expect(deleteAccount(f.deps, TARGET, input)).rejects.toThrow(/own account/);
    expect(f.calls).toEqual([]);
    expect(f.auth).toEqual([]);
  });
  it.each([
    "ADMIN_DELETE_BLOCKED:COHORT_ACTIVE",
    "ADMIN_PREVIEW_STALE",
    "ADMIN_CONFIRM_MISMATCH",
    "ADMIN_ATTESTATION_INCOMPLETE",
    "ADMIN_ARCHIVE_REF_INVALID",
    "ADMIN_FORBIDDEN",
    "something unexpected",
  ])("never removes the account when the database answers %s", async (code) => {
    const f = fake({ fail: { admin_begin_account_deletion: code } });
    await expect(deleteAccount(f.deps, ACTOR, input)).rejects.toThrow();
    expect(f.auth).toEqual([]);
    expect(f.names()).toEqual(["admin_begin_account_deletion"]);
  });
  it("passes the verified actor, the preview fingerprint and the typed text to the database gate", async () => {
    const f = fake({
      data: { admin_finish_account_deletion: { outcome: "deleted", remaining: 0 } },
    });
    const r = await deleteAccount(f.deps, ACTOR, input);
    expect(r.outcome).toBe("deleted");
    expect(f.calls[0]).toEqual([
      "admin_begin_account_deletion",
      {
        _actor: ACTOR,
        _user: TARGET,
        _fingerprint: input.fingerprint,
        _typed: input.typed,
        _att: input.attestation,
      },
    ]);
    expect(f.auth).toEqual(["delete"]);
    expect(f.calls[1]![1]).toMatchObject({ _actor: ACTOR, _error: "" });
  });
  it("reports the outcome the database found, not what the removal call claimed", async () => {
    const claimedOk = fake({
      data: { admin_finish_account_deletion: { outcome: "failed", remaining: 12 } },
    });
    expect((await deleteAccount(claimedOk.deps, ACTOR, input)).outcome).toBe("failed");
    const partial = fake({
      data: { admin_finish_account_deletion: { outcome: "partial", remaining: 3 } },
    });
    const p = await deleteAccount(partial.deps, ACTOR, input);
    expect(p).toMatchObject({ outcome: "partial", remaining: 3 });
    expect(p.message).toMatch(/3 related record/);
  });
  it("records a failed removal and never calls it deleted", async () => {
    for (const deleteUser of [
      async () => "500 Database error",
      async () => {
        throw new Error("network");
      },
    ]) {
      const f = fake({
        deleteUser,
        data: { admin_finish_account_deletion: { outcome: "failed", remaining: 9 } },
      });
      const r = await deleteAccount(f.deps, ACTOR, input);
      expect(r.outcome).toBe("failed");
      expect(r.message).toMatch(/not deleted/);
      expect(String(f.calls[1]![1]["_error"]).length).toBeGreaterThan(0);
    }
  });
  it("admits when the outcome could not be recorded", async () => {
    const f = fake({ fail: { admin_finish_account_deletion: "connection lost" } });
    const r = await deleteAccount(f.deps, ACTOR, input);
    expect(r.outcome).toBe("unrecorded");
    expect(r.message).toMatch(/could not be recorded/);
  });
});

describe("deactivated-session guard", () => {
  it("blocks a deactivated caller and lets an active one through", () => {
    expect(decideAccess({ data: true, error: null })).toBe("deactivated");
    expect(decideAccess({ data: false, error: null })).toBe("allow");
  });
  it("leaves sign-in problems to the function's own check and fails closed on anything else", () => {
    expect(
      decideAccess({
        data: null,
        error: { message: "JWT expired", code: "PGRST303" },
        status: 401,
      }),
    ).toBe("allow");
    expect(
      decideAccess({ data: null, error: { message: "connection refused" }, status: 503 }),
    ).toBe("unavailable");
    expect(decideAccess({ data: null, error: null })).toBe("unavailable");
  });
});

describe("access boundaries in the source", () => {
  const fns = readFileSync("src/lib/admin/admin.functions.ts", "utf8");
  const migration = readFileSync(
    `drizzle/migrations/${readdirSync("drizzle/migrations").find((f) => f.includes("admin_console_user_management"))!}`,
    "utf8",
  );
  it("every administrator server function checks sign-in and the administrator role first", () => {
    const handlers = fns.split("createServerFn(").slice(1);
    expect(handlers.length).toBe(5);
    for (const h of handlers) {
      expect(h).toContain(".middleware([requireSupabaseAuth])");
      expect(h.indexOf("await gate(context)")).toBeGreaterThan(-1);
      expect(h.indexOf("await gate(context)")).toBeLessThan(
        h.search(/accounts\.server|refuseSecrets\(/),
      );
    }
    expect(fns).toMatch(/requireAdmin\(context\.supabase as never, context\.userId\)/);
    expect(fns).not.toMatch(/actorId|_actor|data\.actor/);
  });
  it("browser code never imports server-only modules", () => {
    for (const f of [
      "src/routes/admin.tsx",
      "src/routes/admin.index.tsx",
      "src/routes/admin.users.tsx",
      "src/components/admin/AccountDetailView.tsx",
      "src/lib/admin/types.ts",
      "src/lib/admin/account-guard.ts",
    ]) {
      expect(readFileSync(f, "utf8")).not.toMatch(
        /from ["'][^"']*\.server["']|supabaseAdmin|auth\.admin/,
      );
    }
  });
  it("no signed-in session can write the account tables or run the account routines", () => {
    expect(migration).not.toMatch(
      /GRANT[^;]*(INSERT|UPDATE|DELETE|ALL)[^;]*admin_(account_status|cohort_memberships|account_events)[^;]*authenticated/i,
    );
    expect(migration).not.toMatch(
      /FOR (INSERT|UPDATE|DELETE|ALL)[^;]*admin_(account_status|cohort_memberships|account_events)/i,
    );
    const granted = /GRANT EXECUTE ON FUNCTION ([^;]+) TO ([^;]+);/g;
    for (const m of migration.matchAll(granted)) {
      if (m[1]!.includes("account_access_blocked")) continue;
      expect(m[2]!.trim()).toBe("service_role");
    }
    for (const fn of [
      "admin_begin_account_deletion",
      "admin_finish_account_deletion",
      "admin_set_account_status",
      "admin_set_cohort_membership",
      "admin_log_event",
      "admin_directory",
      "admin_account_detail",
      "admin_account_counts",
    ]) {
      expect(migration).toMatch(new RegExp(`REVOKE ALL ON FUNCTION[^;]*public\\.${fn}\\(`));
    }
  });
  it("the deactivated-account rule covers every learner record table", () => {
    for (const t of [
      "w11_attempts",
      "w11_actions",
      "w11_evidence",
      "w11_reviews",
      "w11_reset_log",
      "w12_attempts",
      "w12_reviews",
      "assignments",
      "projects",
      "project_revisions",
      "evidence_items",
      "submissions",
      "checkpoints",
      "defense_records",
      "stage_feedback",
      "hidden_events",
    ]) {
      expect(migration).toContain(
        `"deactivated accounts are blocked" ON public.${t} AS RESTRICTIVE FOR ALL TO authenticated`,
      );
    }
  });
  it("the deactivated-session guard runs before every server function", () => {
    expect(readFileSync("src/start.ts", "utf8")).toMatch(
      /functionMiddleware: \[attachSupabaseAuth, blockDeactivatedAccounts\]/,
    );
  });
  it("the archive page keeps its address inside the console", () => {
    const archive = readFileSync("src/routes/admin.evidence-archive.tsx", "utf8");
    expect(archive).toContain('createFileRoute("/admin/evidence-archive")');
    expect(archive).not.toContain("DemoLabShell");
  });
});
