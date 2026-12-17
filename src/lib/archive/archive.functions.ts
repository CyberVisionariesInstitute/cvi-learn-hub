import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { COHORT_CODE_RE, INDIVIDUAL_CONFIRM, REMOVE_CONFIRM, VERIFY_CONFIRM, type ArchiveCohort, type ArchiveExportLogRow, type ArchiveExportResult, type ArchiveListRow } from "./types";

/**
 * Capstone Evidence Archive — administrator-only server operations.
 * Every handler re-checks the administrator role first, through the caller's own client. All reads and the
 * archive's own writes (cohorts, verified links, export log) run as the signed-in administrator under the
 * database access rules. No handler uses the service-role client, acts as a student, or writes learner records.
 */

const recordRef = z.object({ workflow: z.enum(["w12", "pki"]), recordId: z.string().uuid() });
const cohortCode = z.string().regex(COHORT_CODE_RE);

export const listArchive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ rows: ArchiveListRow[]; cohorts: ArchiveCohort[]; exportLog: ArchiveExportLogRow[] }> => {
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
    const { error } = await (context.supabase as never as { from: (t: string) => any }).from("archive_cohorts").insert({ code: data.code, title: data.title, notes: data.notes, created_by: context.userId });
    if (error) throw new Error(String(error.message).includes("duplicate") ? "A cohort with that code already exists." : "Cohort not saved.");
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
    const rows = await planLinks(db, data.records, data.basis, data.cohortCode);
    const { error } = await db.from("archive_cohort_links").insert(rows.map((r) => ({ ...r, cohort_code: data.cohortCode, basis: data.basis, note: data.note, verified_by: context.userId })));
    if (error) throw new Error(String(error.message).includes("duplicate") ? "One or more records are already linked to a cohort. A record can belong to only one cohort; remove the existing link first. No links were saved." : "Links not saved.");
    return { linked: rows.length };
  });

export const removeArchiveLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => recordRef.extend({ confirm: z.literal(REMOVE_CONFIRM) }).parse(d))
  .handler(async ({ data, context }) => {
    const { requireAdmin } = await import("./load.server");
    const db = context.supabase as never as { from: (t: string) => any };
    await requireAdmin(db, context.userId);
    const { error } = await db.from("archive_cohort_links").delete().eq("workflow", data.workflow).eq("record_id", data.recordId);
    if (error) throw new Error("Link not removed.");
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
    return runExport(db, { userId: context.userId, email: typeof context.claims["email"] === "string" ? context.claims["email"] : null }, { type: "individual", record: { workflow: data.workflow, recordId: data.recordId } });
  });

/** Cohort export: only records with a verified link to this exact cohort; the typed phrase must name the cohort. */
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
    return runExport(db, { userId: context.userId, email: typeof context.claims["email"] === "string" ? context.claims["email"] : null }, { type: "cohort", cohortCode: data.cohortCode, workflow: data.workflow });
  });
