import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  attestationSchema,
  type AccountDetail,
  type DeleteResult,
  type Directory,
  type StatusResult,
} from "./types";

/**
 * Administration Console — administrator-only server operations.
 * Every handler re-checks the administrator role first, through the caller's own client. Account data is then read
 * and changed only through server-only database routines that re-check the role and take the verified session's
 * user ID as the actor. No handler accepts an actor, a role or an outcome from the browser.
 */

const userId = z.string().uuid();
const cohortCode = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/);

async function gate(context: { supabase: unknown; userId: string }) {
  const { requireAdmin } = await import("@/lib/archive/load.server");
  await requireAdmin(context.supabase as never, context.userId);
  const { adminDeps } = await import("./accounts.server");
  return adminDeps();
}
async function refuseSecrets(text: string) {
  const { scanSensitive } = await import("@/lib/archive/bundle.server");
  if (scanSensitive(text).length)
    throw new Error(
      "That text looks like it contains a credential. Remove it and try again. Nothing was saved.",
    );
}

export const listAccounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<Directory> => {
    const deps = await gate(context);
    const { loadDirectory } = await import("./accounts.server");
    return loadDirectory(deps, context.userId);
  });

export const getAccount = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ userId }).parse(d))
  .handler(async ({ data, context }): Promise<AccountDetail> => {
    const deps = await gate(context);
    const { loadDetail } = await import("./accounts.server");
    return loadDetail(deps, context.userId, data.userId);
  });

/** Records an administrator-verified cohort membership for one explicitly selected account. Nothing is inferred. */
export const setCohortMembership = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId,
        cohortCode,
        status: z.enum(["active", "completed", "transferred", "withdrawn", "recorded_in_error"]),
        note: z.string().trim().min(5).max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const deps = await gate(context);
    await refuseSecrets(data.note);
    const { setMembership } = await import("./accounts.server");
    await setMembership(deps, context.userId, data);
    return { ok: true };
  });

/** Deactivates or reactivates one account. Nothing is deleted and no learner record is changed. */
export const setAccountStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId,
        status: z.enum(["active", "deactivated"]),
        reason: z.string().trim().min(5).max(1000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<StatusResult> => {
    const deps = await gate(context);
    await refuseSecrets(data.reason);
    const { setStatus } = await import("./accounts.server");
    return setStatus(deps, context.userId, data);
  });

/** Permanently deletes one explicitly selected account, after the database confirms every condition. One account per call. */
export const deleteAccount = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        userId,
        fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
        typed: z.string().max(400),
        attestation: attestationSchema,
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<DeleteResult> => {
    const deps = await gate(context);
    await refuseSecrets(`${data.attestation.note}\n${data.attestation.manualRef}`);
    const { deleteAccount: run } = await import("./accounts.server");
    return run(deps, context.userId, data);
  });
