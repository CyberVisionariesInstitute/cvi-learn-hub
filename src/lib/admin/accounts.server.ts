/**
 * SERVER-ONLY: Administration Console account operations.
 *
 * Callers must have verified the administrator role through the caller's own session first (requireAdmin) and pass
 * that verified session's user ID as the actor — never a value sent by the browser. Every database routine used here
 * re-checks the administrator role, and no signed-in browser session can execute them or write the tables behind them.
 * The sign-in block and the account removal use the authentication service's supported administrator API.
 */
import {
  BLOCKER_LABEL,
  historyNote,
  type AccountDetail,
  type AccountStatus,
  type Attestation,
  type BlockerCode,
  type DeleteResult,
  type Directory,
  type MembershipStatus,
  type StatusResult,
} from "./types";

type RpcResult = { data: unknown; error: { message?: string } | null };
export interface AdminDeps {
  rpc(name: string, args: Record<string, unknown>): Promise<RpcResult>;
  /** Blocks or unblocks sign-in at the authentication service. Returns a short error description, or null on success. */
  setSigninBlocked(userId: string, blocked: boolean): Promise<string | null>;
  /** Removes the account through the authentication service. Returns a short error description, or null on success. */
  deleteUser(userId: string): Promise<string | null>;
}

const MESSAGES: Record<string, string> = {
  ADMIN_FORBIDDEN: "Forbidden",
  ADMIN_ACCOUNT_NOT_FOUND: "That account no longer exists.",
  ADMIN_SELF: "You cannot deactivate or delete your own account.",
  ADMIN_PROTECTED_ROLE:
    "Administrator and instructor accounts are protected and cannot be deactivated or deleted here.",
  ADMIN_REASON_REQUIRED: "A reason of at least five characters is required. Nothing was changed.",
  ADMIN_NOTE_REQUIRED: "A review note of at least five characters is required. Nothing was saved.",
  ADMIN_COHORT_NOT_FOUND: "That cohort does not exist. Create it in the Evidence Archive first.",
  ADMIN_BAD_STATUS: "That status is not recognised. Nothing was changed.",
  ADMIN_PREVIEW_STALE:
    "This account's records, status or cohort membership changed after the preview was shown. Nothing was deleted. Review the new preview and confirm again.",
  ADMIN_CONFIRM_MISMATCH:
    "The typed confirmation does not match this account exactly. Nothing was deleted.",
  ADMIN_ATTESTATION_INCOMPLETE: "Every confirmation must be ticked. Nothing was deleted.",
  "ADMIN_ATTESTATION_INVALID:date":
    "The verification date must be a real date that is not in the future. Nothing was deleted.",
  "ADMIN_ATTESTATION_INVALID:note":
    "The evidence note needs at least ten characters. Nothing was deleted.",
  ADMIN_ARCHIVE_REF_INVALID:
    "The archive reference was not accepted. An export reference needs an export ID and SHA-256 checksum that match one entry in the export log; a manual reference needs at least five characters. Nothing was deleted.",
  ADMIN_EVENT_NOT_FOUND: "The deletion record could not be found.",
};

export function adminError(error: { message?: string } | null, fallback: string): Error {
  const text = String(error?.message ?? "");
  const blocked = /ADMIN_DELETE_BLOCKED:([A-Z_,]+)/.exec(text);
  if (blocked) {
    const reasons = (blocked[1] ?? "").split(",").map((c) => BLOCKER_LABEL[c as BlockerCode] ?? c);
    return new Error(`Deletion refused. ${reasons.join(" ")} Nothing was deleted.`);
  }
  const code = Object.keys(MESSAGES)
    .sort((a, b) => b.length - a.length)
    .find((k) => text.includes(k));
  return new Error(code ? MESSAGES[code]! : fallback);
}

export async function loadDirectory(deps: AdminDeps, actorId: string): Promise<Directory> {
  const { data, error } = await deps.rpc("admin_directory", { _actor: actorId });
  if (error || !data) throw adminError(error, "The account directory could not be read.");
  return data as Directory;
}

export async function loadDetail(
  deps: AdminDeps,
  actorId: string,
  userId: string,
): Promise<AccountDetail> {
  const { data, error } = await deps.rpc("admin_account_detail", {
    _actor: actorId,
    _user: userId,
  });
  if (error || !data) throw adminError(error, "The account could not be read.");
  const raw = data as Omit<AccountDetail, "history"> & {
    history: {
      at: string;
      action: string;
      outcome: string;
      actor: string | null;
      details: unknown;
    }[];
  };
  return {
    ...raw,
    history: raw.history.map((h) => ({
      at: h.at,
      action: h.action,
      outcome: h.outcome,
      actor: h.actor,
      note: historyNote(h.details),
    })),
  };
}

export async function setMembership(
  deps: AdminDeps,
  actorId: string,
  i: { userId: string; cohortCode: string; status: MembershipStatus; note: string },
): Promise<void> {
  const { error } = await deps.rpc("admin_set_cohort_membership", {
    _actor: actorId,
    _user: i.userId,
    _cohort: i.cohortCode,
    _status: i.status,
    _note: i.note,
  });
  if (error) throw adminError(error, "Cohort membership not saved.");
}

/**
 * Deactivate: the database restriction is recorded first (it takes effect at once), then sign-in is blocked.
 * Reactivate: the sign-in block is lifted first; the database restriction is lifted only when that worked.
 * The result says plainly when only part of the change happened.
 */
export async function setStatus(
  deps: AdminDeps,
  actorId: string,
  i: { userId: string; status: AccountStatus; reason: string },
): Promise<StatusResult> {
  if (i.status === "deactivated") {
    const { data, error } = await deps.rpc("admin_set_account_status", {
      _actor: actorId,
      _user: i.userId,
      _status: "deactivated",
      _reason: i.reason,
    });
    if (error) throw adminError(error, "The account was not deactivated.");
    const failure = await safely(() => deps.setSigninBlocked(i.userId, true));
    await deps
      .rpc("admin_record_signin_step", {
        _actor: actorId,
        _user: i.userId,
        _blocked: true,
        _ok: failure === null,
        _ref: data as string,
        _error: failure ?? "",
      })
      .then(
        () => undefined,
        () => undefined,
      );
    return failure === null
      ? {
          status: "deactivated",
          signinBlocked: true,
          complete: true,
          message:
            "Account deactivated. It can no longer sign in or reach any learner record. Nothing was deleted.",
        }
      : {
          status: "deactivated",
          signinBlocked: false,
          complete: false,
          message:
            "Partly done: the account can no longer read or change any learner record, but the sign-in block could not be applied. Deactivate it again to retry the sign-in block.",
        };
  }
  const { error: guard } = await deps.rpc("admin_account_preview", {
    _actor: actorId,
    _user: i.userId,
  });
  if (guard) throw adminError(guard, "The account was not reactivated.");
  if (i.reason.trim().length < 5) throw adminError({ message: "ADMIN_REASON_REQUIRED" }, "");
  const failure = await safely(() => deps.setSigninBlocked(i.userId, false));
  if (failure !== null) {
    await deps
      .rpc("admin_record_signin_step", {
        _actor: actorId,
        _user: i.userId,
        _blocked: false,
        _ok: false,
        _ref: null,
        _error: failure,
      })
      .then(
        () => undefined,
        () => undefined,
      );
    return {
      status: "deactivated",
      signinBlocked: true,
      complete: false,
      message:
        "Not reactivated: the sign-in block could not be lifted, so the account stays deactivated. Try again.",
    };
  }
  const { data, error } = await deps.rpc("admin_set_account_status", {
    _actor: actorId,
    _user: i.userId,
    _status: "active",
    _reason: i.reason,
  });
  if (error) {
    return {
      status: "deactivated",
      signinBlocked: false,
      complete: false,
      message:
        "Partly done: sign-in is allowed again, but the account still cannot reach its records. Reactivate it again to finish.",
    };
  }
  await deps
    .rpc("admin_record_signin_step", {
      _actor: actorId,
      _user: i.userId,
      _blocked: false,
      _ok: true,
      _ref: data as string,
      _error: "",
    })
    .then(
      () => undefined,
      () => undefined,
    );
  return {
    status: "active",
    signinBlocked: false,
    complete: true,
    message: "Account reactivated. It can sign in and use its records again.",
  };
}

/**
 * Deletes one account. The database decides whether deletion is allowed (identity, protected roles, self, cohort
 * membership, deactivation, attestation, unchanged preview) and records the attempt before anything is removed.
 * The outcome reported is what the database finds afterwards, not what the removal call claimed.
 */
export async function deleteAccount(
  deps: AdminDeps,
  actorId: string,
  i: { userId: string; fingerprint: string; typed: string; attestation: Attestation },
): Promise<DeleteResult> {
  if (i.userId === actorId) throw adminError({ message: "ADMIN_SELF" }, "");
  const begin = await deps.rpc("admin_begin_account_deletion", {
    _actor: actorId,
    _user: i.userId,
    _fingerprint: i.fingerprint,
    _typed: i.typed,
    _att: i.attestation,
  });
  if (begin.error || typeof begin.data !== "string")
    throw adminError(begin.error, "The deletion was refused. Nothing was deleted.");
  const failure = await safely(() => deps.deleteUser(i.userId));
  let fin: RpcResult;
  try {
    fin = await deps.rpc("admin_finish_account_deletion", {
      _actor: actorId,
      _event: begin.data,
      _error: failure ?? "",
    });
  } catch {
    fin = { data: null, error: { message: "unreachable" } };
  }
  const out = fin.data as { outcome?: string; remaining?: number } | null;
  if (fin.error || !out?.outcome) {
    return {
      outcome: "unrecorded",
      remaining: 0,
      message:
        "The removal was attempted but its outcome could not be recorded. The attempt itself is in the account history. Reload the directory to see whether the account still exists before doing anything else.",
    };
  }
  const remaining = Number(out.remaining ?? 0);
  if (out.outcome === "deleted")
    return {
      outcome: "deleted",
      remaining: 0,
      message:
        "The account and its Week 11, Week 12 and PKI records were deleted. The account history and Evidence Archive records were kept.",
    };
  if (out.outcome === "partial")
    return {
      outcome: "partial",
      remaining,
      message: `The sign-in account was deleted, but ${remaining} related record(s) are still stored. This has been recorded in the account history; nothing else was changed.`,
    };
  return {
    outcome: "failed",
    remaining,
    message:
      "The account was not deleted: the removal failed and the account and all of its records are still in place. The failed attempt is recorded in the account history.",
  };
}

async function safely(run: () => Promise<string | null>): Promise<string | null> {
  try {
    return await run();
  } catch {
    return "The authentication service could not be reached.";
  }
}

/** Real dependencies: the server's privileged client, used only after the caller's administrator role was verified. */
export async function adminDeps(): Promise<AdminDeps> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const describe = (e: { message?: string | undefined; status?: number | undefined } | null) =>
    e ? `${e.status ?? ""} ${String(e.message ?? "request failed")}`.trim().slice(0, 200) : null;
  return {
    rpc: async (name, args) => {
      const { data, error } = await supabaseAdmin.rpc(name as never, args as never);
      return { data, error };
    },
    setSigninBlocked: async (userId, blocked) =>
      describe(
        (
          await supabaseAdmin.auth.admin.updateUserById(userId, {
            ban_duration: blocked ? "876000h" : "none",
          })
        ).error,
      ),
    deleteUser: async (userId) =>
      describe((await supabaseAdmin.auth.admin.deleteUser(userId, false)).error),
  };
}
