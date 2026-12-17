/** SERVER-ONLY: assembles one archive export (individual or verified cohort) and records it through the trusted write path. */
import { ArchiveFileSet, finalizeArchive, safeSegment, type CohortExclusion, type ExportContext } from "./bundle.server";
import { isActiveLink, loadPkiBundle, loadW12Bundle, readAll, type Db } from "./load.server";
import { addPkiRecord, addW12Record } from "./records.server";
import type { TrustedWrites } from "./trusted.server";
import { ARCHIVE_LIMITS, type ArchiveExportResult, type Workflow } from "./types";

export const MAX_COHORT_RECORDS = ARCHIVE_LIMITS.maxRecordsPerExport;

export type ExportRequest =
  | { type: "individual"; record: { workflow: Workflow; recordId: string } }
  | { type: "cohort"; cohortCode: string; workflow: "all" | "w12" | "pki" };

type Link = { workflow: Workflow; record_id: string; cohort_code: string; status?: string };

/** Only active links whose cohort is exactly the requested one are ever eligible. */
export function selectCohortRecords(links: Link[], cohortCode: string, workflow: "all" | "w12" | "pki") {
  return links.filter((l) => isActiveLink(l) && l.cohort_code === cohortCode && (workflow === "all" || l.workflow === workflow)).map((l) => ({ workflow: l.workflow, recordId: l.record_id }));
}

export async function runExport(db: Db, trusted: Pick<TrustedWrites, "logExport">, actor: { userId: string; email: string | null }, req: ExportRequest, now: () => Date = () => new Date(), newId: () => string = () => crypto.randomUUID()): Promise<ArchiveExportResult> {
  const exportedAt = now().toISOString();
  const exportId = newId();
  let targets: { workflow: Workflow; recordId: string }[];
  let cohort: { code: string; title: string } | null = null;

  if (req.type === "cohort") {
    const code = safeSegment(req.cohortCode);
    const { data, error } = await db.from("archive_cohorts").select("code,title").eq("code", code).maybeSingle();
    if (error) throw new Error("Could not read the cohort. Nothing was exported.");
    if (!data) throw new Error("That cohort does not exist. Nothing was exported.");
    cohort = { code: data.code, title: data.title };
    const links = (await readAll((f, t) => db.from("archive_cohort_links").select("workflow,record_id,cohort_code,status").eq("cohort_code", code).order("id").range(f, t), "verified cohort links")) as unknown as Link[];
    targets = selectCohortRecords(links, code, req.workflow);
    if (!targets.length) throw new Error("This cohort has no verified records for that selection. Verify the cohort mapping first. Nothing was exported.");
    if (targets.length > MAX_COHORT_RECORDS) throw new Error(`This cohort has ${targets.length} verified records, more than one export can hold (${MAX_COHORT_RECORDS}). Export one workflow at a time. Nothing was exported.`);
  } else {
    targets = [req.record];
  }

  const set = new ArchiveFileSet();
  const records: Record<string, unknown>[] = [];
  const included: { workflow: Workflow; recordId: string }[] = [];
  const excluded: CohortExclusion[] = [];
  try {
    for (const t of targets) {
      const ref = `${t.workflow}:${t.recordId}`;
      const b = t.workflow === "w12" ? await loadW12Bundle(db, t.recordId) : await loadPkiBundle(db, t.recordId);
      if (!b) {
        // A cohort link that points at no stored record is dangling: it is reported and left out, never invented.
        if (cohort) { excluded.push({ record: ref, issue: "record_missing" }); continue; }
        throw new Error(`${t.workflow === "w12" ? "A Week 12 record" : "A PKI project"} in this export was not found. Nothing was exported.`);
      }
      if (cohort) {
        // Cohort isolation and link integrity, re-checked against the stored record itself at export time.
        if (!b.link || b.link.code !== cohort.code) throw new Error("A record is not verified for this cohort. Nothing was exported.");
        if (b.link.issue) { excluded.push({ record: ref, issue: b.link.issue }); continue; }
      }
      records.push(t.workflow === "w12" ? addW12Record(set, b as never) : addPkiRecord(set, b as never));
      included.push(t);
    }
  } catch (e) {
    if (e instanceof Error && e.message === "ARCHIVE_TOO_LARGE") throw new Error(`This export is larger than one archive can hold (${Math.round(ARCHIVE_LIMITS.maxArchiveBytes / 1048576)} MB). Export one workflow at a time, or export records individually. Nothing was exported.`);
    throw e;
  }
  if (!included.length) throw new Error("Every record verified for this cohort is flagged as inconsistent with its stored record, so none can be exported. Reconcile the cohort links first. Nothing was exported.");

  const scope: ExportContext["scope"] = cohort && req.type === "cohort"
    ? { type: "cohort", code: cohort.code, title: cohort.title, workflowFilter: req.workflow, verifiedRecordCount: targets.length, exportedRecordCount: included.length }
    : { type: "individual" };
  let out: ReturnType<typeof finalizeArchive>;
  try { out = finalizeArchive(set, { exportId, exportedAt, actor, scope, excluded }, records); } catch (e) {
    if (e instanceof Error && e.message === "ARCHIVE_TOO_LARGE") throw new Error("This export is larger than one archive can hold. Nothing was exported.");
    if (e instanceof Error && e.message === "ARCHIVE_METADATA_SENSITIVE") throw new Error("The archive's own summary would have carried possible secret material, so the export was refused. Review the record in the source system. Nothing was exported.");
    throw e;
  }

  // Fail closed: the server records the digests it computed itself, and an archive that cannot be recorded is not released.
  try {
    await trusted.logExport(actor.userId, {
      exportId, scope: req.type, cohortCode: cohort?.code ?? null, recordRefs: included.map((t) => `${t.workflow}:${t.recordId}`), fileCount: out.fileCount,
      manifestSha256: out.manifestSha256, archiveSha256: out.archiveSha256, archiveBytes: out.zip.length, withheldCount: out.withheldCount, excludedCount: excluded.length,
    });
  } catch { throw new Error("The export could not be recorded in the export log, so no archive was released."); }

  const stamp = exportedAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const label = cohort ? `cohort_${cohort.code}${req.type === "cohort" && req.workflow !== "all" ? `_${req.workflow}` : ""}` : `${included[0]!.workflow}_${included[0]!.recordId}`;
  return {
    filename: `cvi-evidence-archive_RESTRICTED_${out.partial ? "PARTIAL_" : ""}${safeSegment(label)}_${stamp}.zip`, zipBase64: Buffer.from(out.zip).toString("base64"), manifestJson: out.manifestJson,
    manifestSha256: out.manifestSha256, archiveSha256: out.archiveSha256, fileCount: out.fileCount, bytes: out.zip.length, recordCount: records.length, exportedAt, exportId,
    partial: out.partial, withheldCount: out.withheldCount, excluded, flags: set.flags,
  };
}
