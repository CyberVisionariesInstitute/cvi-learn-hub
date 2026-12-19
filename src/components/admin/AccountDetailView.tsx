import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft } from "lucide-react";
import { Badge, Btn, Panel, inputClass } from "@/components/capstone/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  deleteAccount,
  getAccount,
  setAccountStatus,
  setCohortMembership,
} from "@/lib/admin/admin.functions";
import {
  BLOCKER_LABEL,
  DELETED_LABEL,
  HISTORY_LABEL,
  KEPT_LABEL,
  MEMBERSHIP_LABEL,
  MEMBERSHIP_STATUSES,
  SESSION_LIMIT_NOTE,
  attestationSchema,
  deleteConfirmPhrase,
  isProtected,
  roleSummary,
  type AccountDetail,
  type DeleteResult,
  type MembershipStatus,
} from "@/lib/admin/types";

const when = (iso: string | null) => (iso ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : "—");
const message = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;
const today = () => new Date().toISOString().slice(0, 10);
const total = (r: Record<string, number>) => Object.values(r).reduce((a, b) => a + Number(b), 0);

export function AccountDetailView({
  userId,
  cohorts,
  onBack,
}: {
  userId: string;
  cohorts: { code: string; title: string }[] | undefined;
  onBack: () => void;
}) {
  const qc = useQueryClient();
  const fetchDetail = useServerFn(getAccount);
  const doStatus = useServerFn(setAccountStatus);
  const doMembership = useServerFn(setCohortMembership);
  const detail = useQuery({
    queryKey: ["admin-account", userId],
    queryFn: () => fetchDetail({ data: { userId } }),
    retry: false,
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reason, setReason] = useState("");
  const [cohort, setCohort] = useState("");
  const [memberStatus, setMemberStatus] = useState<MembershipStatus>("completed");
  const [memberNote, setMemberNote] = useState("");
  const [deleting, setDeleting] = useState<AccountDetail | null>(null);

  async function refresh() {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["admin-account", userId] }),
      qc.invalidateQueries({ queryKey: ["admin-accounts"] }),
    ]);
  }
  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice(await work());
    } catch (e) {
      setError(message(e, "That did not work. Nothing was changed."));
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  if (detail.isLoading)
    return (
      <Frame onBack={onBack}>
        <p role="status" className="text-sm text-muted-foreground">
          Loading account…
        </p>
      </Frame>
    );
  if (detail.isError || !detail.data)
    return (
      <Frame onBack={onBack}>
        <p role="alert" className="text-sm text-destructive">
          {message(detail.error, "The account could not be loaded.")}
        </p>
      </Frame>
    );

  const d = detail.data;
  const a = d.account;
  const protectedAccount = isProtected(a);
  const realMemberships = d.memberships.filter((m) => m.status !== "recorded_in_error");
  const deactivated = a.status === "deactivated";

  return (
    <Frame onBack={onBack}>
      <header>
        <p className="text-xs tracking-[0.3em] text-primary uppercase">Account</p>
        <h1 className="mt-1 font-display text-3xl break-words text-foreground">
          {a.name || "No name recorded"}
        </h1>
        <p className="mt-1 text-sm break-all text-muted-foreground">{a.email ?? "no email"}</p>
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Badge tone={protectedAccount ? "info" : "neutral"}>{roleSummary(a.roles)}</Badge>
          <Badge tone={deactivated ? "bad" : "good"}>
            {deactivated ? "Deactivated" : "Active"}
          </Badge>
          {deactivated !== a.signinBlocked ? (
            <Badge tone="warn">{a.signinBlocked ? "Sign-in blocked" : "Sign-in not blocked"}</Badge>
          ) : null}
          {protectedAccount ? <Badge tone="info">Protected account</Badge> : null}
          {!protectedAccount && realMemberships.length === 0 ? (
            <Badge tone="warn">Cohort unknown</Badge>
          ) : null}
        </div>
      </header>

      <div aria-live="polite" className="space-y-2">
        {error ? (
          <p
            role="alert"
            className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive"
          >
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="rounded-md border border-primary/40 bg-primary/10 p-3 text-sm text-foreground">
            {notice}
          </p>
        ) : null}
      </div>

      <Panel title="Identity" id="identity">
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Row label="Account ID">
            <span className="font-mono text-xs break-all">{a.id}</span>
          </Row>
          <Row label="Roles">{a.roles.length ? a.roles.join(", ") : "none recorded"}</Row>
          <Row label="Created">{when(a.createdAt)}</Row>
          <Row label="Last sign-in">{when(a.lastSignInAt)}</Row>
          <Row label="Status">
            {deactivated
              ? `Deactivated ${when(a.statusChangedAt)}${a.statusReason ? ` — ${a.statusReason}` : ""}`
              : "Active"}
          </Row>
          <Row label="Sign-in">{a.signinBlocked ? "Blocked" : "Allowed"}</Row>
        </dl>
      </Panel>

      <Panel
        title="Verified cohort membership"
        id="cohort"
        description="Recorded by an administrator after checking a roster or other source. An account can have none (unknown), one or several, including a transfer. Evidence Archive links describe single records and do not count as membership."
      >
        {realMemberships.length === 0 ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
            Cohort unknown — no verified cohort membership is recorded for this account.
          </p>
        ) : null}
        {d.memberships.length ? (
          <ul className="mt-3 space-y-2 text-sm">
            {d.memberships.map((m) => (
              <li key={m.cohort} className="rounded-md border border-border p-3">
                <p className="text-foreground">
                  {m.title.trim() || "Cohort name unavailable"}{" "}
                  <Badge
                    tone={
                      m.status === "active"
                        ? "good"
                        : m.status === "recorded_in_error"
                          ? "warn"
                          : "neutral"
                    }
                  >
                    {MEMBERSHIP_LABEL[m.status]}
                  </Badge>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Verified {when(m.verifiedAt)} · last changed {when(m.updatedAt)} · {m.note}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
        <form
          className="mt-4 grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await doMembership({
                data: { userId, cohortCode: cohort, status: memberStatus, note: memberNote },
              });
              setMemberNote("");
              return "Cohort membership recorded.";
            });
          }}
        >
          <label className="block text-sm">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
              Cohort
            </span>
            <select
              className={`${inputClass} mt-1`}
              value={cohort}
              onChange={(e) => setCohort(e.target.value)}
            >
              <option value="">Choose a cohort</option>
              {(cohorts ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.title}
                </option>
              ))}
            </select>
            {cohorts && cohorts.length === 0 ? (
              <span className="mt-1 block text-xs text-muted-foreground">
                No cohort exists yet. Create one in the{" "}
                <Link to="/admin/evidence-archive" className="underline">
                  Evidence Archive
                </Link>{" "}
                first.
              </span>
            ) : null}
          </label>
          <label className="block text-sm">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
              Membership status
            </span>
            <select
              className={`${inputClass} mt-1`}
              value={memberStatus}
              onChange={(e) => setMemberStatus(e.target.value as MembershipStatus)}
            >
              {MEMBERSHIP_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {MEMBERSHIP_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm sm:col-span-2">
            <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
              How this was verified
            </span>
            <input
              className={`${inputClass} mt-1`}
              value={memberNote}
              onChange={(e) => setMemberNote(e.target.value)}
              maxLength={1000}
              placeholder="For example: checked against the July roster on 2026-08-01"
            />
          </label>
          <div className="sm:col-span-2">
            <Btn
              type="submit"
              variant="primary"
              disabled={busy || !cohort || memberNote.trim().length < 5}
            >
              Record verified membership
            </Btn>
            <span className="ml-3 text-xs text-muted-foreground">
              Recording the same cohort again updates its status.
            </span>
          </div>
        </form>
      </Panel>

      <Panel
        title="Records held by this account"
        id="records"
        description="Counts only. Open the Evidence Archive to review or export the records themselves."
      >
        <CountList
          counts={d.counts.deleted}
          labels={DELETED_LABEL}
          empty="This account holds no learner records."
        />
        {d.pki.length ? (
          <p className="mt-3 text-sm text-muted-foreground">
            PKI assignments:{" "}
            {d.pki.map((p) => `${p.scenario} (${p.state}${p.isTest ? ", test" : ""})`).join("; ")}
          </p>
        ) : null}
        <h3 className="mt-4 text-xs tracking-[0.14em] text-muted-foreground uppercase">
          Evidence Archive exports that name this account's records
        </h3>
        {d.exports.length ? (
          <ul className="mt-2 space-y-2 text-xs text-muted-foreground">
            {d.exports.map((x) => (
              <li key={x.id} className="rounded-md border border-border p-2">
                <span className="text-foreground">{when(x.at)}</span> · {x.scope}
                {x.cohort ? ` · ${cohorts?.find((c) => c.code === x.cohort)?.title.trim() || "Cohort name unavailable"}` : ""} · {x.files} file(s)
                <br />
                Export ID <span className="font-mono break-all">{x.id}</span>
                <br />
                SHA-256 <span className="font-mono break-all">{x.sha256}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">
            None recorded here. Work archived by hand or outside this app is not listed, and an
            export entry on its own does not mean everything was archived.
          </p>
        )}
      </Panel>

      <Panel
        title={deactivated ? "Reactivate account" : "Deactivate account"}
        id="access"
        description={
          deactivated
            ? "Lets the account sign in and use its records again."
            : "Stops the account from signing in and from reaching its records. Nothing is deleted and every record stays available to administrators and instructors."
        }
      >
        {protectedAccount && !deactivated ? (
          <p className="text-sm text-muted-foreground">
            Administrator and instructor accounts are protected and cannot be deactivated here.
          </p>
        ) : (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const r = await doStatus({
                  data: { userId, status: deactivated ? "active" : "deactivated", reason },
                });
                setReason("");
                if (!r.complete) throw new Error(r.message);
                return r.message;
              });
            }}
          >
            <label className="block text-sm">
              <span className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
                Reason
              </span>
              <input
                className={`${inputClass} mt-1`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={1000}
                placeholder={
                  deactivated ? "Why access is being restored" : "Why access is being stopped"
                }
              />
            </label>
            {!deactivated ? (
              <p className="text-xs text-muted-foreground">{SESSION_LIMIT_NOTE}</p>
            ) : null}
            <Btn
              type="submit"
              variant={deactivated ? "primary" : "default"}
              disabled={busy || reason.trim().length < 5}
            >
              {busy ? "Working…" : deactivated ? "Reactivate account" : "Deactivate account"}
            </Btn>
          </form>
        )}
      </Panel>

      <Panel
        title="Delete account"
        id="delete"
        description="Permanent. Only for one student account whose work is already archived and checked. Nothing is deleted until you complete the confirmation."
      >
        {d.blockers.length ? (
          <>
            <p className="text-sm text-foreground">Deletion is not available for this account:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              {d.blockers.map((b) => (
                <li key={b}>{BLOCKER_LABEL[b] ?? b}</li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              This account is deactivated, is not protected and has verified cohort membership that
              has ended. You can review exactly what would be removed before deciding.
            </p>
            <div className="mt-3">
              <Btn disabled={busy} onClick={() => setDeleting(d)}>
                Review and delete this account…
              </Btn>
            </div>
          </>
        )}
      </Panel>

      <Panel
        title="Account history"
        id="history"
        description="Permanent record of administrator actions on this account. It cannot be edited and it stays after the account is deleted."
      >
        {d.history.length ? (
          <ul className="space-y-2 text-sm">
            {d.history.map((h, i) => (
              <li key={`${h.at}-${i}`} className="rounded-md border border-border p-3">
                <p className="text-foreground">
                  {HISTORY_LABEL[h.action] ?? h.action}{" "}
                  <Badge
                    tone={h.outcome === "failed" || h.outcome === "partial" ? "bad" : "neutral"}
                  >
                    {h.outcome}
                  </Badge>
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {when(h.at)} · by {h.actor ?? "unknown"}
                  {h.note}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            No administrator action has been recorded for this account.
          </p>
        )}
      </Panel>

      {deleting ? (
        <DeleteDialog
          preview={deleting}
          onClose={async (deleted) => {
            setDeleting(null);
            await qc.invalidateQueries({ queryKey: ["admin-accounts"] });
            if (deleted) onBack();
            else await qc.invalidateQueries({ queryKey: ["admin-account", userId] });
          }}
          onStale={async () => {
            const fresh = await detail.refetch();
            setDeleting(fresh.data && fresh.data.blockers.length === 0 ? fresh.data : null);
          }}
        />
      ) : null}
    </Frame>
  );
}

function Frame({ children, onBack }: { children: ReactNode; onBack: () => void }) {
  return (
    <div className="mx-auto max-w-5xl space-y-6 px-5 py-8 sm:px-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to all accounts
      </button>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs tracking-[0.14em] text-muted-foreground uppercase">{label}</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}

function CountList({
  counts,
  labels,
  empty,
}: {
  counts: Record<string, number>;
  labels: Record<string, string>;
  empty: string;
}) {
  const rows = Object.keys(labels).filter((k) => Number(counts[k] ?? 0) > 0);
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      {rows.map((k) => (
        <li
          key={k}
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-border/50 py-1"
        >
          <span className="text-muted-foreground">{labels[k]}</span>
          <span className="text-foreground tabular-nums">{counts[k]}</span>
        </li>
      ))}
    </ul>
  );
}

function DeleteDialog({
  preview,
  onClose,
  onStale,
}: {
  preview: AccountDetail;
  onClose: (deleted: boolean) => void | Promise<void>;
  onStale: () => Promise<void>;
}) {
  const doDelete = useServerFn(deleteAccount);
  const a = preview.account;
  const phrase = deleteConfirmPhrase(a.email ?? "");
  const activePki = Number(preview.counts.pki_active_assignments) > 0;
  const blank = {
    refType: "manual" as "manual" | "export",
    exportId: "",
    checksum: "",
    manualRef: "",
    verifiedOn: "",
    note: "",
    allArchived: false,
    noOtherAssignment: false,
    irreversible: false,
    activePkiFinished: false,
  };
  const [form, setForm] = useState(blank);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<DeleteResult | null>(null);

  // A new preview (after the records changed) clears every confirmation, so nothing is confirmed against old information.
  useEffect(() => {
    setForm(blank);
    setTyped("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview.fingerprint]);

  const parsed = attestationSchema.safeParse(form);
  const ready =
    parsed.success &&
    typed === phrase &&
    (!activePki || form.activePkiFinished) &&
    form.verifiedOn <= today() &&
    !busy;
  const set = <K extends keyof typeof blank>(k: K, v: (typeof blank)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  async function submit() {
    if (!parsed.success) return;
    setBusy(true);
    setError("");
    try {
      setResult(
        await doDelete({
          data: { userId: a.id, fingerprint: preview.fingerprint, typed, attestation: parsed.data },
        }),
      );
    } catch (e) {
      const text = message(e, "The deletion was refused. Nothing was deleted.");
      setError(text);
      if (/changed after the preview|Deletion refused/.test(text)) await onStale();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy)
          void onClose(result?.outcome === "deleted" || result?.outcome === "partial");
      }}
    >
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Delete this account permanently</DialogTitle>
          <DialogDescription>
            This removes one account and the records listed below. It cannot be undone and nothing
            can be restored from this app afterwards.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div className="space-y-3">
            <p
              role="status"
              className={`rounded-md border p-3 text-sm ${result.outcome === "deleted" ? "border-primary/40 bg-primary/10 text-foreground" : "border-destructive/50 bg-destructive/10 text-destructive"}`}
            >
              {result.message}
            </p>
            <DialogFooter>
              <Btn
                variant="primary"
                onClick={() =>
                  void onClose(result.outcome === "deleted" || result.outcome === "partial")
                }
              >
                Close
              </Btn>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <section className="rounded-md border border-border p-3">
              <h3 className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
                Account to delete
              </h3>
              <p className="mt-1 break-words text-foreground">
                {a.name || "No name recorded"} · <span className="break-all">{a.email}</span>
              </p>
              <p className="font-mono text-xs break-all text-muted-foreground">{a.id}</p>
              <p className="mt-2 text-muted-foreground">
                Roles: {roleSummary(a.roles)} · Cohort membership:{" "}
                {preview.memberships
                  .filter((m) => m.status !== "recorded_in_error")
                  .map((m) => `${m.title.trim() || "Cohort name unavailable"} (${MEMBERSHIP_LABEL[m.status].toLowerCase()})`)
                  .join(", ") || "unknown"}
              </p>
              <p className="text-muted-foreground">
                PKI assignments:{" "}
                {preview.pki.length
                  ? preview.pki.map((p) => `${p.scenario} (${p.state})`).join("; ")
                  : "none"}
              </p>
            </section>

            <section>
              <h3 className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
                Will be permanently deleted ({total(preview.counts.deleted)} records)
              </h3>
              <div className="mt-2">
                <CountList
                  counts={preview.counts.deleted}
                  labels={DELETED_LABEL}
                  empty="No learner records."
                />
              </div>
            </section>
            <section>
              <h3 className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
                Will be kept
              </h3>
              <div className="mt-2">
                <CountList
                  counts={preview.counts.kept}
                  labels={KEPT_LABEL}
                  empty="Nothing else refers to this account."
                />
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                Archive files you already downloaded are not touched. A record of this deletion
                (who, when, the archive reference below and the outcome) is always kept.
              </p>
            </section>

            <fieldset className="space-y-3 rounded-md border border-border p-3">
              <legend className="px-1 text-xs tracking-[0.14em] text-muted-foreground uppercase">
                Where this account's work is archived
              </legend>
              <div className="flex flex-wrap gap-4">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="radio"
                    name="refType"
                    checked={form.refType === "manual"}
                    onChange={() => set("refType", "manual")}
                  />{" "}
                  Institutional storage (for example SharePoint)
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="radio"
                    name="refType"
                    checked={form.refType === "export"}
                    onChange={() => set("refType", "export")}
                  />{" "}
                  Evidence Archive export
                </label>
              </div>
              {form.refType === "manual" ? (
                <label className="block">
                  <span className="text-xs text-muted-foreground">
                    Archive reference (folder, file name or record number — not a password or link
                    with a key)
                  </span>
                  <input
                    className={`${inputClass} mt-1`}
                    value={form.manualRef}
                    onChange={(e) => set("manualRef", e.target.value)}
                    maxLength={500}
                  />
                </label>
              ) : (
                <>
                  <label className="block">
                    <span className="text-xs text-muted-foreground">Export ID</span>
                    <input
                      className={`${inputClass} mt-1 font-mono`}
                      value={form.exportId}
                      onChange={(e) => set("exportId", e.target.value.trim())}
                      maxLength={36}
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-muted-foreground">
                      SHA-256 checksum of the archive file
                    </span>
                    <input
                      className={`${inputClass} mt-1 font-mono`}
                      value={form.checksum}
                      onChange={(e) => set("checksum", e.target.value.trim())}
                      maxLength={64}
                    />
                  </label>
                  <p className="text-xs text-muted-foreground">
                    The ID and checksum must match one entry in the export log. A matching entry
                    shows the export exists; it does not by itself show that everything for this
                    account was archived.
                  </p>
                </>
              )}
              <label className="block">
                <span className="text-xs text-muted-foreground">Date you checked the archive</span>
                <input
                  type="date"
                  className={`${inputClass} mt-1`}
                  value={form.verifiedOn}
                  max={today()}
                  onChange={(e) => set("verifiedOn", e.target.value)}
                />
              </label>
              <label className="block">
                <span className="text-xs text-muted-foreground">
                  What you checked (at least ten characters)
                </span>
                <textarea
                  className={`${inputClass} mt-1`}
                  rows={2}
                  value={form.note}
                  onChange={(e) => set("note", e.target.value)}
                  maxLength={1000}
                />
              </label>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-xs tracking-[0.14em] text-muted-foreground uppercase">
                Confirm each statement
              </legend>
              <Check checked={form.allArchived} onChange={(v) => set("allArchived", v)}>
                Every submission, revision, captured evidence item and related record for this
                account has been archived in institutional storage, and I have opened the archive
                and checked it.
              </Check>
              <Check checked={form.noOtherAssignment} onChange={(v) => set("noOtherAssignment", v)}>
                This person has no active or other cohort or program assignment that still needs
                this account.
              </Check>
              {activePki ? (
                <Check
                  checked={form.activePkiFinished}
                  onChange={(v) => set("activePkiFinished", v)}
                >
                  This account still has an active PKI assignment. I confirm that PKI work is
                  finished and archived, and it will be deleted with the account.
                </Check>
              ) : null}
              <Check checked={form.irreversible} onChange={(v) => set("irreversible", v)}>
                I understand this is permanent: the account and the records listed above cannot be
                recovered.
              </Check>
            </fieldset>

            <label className="block">
              <span className="text-foreground">
                Type <span className="font-mono break-all">{phrase}</span> to confirm
              </span>
              <input
                className={`${inputClass} mt-1 font-mono`}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                aria-label="Type the confirmation text exactly"
              />
            </label>

            {error ? (
              <p
                role="alert"
                className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-destructive"
              >
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Btn variant="quiet" disabled={busy} onClick={() => void onClose(false)}>
                Cancel — delete nothing
              </Btn>
              <button
                type="button"
                disabled={!ready}
                onClick={() => void submit()}
                className="inline-flex min-h-11 items-center rounded-md bg-destructive px-4 text-sm text-destructive-foreground hover:bg-destructive/90 disabled:opacity-50"
              >
                {busy ? "Deleting…" : "Delete this account permanently"}
              </button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
      <input
        type="checkbox"
        className="mt-1 size-4"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="text-foreground">{children}</span>
    </label>
  );
}
