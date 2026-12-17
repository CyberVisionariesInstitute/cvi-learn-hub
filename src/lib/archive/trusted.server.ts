/**
 * SERVER-ONLY: the Evidence Archive's only write path.
 *
 * Browsers — including a signed-in administrator's — have no write access to any archive table. Every write goes
 * through one of four database routines that only the server's privileged client may execute. Each routine
 * re-checks that the actor holds the administrator role, sets the time itself, reads record owners from the stored
 * records and keeps history append-only. Callers must have verified the administrator role through the caller's
 * own session first (requireAdmin) and pass that verified session's user ID as the actor — never a value sent by
 * the browser.
 *
 * This module only calls those routines. It never reads or writes a table directly.
 */
import type { LinkBasis, Workflow } from "./types";

export interface ExportLogEntry {
  exportId: string; scope: "individual" | "cohort"; cohortCode: string | null; recordRefs: string[];
  fileCount: number; manifestSha256: string; archiveSha256: string; archiveBytes: number; withheldCount: number; excludedCount: number;
}

export interface TrustedWrites {
  createCohort(actorId: string, cohort: { code: string; title: string; notes: string }): Promise<void>;
  verifyLinks(actorId: string, input: { cohortCode: string; basis: LinkBasis; note: string; records: { workflow: Workflow; recordId: string }[] }): Promise<number>;
  withdrawLink(actorId: string, input: { workflow: Workflow; recordId: string; reason: string }): Promise<void>;
  /** Called by the export itself with digests it computed from the bytes it is about to return. */
  logExport(actorId: string, entry: ExportLogEntry): Promise<void>;
}

const MESSAGES: Record<string, string> = {
  ARCHIVE_FORBIDDEN: "Forbidden",
  ARCHIVE_COHORT_EXISTS: "A cohort with that code already exists.",
  ARCHIVE_COHORT_NOT_FOUND: "That cohort does not exist. Create it first.",
  ARCHIVE_RECORD_NOT_FOUND: "A selected record was not found. No links were saved.",
  ARCHIVE_OWNER_MISMATCH: "A selected record cannot be attributed to a student: its PKI assignment is missing or belongs to a different account. No links were saved.",
  ARCHIVE_LABEL_MISMATCH: "\"Existing cohort label\" can be used only when the Week 11 record already carries exactly this cohort code. No links were saved.",
  ARCHIVE_ALREADY_LINKED: "One or more records already hold an active cohort link. Withdraw the existing link (with a reason) first. No links were saved.",
  ARCHIVE_LINK_NOT_ACTIVE: "That record has no active cohort link to withdraw.",
  ARCHIVE_REASON_REQUIRED: "A reason of at least five characters is required.",
  ARCHIVE_NOTE_REQUIRED: "A review note of at least five characters is required. No links were saved.",
};
function fail(error: { message?: string } | null, fallback: string): never {
  const code = Object.keys(MESSAGES).find((k) => String(error?.message ?? "").includes(k));
  throw new Error(code ? MESSAGES[code]! : fallback);
}

export async function trustedWrites(): Promise<TrustedWrites> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    async createCohort(actorId, c) {
      const { error } = await supabaseAdmin.rpc("archive_create_cohort", { _actor: actorId, _code: c.code, _title: c.title, _notes: c.notes });
      if (error) fail(error, "Cohort not saved.");
    },
    async verifyLinks(actorId, i) {
      const { data, error } = await supabaseAdmin.rpc("archive_verify_links", { _actor: actorId, _cohort_code: i.cohortCode, _basis: i.basis, _note: i.note, _records: i.records });
      if (error) fail(error, "Links not saved.");
      return typeof data === "number" ? data : 0;
    },
    async withdrawLink(actorId, i) {
      const { error } = await supabaseAdmin.rpc("archive_withdraw_link", { _actor: actorId, _workflow: i.workflow, _record: i.recordId, _reason: i.reason });
      if (error) fail(error, "Link not withdrawn.");
    },
    async logExport(actorId, e) {
      const { error } = await supabaseAdmin.rpc("archive_log_export", {
        _actor: actorId, _export_id: e.exportId, _scope: e.scope, _cohort_code: e.cohortCode as string, _record_refs: e.recordRefs, _file_count: e.fileCount,
        _manifest_sha256: e.manifestSha256, _archive_sha256: e.archiveSha256, _archive_bytes: e.archiveBytes, _withheld_count: e.withheldCount, _excluded_count: e.excludedCount,
      });
      if (error) fail(error, "Export not recorded.");
    },
  };
}
