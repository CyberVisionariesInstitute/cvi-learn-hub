/** Administration Console — client-safe types, labels and pure helpers. No learner content, keys or server modules live here. */
import { z } from "zod";

export type AccountStatus = "active" | "deactivated";
export type MembershipStatus =
  "active" | "completed" | "transferred" | "withdrawn" | "recorded_in_error";
export const MEMBERSHIP_STATUSES: MembershipStatus[] = [
  "active",
  "completed",
  "transferred",
  "withdrawn",
  "recorded_in_error",
];
export const MEMBERSHIP_LABEL: Record<MembershipStatus, string> = {
  active: "Active in this cohort",
  completed: "Completed",
  transferred: "Transferred out",
  withdrawn: "Withdrawn",
  recorded_in_error: "Recorded in error (ignored)",
};

export interface MembershipRef {
  cohort: string;
  status: MembershipStatus;
}
export interface DirectoryAccount {
  id: string;
  email: string | null;
  name: string;
  createdAt: string;
  lastSignInAt: string | null;
  signinBlocked: boolean;
  roles: string[];
  status: AccountStatus;
  memberships: MembershipRef[];
  w11Attempts: number;
  w11Evidence: number;
  w12Attempts: number;
  pkiAssignments: number;
  pkiActive: number;
  pkiEvidence: number;
  pkiSubmissions: number;
  archiveLinks: number;
}
export interface Directory {
  total: number;
  cohorts: { code: string; title: string }[];
  accounts: DirectoryAccount[];
  recentDeletions: {
    at: string;
    accountId: string;
    email: string | null;
    name: string | null;
    outcome: string;
  }[];
}

export type BlockerCode =
  | "SELF"
  | "PROTECTED_ROLE"
  | "NOT_DEACTIVATED"
  | "SIGNIN_NOT_BLOCKED"
  | "COHORT_UNKNOWN"
  | "COHORT_ACTIVE"
  | "REFERENCED_BY_OTHER_RECORDS"
  | "NO_EMAIL_IDENTITY";
export const BLOCKER_LABEL: Record<BlockerCode, string> = {
  SELF: "This is your own account.",
  PROTECTED_ROLE: "Administrator and instructor accounts are protected.",
  NOT_DEACTIVATED: "The account must be deactivated first.",
  SIGNIN_NOT_BLOCKED:
    "Sign-in is not blocked for this account yet. Deactivate it again to finish the block.",
  COHORT_UNKNOWN: "Cohort is unknown: no verified cohort membership is recorded for this account.",
  COHORT_ACTIVE: "The account is recorded as active in a cohort.",
  REFERENCED_BY_OTHER_RECORDS:
    "Another person's records refer to this account's records, so it cannot be removed safely.",
  NO_EMAIL_IDENTITY: "The account has no email address to confirm against.",
};

export interface AccountCounts {
  deleted: Record<string, number>;
  kept: Record<string, number>;
  blocking: Record<string, number>;
  pki_active_assignments: number;
}
export interface AccountDetail {
  account: {
    id: string;
    email: string | null;
    name: string;
    createdAt: string;
    lastSignInAt: string | null;
    signinBlocked: boolean;
    roles: string[];
    status: AccountStatus;
    statusReason: string;
    statusChangedAt: string | null;
  };
  memberships: {
    cohort: string;
    title: string;
    status: MembershipStatus;
    note: string;
    verifiedAt: string;
    updatedAt: string;
  }[];
  counts: AccountCounts;
  blockers: BlockerCode[];
  fingerprint: string;
  pki: { scenario: string; state: string; isTest: boolean; createdAt: string }[];
  exports: {
    id: string;
    at: string;
    scope: string;
    cohort: string | null;
    sha256: string;
    files: number;
  }[];
  history: { at: string; action: string; outcome: string; actor: string | null; note: string }[];
}

/** What is removed with the account, in the order shown to the administrator. */
export const DELETED_LABEL: Record<string, string> = {
  profile: "Sign-in account and profile",
  roles: "Role entries",
  w11_attempts: "Week 11 attempts (case file writing and simulator state)",
  w11_evidence: "Week 11 captured evidence",
  w11_actions: "Week 11 action history",
  w11_reviews: "Week 11 instructor reviews",
  w11_reset_log: "Week 11 reset history",
  w12_attempts: "Week 12 attempts (report, summary or video link)",
  w12_reviews: "Week 12 instructor reviews",
  pki_assignments: "PKI scenario assignments",
  pki_projects: "PKI capstone projects",
  pki_project_revisions: "PKI project revisions",
  pki_evidence_items: "PKI evidence items",
  pki_submissions: "PKI submissions",
  pki_checkpoints: "PKI checkpoints",
  pki_defense_records: "PKI defense records",
  pki_stage_feedback: "PKI stage feedback",
  pki_hidden_events: "PKI scenario events for this assignment",
};
export const KEPT_LABEL: Record<string, string> = {
  archive_cohort_links:
    "Evidence Archive cohort links (kept; they will point at a record that no longer exists)",
  archive_link_history: "Evidence Archive link history entries",
  archive_exports: "Evidence Archive export log entries naming this account's records",
  pki_audit_log:
    "PKI audit log entries (kept; their link to the removed account or project is cleared)",
  cohort_memberships: "Verified cohort membership entries",
  account_history: "Account history entries",
};
export const HISTORY_LABEL: Record<string, string> = {
  deactivate: "Deactivated",
  reactivate: "Reactivated",
  signin_block: "Sign-in block",
  signin_unblock: "Sign-in block removed",
  cohort_membership: "Cohort membership recorded",
  delete_account: "Account deletion",
};

export const isProtected = (a: { roles: string[] }) =>
  a.roles.includes("admin") || a.roles.includes("instructor");
export function roleSummary(roles: string[]): string {
  const out = [
    roles.includes("admin") ? "Administrator" : "",
    roles.includes("instructor") ? "Instructor" : "",
  ].filter(Boolean);
  return out.length ? out.join(" + ") : "Student";
}
/** Cohort is stated only from verified membership entries — never from a name, an email or an archive link. */
export function cohortSummary(
  memberships: MembershipRef[],
  cohorts: { code: string; title: string }[] = [],
): string {
  const real = memberships.filter((m) => m.status !== "recorded_in_error");
  if (real.length === 0) return "Unknown";
  return real.map((m) => {
    const title = cohorts.find((c) => c.code === m.cohort)?.title.trim() || "Cohort name unavailable";
    return `${title} (${MEMBERSHIP_LABEL[m.status].toLowerCase()})`;
  }).join(", ");
}

export const UNKNOWN_COHORT = "__unknown__";
export interface DirectoryFilter {
  q?: string;
  role?: "" | "student" | "staff";
  status?: "" | AccountStatus;
  cohort?: string;
}
export function filterDirectory(
  accounts: DirectoryAccount[],
  f: DirectoryFilter,
): DirectoryAccount[] {
  const q = (f.q ?? "").trim().toLowerCase();
  return accounts.filter((a) => {
    if (q && !`${a.name} ${a.email ?? ""} ${a.id}`.toLowerCase().includes(q)) return false;
    if (f.role === "staff" && !isProtected(a)) return false;
    if (f.role === "student" && isProtected(a)) return false;
    if (f.status && a.status !== f.status) return false;
    const real = a.memberships.filter((m) => m.status !== "recorded_in_error");
    if (f.cohort === UNKNOWN_COHORT && real.length > 0) return false;
    if (f.cohort && f.cohort !== UNKNOWN_COHORT && !real.some((m) => m.cohort === f.cohort))
      return false;
    return true;
  });
}

/** The exact text an administrator must type before an account is deleted. */
export const deleteConfirmPhrase = (email: string) => `DELETE ${email}`;

const sha256 = /^[0-9a-fA-F]{64}$/;
export const attestationSchema = z
  .object({
    refType: z.enum(["export", "manual"]),
    exportId: z.string().trim().max(64).default(""),
    checksum: z.string().trim().max(64).default(""),
    manualRef: z.string().trim().max(500).default(""),
    verifiedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    note: z.string().trim().min(10).max(1000),
    allArchived: z.literal(true),
    noOtherAssignment: z.literal(true),
    irreversible: z.literal(true),
    activePkiFinished: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (
      v.refType === "export" &&
      (!z.string().uuid().safeParse(v.exportId).success || !sha256.test(v.checksum))
    )
      ctx.addIssue({
        code: "custom",
        message: "An export reference needs the export ID and its SHA-256 checksum.",
      });
    if (v.refType === "manual" && v.manualRef.length < 5)
      ctx.addIssue({
        code: "custom",
        message: "A manual archive reference needs at least five characters.",
      });
  });
export type Attestation = z.infer<typeof attestationSchema>;

export interface StatusResult {
  status: AccountStatus;
  signinBlocked: boolean;
  complete: boolean;
  message: string;
}
export interface DeleteResult {
  outcome: "deleted" | "failed" | "partial" | "unrecorded";
  remaining: number;
  message: string;
}

export const SESSION_LIMIT_NOTE =
  "Deactivating blocks new sign-ins and stops the account's open session from being renewed, and the account loses access to every Week 11, Week 12 and PKI record straight away. A session that is already open is not ended on the spot: it stays signed in on screen until it next renews (within about an hour) but can no longer read or save any record.";

/** One readable line from a history entry's stored details. Only known, non-secret fields are shown. */
export function historyNote(input: unknown): string {
  const details = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const parts: string[] = [];
  const s = (v: unknown) => (typeof v === "string" && v ? v : "");
  if (s(details["reason"])) parts.push(`reason: ${s(details["reason"])}`);
  if (s(details["cohort"])) parts.push(`${s(details["cohort"])} → ${s(details["status"])}`);
  const ref = details["archiveReference"];
  if (ref && typeof ref === "object") {
    const r = ref as Record<string, unknown>;
    parts.push(
      r["refType"] === "export"
        ? `archive export ${s(r["exportId"])}, SHA-256 ${s(r["checksum"])}`
        : `archive reference: ${s(r["manualRef"])}`,
    );
  }
  if (s(details["verifiedOn"])) parts.push(`verified on ${s(details["verifiedOn"])}`);
  if (s(details["note"])) parts.push(`note: ${s(details["note"])}`);
  if (typeof details["remainingRecords"] === "number")
    parts.push(`${details["remainingRecords"]} record(s) remaining`);
  if (s(details["error"])) parts.push(`error: ${s(details["error"])}`);
  return parts.length ? ` · ${parts.join(" · ")}` : "";
}
