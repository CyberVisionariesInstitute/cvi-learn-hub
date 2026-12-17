import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { DemoLabShell } from "@/components/demo-lab/DemoLabShell";
import { Badge, Btn, DataTable, Panel, inputClass } from "@/components/capstone/ui";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSession } from "@/hooks/useSession";
import { createArchiveCohort, exportArchiveCohort, exportArchiveRecord, listArchive, verifyArchiveLinks, withdrawArchiveLink } from "@/lib/archive/archive.functions";
import {
  ARCHIVE_LIMITS, ASSURANCE_LABEL, BASIS_LABEL, COHORT_CODE_RE, EXTERNAL_EVIDENCE_CHECKLIST, INDIVIDUAL_CONFIRM, LINK_ISSUE_LABEL, SCREENING_LIMITS, STATE_LABEL, VERIFY_CONFIRM, WITHDRAW_CONFIRM, WORKFLOW_LABEL, cohortConfirmPhrase,
  type ArchiveExportResult, type ArchiveListRow, type LinkBasis, type RecordState, type Workflow,
} from "@/lib/archive/types";

export const Route = createFileRoute("/admin/evidence-archive")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Capstone Evidence Archive — CyberVisionaries Institute" },
      { name: "description", content: "Administrator-only academic preservation of capstone evidence: completeness review, verified cohort mapping and restricted archive export." },
      { property: "og:title", content: "Capstone Evidence Archive — CyberVisionaries Institute" },
      { property: "og:description", content: "Administrator-only capstone evidence preservation and restricted archive export." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: EvidenceArchive,
});

const UNLINKED = "__unlinked__";
const key = (r: { workflow: Workflow; recordId: string }) => `${r.workflow}:${r.recordId}`;
const when = (iso: string) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "—");

function saveFile(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

type Pending =
  | { kind: "record"; row: ArchiveListRow }
  | { kind: "cohort"; code: string; title: string; count: number; flagged: number }
  | { kind: "unlink"; row: ArchiveListRow }
  | null;

function EvidenceArchive() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { session, loading } = useSession();
  const fetchList = useServerFn(listArchive);
  const doCreateCohort = useServerFn(createArchiveCohort);
  const doVerify = useServerFn(verifyArchiveLinks);
  const doUnlink = useServerFn(withdrawArchiveLink);
  const doExportRecord = useServerFn(exportArchiveRecord);
  const doExportCohort = useServerFn(exportArchiveCohort);

  const list = useQuery({ queryKey: ["evidence-archive"], queryFn: () => fetchList({}), enabled: Boolean(session), retry: false });

  useEffect(() => {
    if (!loading && !session) void navigate({ to: "/auth", search: { redirect: "/admin/evidence-archive" }, replace: true });
  }, [loading, session, navigate]);

  const [cohortFilter, setCohortFilter] = useState("");
  const [workflowFilter, setWorkflowFilter] = useState<"" | Workflow>("");
  const [stateFilter, setStateFilter] = useState<"" | RecordState>("");
  const [studentFilter, setStudentFilter] = useState("");
  const [showTest, setShowTest] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Pending>(null);
  const [phrase, setPhrase] = useState("");
  const [reason, setReason] = useState("");
  const [cohortWorkflow, setCohortWorkflow] = useState<"all" | Workflow>("all");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<ArchiveExportResult | null>(null);

  const [newCode, setNewCode] = useState("");
  const [newTitle, setNewTitle] = useState("");
  const [mapCohort, setMapCohort] = useState("");
  const [mapBasis, setMapBasis] = useState<LinkBasis>("admin_reviewed");
  const [mapNote, setMapNote] = useState("");
  const [mapConfirm, setMapConfirm] = useState("");
  const [roster, setRoster] = useState("");

  const all = list.data?.rows ?? [];
  const cohorts = list.data?.cohorts ?? [];
  const unlinkedCount = all.filter((r) => !r.cohort && (showTest || !r.isTest)).length;

  const rows = useMemo(() => {
    const q = studentFilter.trim().toLowerCase();
    return all.filter((r) =>
      (showTest || !r.isTest) &&
      (!cohortFilter || (cohortFilter === UNLINKED ? !r.cohort : r.cohort?.code === cohortFilter)) &&
      (!workflowFilter || r.workflow === workflowFilter) &&
      (!stateFilter || r.state === stateFilter) &&
      (!q || r.studentName.toLowerCase().includes(q) || (r.email ?? "").toLowerCase().includes(q) || r.recordId.includes(q)));
  }, [all, cohortFilter, workflowFilter, stateFilter, studentFilter, showTest]);

  const selectedRows = all.filter((r) => selected.has(key(r)));
  const selectedUnlinked = selectedRows.filter((r) => !r.cohort);

  const toggle = (r: ArchiveListRow) => setSelected((prev) => { const next = new Set(prev); if (next.has(key(r))) next.delete(key(r)); else next.add(key(r)); return next; });
  const refresh = () => qc.invalidateQueries({ queryKey: ["evidence-archive"] });
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong. Nothing was changed.");

  async function run<T>(fn: () => Promise<T>, done: (v: T) => void) {
    setBusy(true); setError(""); setNotice("");
    try { done(await fn()); } catch (e) { fail(e); } finally { setBusy(false); }
  }

  const closeDialog = () => { setPending(null); setPhrase(""); setReason(""); setCohortWorkflow("all"); };
  const requiredPhrase = pending?.kind === "record" ? INDIVIDUAL_CONFIRM : pending?.kind === "cohort" ? cohortConfirmPhrase(pending.code) : pending?.kind === "unlink" ? WITHDRAW_CONFIRM : "";
  const reasonOk = pending?.kind !== "unlink" || reason.trim().length >= 5;

  function confirmPending() {
    const p = pending;
    if (!p || phrase !== requiredPhrase || !reasonOk) return;
    if (p.kind === "unlink") {
      void run(() => doUnlink({ data: { workflow: p.row.workflow, recordId: p.row.recordId, reason: reason.trim(), confirm: WITHDRAW_CONFIRM } }), () => { closeDialog(); setNotice("Cohort link withdrawn and kept in the mapping history. The record is unlinked again."); void refresh(); });
      return;
    }
    const call = p.kind === "record"
      ? () => doExportRecord({ data: { workflow: p.row.workflow, recordId: p.row.recordId, confirm: INDIVIDUAL_CONFIRM } })
      : () => doExportCohort({ data: { cohortCode: p.code, workflow: cohortWorkflow, confirm: phrase } });
    void run(call, (res) => {
      closeDialog(); setResult(res);
      saveFile(res.filename, fromBase64(res.zipBase64), "application/zip");
      void refresh();
    });
  }

  function applyRoster() {
    const emails = new Set(roster.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.includes("@")));
    const matches = all.filter((r) => !r.cohort && r.email && emails.has(r.email.toLowerCase()));
    setSelected(new Set(matches.map(key)));
    setCohortFilter(UNLINKED); setMapBasis("roster_review");
    const found = new Set(matches.map((r) => r.email!.toLowerCase()));
    const notFound = [...emails].filter((e) => !found.has(e));
    setNotice(`Roster proposal: ${matches.length} unlinked record(s) selected for review${notFound.length ? `; ${notFound.length} address(es) matched no unlinked record` : ""}. Nothing is linked until you review the selection and confirm.`);
  }

  const canVerify = !!mapCohort && mapNote.trim().length >= 5 && mapConfirm === VERIFY_CONFIRM && selectedUnlinked.length > 0 && !busy;

  return (
    <DemoLabShell>
      <div className="mx-auto max-w-7xl space-y-6 px-5 py-10 sm:px-8">
        <header>
          <p className="text-xs tracking-[0.3em] text-primary uppercase">Administrator only · Restricted</p>
          <h1 className="mt-1 font-display text-3xl text-foreground">Capstone Evidence Archive</h1>
          <p className="mt-2 max-w-4xl text-sm text-muted-foreground">
            Academic preservation of capstone evidence, independent of whether a student still has access. Exports are institutional restricted archives for
            manual storage — not public student portfolios. Nothing here changes student work, grades or access, and nothing is uploaded anywhere.
          </p>
        </header>

        {list.isError ? (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-5 text-sm text-foreground">
            This page is limited to administrator accounts. Instructor and student accounts cannot view or export archive records.
          </p>
        ) : null}
        {list.isLoading || loading ? <p className="text-sm text-muted-foreground">Loading archive records…</p> : null}
        {error ? <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-foreground">{error}</p> : null}
        {notice ? <p role="status" className="rounded-xl border border-primary/40 bg-primary/10 p-4 text-sm text-foreground">{notice}</p> : null}

        {result ? (
          <Panel id="export-result" title={result.partial ? "Partial export saved — content was held back" : "Export saved — record these checksums"} description="The ZIP was saved to your downloads. Store it manually in the restricted archive location. Quote the export ID and manifest SHA-256 for Nexus verification. The server recorded these checksums in the export log before releasing the file.">
            {result.partial ? (
              <p role="alert" className="mb-4 rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-foreground">
                <strong>This archive is partial.</strong> {result.withheldCount} item(s) were withheld for controlled review{result.excluded.length ? ` and ${result.excluded.length} cohort record(s) were excluded` : ""}. Do not file or describe it as a complete record.
              </p>
            ) : (
              <p className="mb-4 text-sm text-muted-foreground">Nothing held in this application was withheld. Evidence held outside it is still not included, and screening is not a guarantee — see the limits below.</p>
            )}
            <dl className="grid gap-3 text-sm">
              <div><dt className="text-muted-foreground">File</dt><dd className="break-all text-foreground">{result.filename} · {result.recordCount} record(s) · {result.fileCount} files · {(result.bytes / 1024).toFixed(1)} KB</dd></div>
              <div><dt className="text-muted-foreground">Export ID</dt><dd className="break-all font-mono text-foreground">{result.exportId}</dd></div>
              <div><dt className="text-muted-foreground">Archive SHA-256 (the ZIP file)</dt><dd data-testid="archive-sha" className="break-all font-mono text-foreground">{result.archiveSha256}</dd></div>
              <div><dt className="text-muted-foreground">Manifest SHA-256 (MANIFEST.json inside the ZIP)</dt><dd data-testid="manifest-sha" className="break-all font-mono text-foreground">{result.manifestSha256}</dd></div>
            </dl>
            {result.flags.some((f) => f.level === "withheld") ? (
              <div data-testid="withheld-list" className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
                <p className="font-medium">Withheld for controlled review — {result.withheldCount} item(s)</p>
                <p className="mt-1 text-muted-foreground">Only the kind of match and where it was found are shown. The matched text is not shown here, in the archive or in the export log, and it cannot be released from this screen. The stored original is unchanged; an authorized reviewer inspects it in the source system and records the outcome beside the archive.</p>
                <ul className="mt-2 list-disc space-y-2 pl-5">
                  {result.flags.filter((f) => f.level === "withheld").map((f, i) => (
                    <li key={i} className="break-all">
                      <strong>{f.confidence === "high" ? "Strong match" : "Possible match"}:</strong> {f.path} — {f.reasons.join("; ")}
                      {f.locations?.length ? <span className="block text-xs text-muted-foreground">Where: {f.locations.slice(0, 4).join(" · ")}{f.locations.length > 4 ? ` · and ${f.locations.length - 4} more` : ""}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {result.excluded.length ? (
              <div className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
                <p className="font-medium">Excluded from this cohort export — {result.excluded.length} record(s)</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {result.excluded.map((x) => <li key={x.record} className="break-all">{x.record} — {LINK_ISSUE_LABEL[x.issue]}</li>)}
                </ul>
              </div>
            ) : null}
            {result.flags.some((f) => f.level === "omitted") ? (
              <details className="mt-4 text-sm text-muted-foreground">
                <summary className="cursor-pointer text-foreground">Left out by design ({result.flags.filter((f) => f.level === "omitted").length})</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {result.flags.filter((f) => f.level === "omitted").map((f, i) => <li key={i} className="break-all">{f.path} — {f.reasons.join("; ")}</li>)}
                </ul>
              </details>
            ) : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <Btn onClick={() => saveFile(`${result.filename}.sha256.txt`, `${result.archiveSha256}  ${result.filename}\n${result.manifestSha256}  MANIFEST.json\nexport-id  ${result.exportId}\nexported-at  ${result.exportedAt}\n`, "text/plain")}>Download checksums</Btn>
              <Btn onClick={() => saveFile(`${result.filename.replace(/\.zip$/, "")}.MANIFEST.json`, result.manifestJson, "application/json")}>Download manifest</Btn>
              <Btn onClick={() => saveFile(result.filename, fromBase64(result.zipBase64), "application/zip")}>Download ZIP again</Btn>
              <Btn variant="quiet" onClick={() => setResult(null)}>Dismiss</Btn>
            </div>
          </Panel>
        ) : null}

        {list.data ? (
          <>
            <Panel id="cohorts" title="Cohorts" description="A cohort export contains only records an administrator has verified for that cohort. Records are never assigned to a cohort automatically or by date, name or sign-up time.">
              {cohorts.length ? (
                <DataTable head={["Cohort", "Title", "Verified records", "Flagged links", "Export"]}>
                  {cohorts.map((c) => (
                    <tr key={c.code} className="border-b border-border/60">
                      <td className="py-2 pr-3 font-mono text-foreground">{c.code}</td>
                      <td className="py-2 pr-3 text-foreground">{c.title}</td>
                      <td className="py-2 pr-3 text-foreground">{c.verifiedRecords}</td>
                      <td className="py-2 pr-3">{c.inconsistentLinks ? <Badge tone="warn">{c.inconsistentLinks} excluded</Badge> : <span className="text-muted-foreground">None</span>}</td>
                      <td className="py-2 pr-3">
                        <Btn disabled={c.verifiedRecords === 0 || busy} {...(c.verifiedRecords === 0 ? { title: "Verify at least one record for this cohort first" } : {})} onClick={() => { setError(""); setPending({ kind: "cohort", code: c.code, title: c.title, count: c.verifiedRecords, flagged: c.inconsistentLinks }); }}>
                          Export verified cohort ZIP
                        </Btn>
                      </td>
                    </tr>
                  ))}
                </DataTable>
              ) : <p className="text-sm text-muted-foreground">No cohorts yet. Create one below, then verify which records belong to it.</p>}
              <form className="mt-4 grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void run(() => doCreateCohort({ data: { code: newCode.trim(), title: newTitle.trim(), notes: "" } }), () => { setNewCode(""); setNewTitle(""); setNotice("Cohort created. It has no records until you verify them."); void refresh(); }); }}>
                <label className="text-sm text-muted-foreground">Cohort code
                  <input className={`${inputClass} mt-1`} value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="2026-07" aria-describedby="code-help" />
                </label>
                <label className="text-sm text-muted-foreground">Title
                  <input className={`${inputClass} mt-1`} value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="July 2026 cohort" />
                </label>
                <Btn type="submit" disabled={busy || !COHORT_CODE_RE.test(newCode.trim()) || !newTitle.trim()}>Create cohort</Btn>
                <p id="code-help" className="text-xs text-muted-foreground sm:col-span-3">Letters, numbers, dot, dash or underscore. The code is used in archive file names and cannot be changed later.</p>
              </form>
            </Panel>

            {unlinkedCount > 0 ? (
              <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-foreground">
                <p><strong>{unlinkedCount} record(s) have no verified cohort.</strong> They are left out of every cohort export until an administrator reviews and links them. They can still be exported one at a time.</p>
                <Btn onClick={() => setCohortFilter(UNLINKED)}>Show unlinked records</Btn>
              </div>
            ) : null}

            <Panel id="records" title="Records" description="One row per Week 12 capstone attempt (with its linked Week 11 case file) and per PKI project. State and completeness come only from stored records.">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-sm text-muted-foreground">Cohort
                  <select className={`${inputClass} mt-1`} value={cohortFilter} onChange={(e) => setCohortFilter(e.target.value)}>
                    <option value="">All</option>
                    <option value={UNLINKED}>Unlinked (no verified cohort)</option>
                    {cohorts.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.title}</option>)}
                  </select>
                </label>
                <label className="text-sm text-muted-foreground">Workflow
                  <select className={`${inputClass} mt-1`} value={workflowFilter} onChange={(e) => setWorkflowFilter(e.target.value as "" | Workflow)}>
                    <option value="">All</option>
                    <option value="w12">{WORKFLOW_LABEL.w12}</option>
                    <option value="pki">{WORKFLOW_LABEL.pki}</option>
                  </select>
                </label>
                <label className="text-sm text-muted-foreground">State
                  <select className={`${inputClass} mt-1`} value={stateFilter} onChange={(e) => setStateFilter(e.target.value as "" | RecordState)}>
                    <option value="">All</option>
                    {(Object.keys(STATE_LABEL) as RecordState[]).map((s) => <option key={s} value={s}>{STATE_LABEL[s]}</option>)}
                  </select>
                </label>
                <label className="text-sm text-muted-foreground">Student
                  <input className={`${inputClass} mt-1`} value={studentFilter} onChange={(e) => setStudentFilter(e.target.value)} placeholder="Name, email or record ID" />
                </label>
              </div>
              <label className="mt-3 flex items-center gap-2 text-sm text-muted-foreground">
                <input type="checkbox" className="size-4" checked={showTest} onChange={(e) => setShowTest(e.target.checked)} /> Include QA/test PKI assignments
              </label>

              <p className="mt-4 text-sm text-muted-foreground" aria-live="polite">{rows.length} of {all.length} record(s) shown · {selected.size} selected</p>
              <div className="mt-2">
                {rows.length ? (
                  <DataTable head={["Select", "Student", "Workflow", "Cohort", "State", "Completeness", "Last update", "Archive"]}>
                    {rows.map((r) => {
                      const missing = r.completeness.filter((c) => !c.present);
                      const present = r.completeness.length - missing.length;
                      return (
                        <tr key={key(r)} className="border-b border-border/60 align-top">
                          <td className="py-3 pr-3"><input type="checkbox" className="size-4" aria-label={`Select ${r.studentName || r.email || r.recordId} (${r.workflow})`} checked={selected.has(key(r))} onChange={() => toggle(r)} /></td>
                          <td className="py-3 pr-3">
                            <div className="text-foreground">{r.studentName || "(no name on profile)"}</div>
                            <div className="text-xs text-muted-foreground">{r.email ?? "no email on profile"}</div>
                            <div className="font-mono text-[11px] text-muted-foreground">{r.recordId}</div>
                          </td>
                          <td className="py-3 pr-3 text-foreground">{r.workflow === "w12" ? "Week 11 → 12" : "PKI capstone"}{r.isTest ? <div><Badge tone="info">QA/test</Badge></div> : null}<div className="text-xs text-muted-foreground">record: {r.recordStatus}</div></td>
                          <td className="py-3 pr-3">
                            {r.cohort ? (
                              <>
                                {r.cohort.issue ? <Badge tone="warn">Flagged · {r.cohort.code}</Badge> : <Badge tone="good">Verified · {r.cohort.code}</Badge>}
                                {r.cohort.issue ? <div className="mt-1 max-w-xs text-xs text-foreground">{LINK_ISSUE_LABEL[r.cohort.issue]}. Left out of cohort exports until reconciled: withdraw this link, then review the record again.</div> : null}
                                <div className="mt-1 text-xs text-muted-foreground">{BASIS_LABEL[r.cohort.basis]} · {when(r.cohort.verifiedAt)}</div>
                                {r.cohort.assurance === "legacy_client_write" ? <div className="mt-1 text-xs text-muted-foreground">{ASSURANCE_LABEL.legacy_client_write}</div> : null}
                                <button type="button" className="mt-1 text-xs text-primary underline" aria-label={`Withdraw cohort link for ${r.studentName || r.email || r.recordId} (${r.workflow})`} onClick={() => { setError(""); setPending({ kind: "unlink", row: r }); }}>Withdraw link</button>
                              </>
                            ) : (
                              <>
                                <Badge tone="warn">Unlinked</Badge>
                                <div className="mt-1 text-xs text-muted-foreground">{r.linkWithdrawn ? `Link to ${r.linkWithdrawn.code} withdrawn ${when(r.linkWithdrawn.at)} — kept in the mapping history` : r.sourceCohortLabel ? `Week 11 record carries cohort label "${r.sourceCohortLabel}" — needs administrator verification` : "No cohort identifier on this record"}</div>
                              </>
                            )}
                          </td>
                          <td className="py-3 pr-3"><Badge tone={r.state === "evaluated" || r.state === "submitted" ? "good" : r.state === "changed_after_evaluation" ? "warn" : "neutral"}>{STATE_LABEL[r.state]}</Badge><div className="mt-1 max-w-xs text-xs text-muted-foreground">{r.stateDetail}</div></td>
                          <td className="py-3 pr-3">
                            <details>
                              <summary className="cursor-pointer text-foreground">{present} of {r.completeness.length} present{missing.length ? ` · ${missing.length} missing` : ""}</summary>
                              <ul className="mt-2 space-y-1 text-xs">
                                {r.completeness.map((c) => <li key={c.key} className={c.present ? "text-muted-foreground" : "text-foreground"}>{c.present ? "✓" : "✗ Missing:"} {c.label}{c.detail ? ` (${c.detail})` : ""}</li>)}
                              </ul>
                            </details>
                          </td>
                          <td className="py-3 pr-3 text-xs whitespace-nowrap text-muted-foreground">{when(r.lastUpdate)}</td>
                          <td className="py-3 pr-3"><Btn disabled={busy} onClick={() => { setError(""); setPending({ kind: "record", row: r }); }}>Export ZIP</Btn></td>
                        </tr>
                      );
                    })}
                  </DataTable>
                ) : <p className="text-sm text-muted-foreground">No records match these filters.</p>}
              </div>
            </Panel>

            <Panel id="mapping" title="Verify cohort mapping" description="Link the selected unlinked records to one cohort after you have reviewed each one. Use an existing authoritative identifier or an approved roster — not dates, names or guesses. The server reads each record's owner from the stored record and refuses a record it cannot attribute to one student.">
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="space-y-3">
                  <p className="text-sm text-foreground">{selectedUnlinked.length} unlinked record(s) selected{selectedRows.length !== selectedUnlinked.length ? ` (${selectedRows.length - selectedUnlinked.length} already-linked selection(s) will be ignored)` : ""}.</p>
                  <label className="block text-sm text-muted-foreground">Cohort
                    <select className={`${inputClass} mt-1`} value={mapCohort} onChange={(e) => setMapCohort(e.target.value)}>
                      <option value="">Choose a cohort…</option>
                      {cohorts.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.title}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm text-muted-foreground">Basis for this mapping
                    <select className={`${inputClass} mt-1`} value={mapBasis} onChange={(e) => setMapBasis(e.target.value as LinkBasis)}>
                      {(Object.keys(BASIS_LABEL) as LinkBasis[]).map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm text-muted-foreground">Review note (what you checked — kept with each link)
                    <textarea className={`${inputClass} mt-1`} rows={2} value={mapNote} onChange={(e) => setMapNote(e.target.value)} placeholder="e.g. Checked against the registrar roster dated …" />
                  </label>
                  <label className="block text-sm text-muted-foreground">Type {VERIFY_CONFIRM} to confirm you reviewed every selected record
                    <input className={`${inputClass} mt-1`} value={mapConfirm} onChange={(e) => setMapConfirm(e.target.value)} autoComplete="off" />
                  </label>
                  <Btn variant="primary" disabled={!canVerify} onClick={() => void run(() => doVerify({ data: { cohortCode: mapCohort, basis: mapBasis, note: mapNote.trim(), records: selectedUnlinked.map((r) => ({ workflow: r.workflow, recordId: r.recordId })), confirm: VERIFY_CONFIRM } }), (res) => { setSelected(new Set()); setMapConfirm(""); setMapNote(""); setNotice(`${res.linked} record(s) verified for cohort ${mapCohort}.`); void refresh(); })}>
                    Verify selected records for this cohort
                  </Btn>
                </div>
                <div className="space-y-3">
                  <label className="block text-sm text-muted-foreground">Roster proposal (optional): paste the approved roster's email addresses for one cohort
                    <textarea className={`${inputClass} mt-1 font-mono`} rows={6} value={roster} onChange={(e) => setRoster(e.target.value)} placeholder={"student1@example.com\nstudent2@example.com"} />
                  </label>
                  <Btn disabled={!roster.trim()} onClick={applyRoster}>Propose matches for review</Btn>
                  <p className="text-xs text-muted-foreground">The roster is compared in your browser only and is not stored. It selects matching unlinked records so you can review them; it never links anything by itself.</p>
                </div>
              </div>
            </Panel>

            {list.data.danglingLinks.length ? (
              <Panel id="dangling" title="Cohort links that point at no stored record" description="These links are kept as history but can never be exported. Nothing is invented to stand in for a missing record.">
                <ul className="space-y-1 text-sm text-foreground">
                  {list.data.danglingLinks.map((d) => <li key={`${d.workflow}:${d.recordId}`} className="break-all"><Badge tone="warn">Excluded</Badge> {d.workflow}:{d.recordId} · cohort {d.cohortCode} · verified {when(d.verifiedAt)} — {LINK_ISSUE_LABEL[d.issue]}</li>)}
                </ul>
              </Panel>
            ) : null}

            <Panel id="history" title="Mapping history" description="Every verification and withdrawal, newest first. Entries are never edited or deleted. This records where a record is filed for archiving only — it does not change a student's enrolment, cohort membership, submissions or grades.">
              {list.data.linkEvents.length ? (
                <DataTable head={["When", "Action", "Student and record", "Cohort", "Reason or review note", "Assurance"]}>
                  {list.data.linkEvents.map((e) => (
                    <tr key={e.id} className="border-b border-border/60 align-top">
                      <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{when(e.createdAt)}</td>
                      <td className="py-2 pr-3 text-foreground">{e.action === "verified" ? "Verified" : e.action === "withdrawn" ? "Withdrawn" : "Carried over"}</td>
                      <td className="py-2 pr-3"><div className="text-foreground">{e.studentName || "(no name on profile)"}</div><div className="font-mono text-[11px] break-all text-muted-foreground">{e.workflow}:{e.recordId}</div></td>
                      <td className="py-2 pr-3 font-mono text-foreground">{e.cohortCode}</td>
                      <td className="py-2 pr-3 max-w-sm text-muted-foreground">{e.reason}<div className="font-mono text-[11px] break-all">by {e.actorId}</div></td>
                      <td className="py-2 pr-3 text-xs text-muted-foreground">{ASSURANCE_LABEL[e.assurance]}</td>
                    </tr>
                  ))}
                </DataTable>
              ) : <p className="text-sm text-muted-foreground">No mapping changes yet.</p>}
            </Panel>

            <Panel id="limits" title="What an archive does not contain" description="An export is never a complete record of a student's capstone evidence. Read this before filing one.">
              <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
                <li>Evidence held outside this application is not included — see the list below.</li>
                <li>One export holds at most {ARCHIVE_LIMITS.maxRecordsPerExport} records and {Math.round(ARCHIVE_LIMITS.maxArchiveBytes / 1048576)} MB. A larger export is refused, not cut short.</li>
                <li>A PKI project includes its {ARCHIVE_LIMITS.maxPkiRevisionsPerProject} most recent saved revisions. Earlier ones are named as missing in that record.</li>
                <li>Any file that might contain a password, key, token or other credential is withheld whole, with a notice in its place. It cannot be released from this screen.</li>
                <li>Missing sources are listed for each record. Nothing is filled in.</li>
              </ul>
              <h3 className="mt-4 text-sm font-medium text-foreground">Limits of secret screening</h3>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {SCREENING_LIMITS.map((l) => <li key={l}>{l}</li>)}
              </ul>
            </Panel>

            <Panel id="external" title="Evidence held outside this application" description="None of these is in any archive. There is no authorized integration to fetch them, so they are listed for manual collection and never invented.">
              <ul className="space-y-2 text-sm">
                {EXTERNAL_EVIDENCE_CHECKLIST.map((x) => <li key={x.key} className="text-foreground"><Badge tone="warn">{x.status}</Badge> <strong>{x.label}.</strong> <span className="text-muted-foreground">{x.reason}</span></li>)}
              </ul>
            </Panel>

            <Panel id="log" title="Recent exports" description="Every export is recorded by the server with who ran it and the checksums it computed. Entries cannot be edited or deleted. Entries made before server-only recording are kept and marked legacy.">
              {list.data.exportLog.length ? (
                <DataTable head={["When", "Scope", "Records", "Files", "Withheld", "Assurance", "Archive SHA-256", "Manifest SHA-256"]}>
                  {list.data.exportLog.map((l) => (
                    <tr key={l.id} className="border-b border-border/60">
                      <td className="py-2 pr-3 whitespace-nowrap text-muted-foreground">{when(l.createdAt)}</td>
                      <td className="py-2 pr-3 text-foreground">{l.scope === "cohort" ? `Cohort ${l.cohortCode}` : "Individual"}</td>
                      <td className="py-2 pr-3 text-foreground">{l.recordCount}</td>
                      <td className="py-2 pr-3 text-foreground">{l.fileCount}</td>
                      <td className="py-2 pr-3 text-foreground">{l.withheldCount === null ? "not recorded" : l.withheldCount}{l.excludedCount ? ` · ${l.excludedCount} excluded` : ""}</td>
                      <td className="py-2 pr-3 text-xs text-muted-foreground">{ASSURANCE_LABEL[l.assurance]}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] break-all text-muted-foreground">{l.archiveSha256}</td>
                      <td className="py-2 pr-3 font-mono text-[11px] break-all text-muted-foreground">{l.manifestSha256}</td>
                    </tr>
                  ))}
                </DataTable>
              ) : <p className="text-sm text-muted-foreground">No exports yet.</p>}
            </Panel>
          </>
        ) : null}

        <Dialog open={pending !== null} onOpenChange={(o) => { if (!o && !busy) closeDialog(); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{pending?.kind === "unlink" ? "Withdraw cohort link" : pending?.kind === "cohort" ? `Export verified cohort ${pending.code}` : "Export one record"}</DialogTitle>
              <DialogDescription>
                {pending?.kind === "record" ? `Restricted archive for ${pending.row.studentName || pending.row.email || "this student"} — ${WORKFLOW_LABEL[pending.row.workflow]}. State: ${STATE_LABEL[pending.row.state]}.` : null}
                {pending?.kind === "cohort" ? `${pending.count} verified record(s) in ${pending.title}. Unlinked records and records verified for other cohorts are never included.${pending.flagged ? ` ${pending.flagged} flagged link(s) will be excluded and named in the manifest, so this export will be partial.` : ""}` : null}
                {pending?.kind === "unlink" ? `This withdraws the link to cohort ${pending.row.cohort?.code}. The link and its history are kept, not deleted. The student's record, enrolment and grades are not changed; the record is left out of cohort exports until it is verified again.` : null}
              </DialogDescription>
            </DialogHeader>
            {pending && pending.kind !== "unlink" ? (
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                <li>This is an institutional restricted archive, not a public student portfolio.</li>
                <li>It includes a manifest with a SHA-256 for every file; missing items are listed, not filled in.</li>
                <li>Files that might contain a credential are withheld whole. If any are, the export is marked partial.</li>
                <li>The export is recorded with your account and the time. Nothing is uploaded; store the ZIP manually.</li>
              </ul>
            ) : null}
            {pending?.kind === "cohort" ? (
              <label className="block text-sm text-muted-foreground">Include
                <select className={`${inputClass} mt-1`} value={cohortWorkflow} onChange={(e) => setCohortWorkflow(e.target.value as "all" | Workflow)}>
                  <option value="all">Both workflows</option>
                  <option value="w12">{WORKFLOW_LABEL.w12} only</option>
                  <option value="pki">{WORKFLOW_LABEL.pki} only</option>
                </select>
              </label>
            ) : null}
            {pending?.kind === "unlink" ? (
              <label className="block text-sm text-muted-foreground">Reason for withdrawing (kept in the mapping history)
                <textarea className={`${inputClass} mt-1`} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Linked to the wrong cohort; registrar roster shows …" />
              </label>
            ) : null}
            <label className="block text-sm text-muted-foreground">Type <span className="font-mono text-foreground">{requiredPhrase}</span> to confirm
              <input className={`${inputClass} mt-1`} value={phrase} onChange={(e) => setPhrase(e.target.value)} autoComplete="off" aria-label="Confirmation phrase" />
            </label>
            {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            <DialogFooter>
              <Btn variant="quiet" disabled={busy} onClick={closeDialog}>Cancel</Btn>
              <Btn variant="primary" disabled={busy || phrase !== requiredPhrase || !reasonOk} onClick={confirmPending}>{busy ? "Working…" : pending?.kind === "unlink" ? "Withdraw link" : "Export restricted ZIP"}</Btn>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DemoLabShell>
  );
}
