/** SERVER-ONLY: assembles one archive export (individual or verified cohort) and writes the export log. */
import { ArchiveFileSet, finalizeArchive, safeSegment, type ExportContext } from "./bundle.server";
import { loadPkiBundle, loadW12Bundle, readAll, type Db } from "./load.server";
import { addPkiRecord, addW12Record } from "./records.server";
import type { ArchiveExportResult, Workflow } from "./types";

export const MAX_COHORT_RECORDS = 120;

export type ExportRequest =
  | { type: "individual"; record: { workflow: Workflow; recordId: string } }
  | { type: "cohort"; cohortCode: string; workflow: "all" | "w12" | "pki" };

type Link = { workflow: Workflow; record_id: string; cohort_code: string };

/** Only links whose cohort is exactly the requested one are ever eligible. */
export function selectCohortRecords(links: Link[], cohortCode: string, workflow: "all" | "w12" | "pki") {
  return links.filter((l) => l.cohort_code === cohortCode && (workflow === "all" || l.workflow === workflow)).map((l) => ({ workflow: l.workflow, recordId: l.record_id }));
}

export async function runExport(db: Db, actor: { userId: string; email: string | null }, req: ExportRequest, now: () => Date = () => new Date(), newId: () => string = () => crypto.randomUUID()): Promise<ArchiveExportResult> {
  const exportedAt = now().toISOString();
  const exportId = newId();
  let targets: { workflow: Workflow; recordId: string }[];
  let scope: ExportContext["scope"];
  let cohortCode: string | null = null;

  if (req.type === "cohort") {
    cohortCode = safeSegment(req.cohortCode);
    const { data: cohort, error } = await db.from("archive_cohorts").select("code,title").eq("code", cohortCode).maybeSingle();
    if (error) throw new Error("Could not read the cohort. Nothing was exported.");
    if (!cohort) throw new Error("That cohort does not exist. Nothing was exported.");
    const links = (await readAll((f, t) => db.from("archive_cohort_links").select("workflow,record_id,cohort_code").eq("cohort_code", cohortCode).order("id").range(f, t), "verified cohort links")) as unknown as Link[];
    targets = selectCohortRecords(links, cohortCode, req.workflow);
    if (!targets.length) throw new Error("This cohort has no verified records for that selection. Verify the cohort mapping first. Nothing was exported.");
    if (targets.length > MAX_COHORT_RECORDS) throw new Error(`This cohort has ${targets.length} verified records, more than one export can hold (${MAX_COHORT_RECORDS}). Export one workflow at a time.`);
    scope = { type: "cohort", code: cohort.code, title: cohort.title, workflowFilter: req.workflow, verifiedRecordCount: targets.length };
  } else {
    targets = [req.record];
    scope = { type: "individual" };
  }

  const set = new ArchiveFileSet();
  const records: unknown[] = [];
  try {
    for (const t of targets) {
      if (t.workflow === "w12") {
        const b = await loadW12Bundle(db, t.recordId);
        if (!b) throw new Error("A Week 12 record in this export was not found. Nothing was exported.");
        // Cohort isolation, re-checked on the loaded record itself.
        if (cohortCode && b.link?.code !== cohortCode) throw new Error("A record is not verified for this cohort. Nothing was exported.");
        records.push(addW12Record(set, b));
      } else {
        const b = await loadPkiBundle(db, t.recordId);
        if (!b) throw new Error("A PKI project in this export was not found. Nothing was exported.");
        if (cohortCode && b.link?.code !== cohortCode) throw new Error("A record is not verified for this cohort. Nothing was exported.");
        records.push(addPkiRecord(set, b));
      }
    }
  } catch (e) {
    if (e instanceof Error && e.message === "ARCHIVE_TOO_LARGE") throw new Error("This export is too large for one archive. Export one workflow at a time, or export records individually.");
    throw e;
  }

  const out = finalizeArchive(set, { exportId, exportedAt, actor, scope }, records);
  // Fail closed: an archive that cannot be logged is not released.
  const { error: logErr } = await db.from("archive_export_log").insert({ id: exportId, actor_id: actor.userId, scope: req.type, cohort_code: cohortCode, record_refs: targets.map((t) => `${t.workflow}:${t.recordId}`), file_count: out.fileCount, manifest_sha256: out.manifestSha256, archive_sha256: out.archiveSha256 });
  if (logErr) throw new Error("The export could not be recorded in the export log, so no archive was released.");

  const stamp = exportedAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const label = cohortCode ? `cohort_${cohortCode}${req.type === "cohort" && req.workflow !== "all" ? `_${req.workflow}` : ""}` : `${targets[0]!.workflow}_${targets[0]!.recordId}`;
  return {
    filename: `cvi-evidence-archive_RESTRICTED_${safeSegment(label)}_${stamp}.zip`, zipBase64: Buffer.from(out.zip).toString("base64"), manifestJson: out.manifestJson,
    manifestSha256: out.manifestSha256, archiveSha256: out.archiveSha256, fileCount: out.fileCount, bytes: out.zip.length, recordCount: records.length, exportedAt, exportId, flags: set.flags,
  };
}
