import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { COHORT_CODE_RE, INDIVIDUAL_CONFIRM, WITHDRAW_CONFIRM, VERIFY_CONFIRM, type ArchiveCohort, type ArchiveExportLogRow, type ArchiveExportResult, type ArchiveListRow, type DanglingLink, type LinkEventRow } from "./types";

/**
 * Capstone Evidence Archive — administrator-only server operations.
 * Every handler re-checks the administrator role first, through the caller's own client, and every read runs as
 * the signed-in administrator under the database access rules. The archive's own writes (cohorts, cohort links,
 * export log) are not possible from any browser session: after the role check they go through trusted.server.ts,
 * whose database routines re-check the role, set actor and time themselves and keep history append-only.
 * The actor is always the verified session's user ID. No handler acts as a student or writes learner records.
 */

const recordRef = z.object({ workflow: z.enum(["w12", "pki"]), recordId: z.string().uuid() });
const cohortCode = z.string().regex(COHORT_CODE_RE);

export const listArchive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: ArchiveListRow[]; cohorts: ArchiveCohort[]; exportLog: ArchiveExportLogRow[]; linkEvents: LinkEventRow[]; danglingLinks: DanglingLink[] }> => {
    const { requireAdmin, loadListing } = await import("./load.server");
    await requireAdmin(context.supabase as never, context.userId);
    const { buildListing } = await import("./listing.server");
    return buildListing(await loadListing(context.supabase as never));
  });

export const createArchiveCohort = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ code: cohortCode, title: z.string().trim().min(1).max(200), notes: z.string().max(2000).default("") }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdmin } = await import("./load.server");
    await requireAdmin(context.supabase as never, context.userId);
    const { scanSensitive } = await import("./bundle.server");
    // The code and title appear in archive file names and manifests, so they must not carry anything secret-like.
    if (scanSensitive(`${data.code}\n${data.title}\n${data.notes}`).length) throw new Error("The cohort code, title or notes look like they contain a credential. Cohort not saved.");
    const { trustedWrites } = await import("./trusted.server");
    await (await trustedWrites()).createCohort(context.userId, data);
    return { ok: true };
  });

/** Records an administrator-reviewed cohort link for explicitly selected records. Nothing is ever linked automatically. */
export const verifyArchiveLinks = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    cohortCode, basis: z.enum(["source_cohort_label", "admin_reviewed", "roster_review"]), note: z.string().trim().min(5).max(1000),
    records: z.array(recordRef).min(1).max(200), confirm: z.literal(VERIFY_CONFIRM),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdmin } = await import("./load.server");
    const db = context.supabase as never as { from: (t: string) => any };
    await requireAdmin(db, context.userId);
    const { planLinks } = await import("./listing.server");
    const { data: cohort, error: cErr } = await db.from("archive_cohorts").select("code").eq("code", data.cohortCode).maybeSingle();
    if (cErr || !cohort) throw new Error("That cohort does not exist. Create it first.");
    // Only record references are passed on. Owners are read from the stored records, here and again in the database.
    const rows = await planLinks(db, data.records, data.basis, data.cohortCode);
    const { trustedWrites } = await import("./trusted.server");
    const linked = await (await trustedWrites()).verifyLinks(context.userId, { cohortCode: data.cohortCode, basis: data.basis, note: data.note, records: rows.map((r) => ({ workflow: r.workflow, recordId: r.record_id })) });
    return { linked };
  });

/** Withdraws a cohort link with a reason. The link and its history are kept; nothing is deleted. */
export const withdrawArchiveLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => recordRef.extend({ reason: z.string().trim().min(5).max(1000), confirm: z.literal(WITHDRAW_CONFIRM) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdmin } = await import("./load.server");
    await requireAdmin(context.supabase as never, context.userId);
    const { trustedWrites } = await import("./trusted.server");
    await (await trustedWrites()).withdrawLink(context.userId, { workflow: data.workflow, recordId: data.recordId, reason: data.reason });
    return { ok: true };
  });

export const exportArchiveRecord = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => recordRef.extend({ confirm: z.literal(INDIVIDUAL_CONFIRM) }).parse(d))
  .handler(async ({ data, context }): Promise<ArchiveExportResult> => {
    const { requireAdmin } = await import("./load.server");
    const db = context.supabase as never as { from: (t: string) => any };
    await requireAdmin(db, context.userId);
    const { runExport } = await import("./export.server");
    const { trustedWrites } = await import("./trusted.server");
    return runExport(db, await trustedWrites(), { userId: context.userId, email: typeof context.claims["email"] === "string" ? context.claims["email"] : null }, { type: "individual", record: { workflow: data.workflow, recordId: data.recordId } });
  });

/** Cohort export: only records with an active, consistent link to this exact cohort; the typed phrase must name the cohort. */
export const exportArchiveCohort = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ cohortCode, workflow: z.enum(["all", "w12", "pki"]).default("all"), confirm: z.string().max(80) }).parse(d))
  .handler(async ({ data, context }): Promise<ArchiveExportResult> => {
    const { requireAdmin } = await import("./load.server");
    const db = context.supabase as never as { from: (t: string) => any };
    await requireAdmin(db, context.userId);
    const { cohortConfirmPhrase } = await import("./types");
    if (data.confirm !== cohortConfirmPhrase(data.cohortCode)) throw new Error("Confirmation phrase does not match this cohort. Nothing was exported.");
    const { runExport } = await import("./export.server");
    const { trustedWrites } = await import("./trusted.server");
    return runExport(db, await trustedWrites(), { userId: context.userId, email: typeof context.claims["email"] === "string" ? context.claims["email"] : null }, { type: "cohort", cohortCode: data.cohortCode, workflow: data.workflow });
  });
