import { useState } from "react";
import { Btn, Panel, inputClass } from "@/components/capstone/ui";
import { COHORT_CODE_RE } from "@/lib/archive/types";
import { isProtected, MEMBERSHIP_LABEL, MEMBERSHIP_STATUSES, type DirectoryAccount, type MembershipStatus } from "@/lib/admin/types";

export interface CohortActions {
  create: (input: { code: string; title: string; notes: string }) => Promise<void>;
  assign: (input: { userId: string; cohortCode: string; status: MembershipStatus; note: string }) => Promise<void>;
}

/** Uses the same cohort catalog and verified membership actions as the archive/account detail. */
export function CohortManagement({ cohorts, accounts, actions, ready }: {
  cohorts: { code: string; title: string }[];
  accounts: DirectoryAccount[];
  actions: CohortActions;
  ready: boolean;
}) {
  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [student, setStudent] = useState("");
  const [cohort, setCohort] = useState("");
  const [status, setStatus] = useState<MembershipStatus>("active");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const students = accounts.filter((a) => !isProtected(a));
  const selected = students.find((a) => a.id === student);
  const current = selected?.memberships.find((m) => m.cohort === cohort);

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setError("");
    setNotice("");
    try { setNotice(await work()); }
    catch (e) { setError(e instanceof Error ? e.message : "That could not be saved. Your entries are still here."); }
    finally { setBusy(false); }
  }

  return (
    <Panel title="Cohorts and student assignments" id="cohort-management"
      description="Create a cohort, then select a student and record their membership. This does not change their lab writing, PKI scenario assignment or Evidence Archive record links.">
      <div className="grid gap-6 lg:grid-cols-2">
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy || !COHORT_CODE_RE.test(code.trim()) || !title.trim()) return;
          void run(async () => {
            const savedCode = code.trim();
            await actions.create({ code: savedCode, title: title.trim(), notes });
            setCohort(savedCode); setCode(""); setTitle(""); setNotes("");
            return `Cohort ${savedCode} created. Choose a student below to assign them.`;
          });
        }}>
          <h3 className="font-display text-base text-foreground">Add a cohort</h3>
          <label className="block text-sm">Cohort code
            <input className={`${inputClass} mt-1`} value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} required disabled={busy} aria-describedby="cohort-code-help" />
          </label>
          <p id="cohort-code-help" className="text-xs text-muted-foreground">2–40 characters: letters, numbers, dots, underscores or hyphens. Start with a letter or number. Use a unique code.</p>
          <label className="block text-sm">Cohort name
            <input className={`${inputClass} mt-1`} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required disabled={busy} />
          </label>
          <label className="block text-sm">Cohort notes (optional)
            <textarea className={`${inputClass} mt-1`} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} rows={2} disabled={busy} />
          </label>
          <Btn type="submit" variant="primary" disabled={!ready || busy || !COHORT_CODE_RE.test(code.trim()) || !title.trim()}>Create cohort</Btn>
        </form>
        <form className="space-y-3" onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy || !selected || !cohorts.some((c) => c.code === cohort) || note.trim().length < 5) return;
          void run(async () => {
            await actions.assign({ userId: student, cohortCode: cohort, status, note: note.trim() });
            setNote("");
            return `Membership saved for ${selected.name || selected.email || "the selected student"} in ${cohort}: ${MEMBERSHIP_LABEL[status]}.`;
          });
        }}>
          <h3 className="font-display text-base text-foreground">Assign a student</h3>
          <label className="block text-sm">Student
            <select className={`${inputClass} mt-1`} value={student} onChange={(e) => setStudent(e.target.value)} required disabled={busy}>
              <option value="">Choose a student</option>
              {students.map((a) => <option key={a.id} value={a.id}>{a.name || "No name recorded"} — {a.email ?? a.id}</option>)}
            </select>
          </label>
          <label className="block text-sm">Assign to cohort
            <select className={`${inputClass} mt-1`} value={cohort} onChange={(e) => setCohort(e.target.value)} required disabled={busy}>
              <option value="">Choose a cohort</option>
              {cohorts.map((c) => <option key={c.code} value={c.code}>{c.code} — {c.title}</option>)}
            </select>
          </label>
          {ready && cohorts.length === 0 ? <p className="text-sm text-muted-foreground">No cohorts yet. Add a cohort first.</p> : null}
          {ready && students.length === 0 ? <p className="text-sm text-muted-foreground">No student accounts are listed yet. Students must create an account before you can assign them.</p> : null}
          {current ? <p className="text-sm text-muted-foreground">Current membership: {MEMBERSHIP_LABEL[current.status]}. Saving updates this membership; it does not add a duplicate.</p> : null}
          <label className="block text-sm">Assignment status
            <select className={`${inputClass} mt-1`} value={status} onChange={(e) => setStatus(e.target.value as MembershipStatus)} disabled={busy}>
              {MEMBERSHIP_STATUSES.map((s) => <option key={s} value={s}>{MEMBERSHIP_LABEL[s]}</option>)}
            </select>
          </label>
          <label className="block text-sm">Membership verification note
            <input className={`${inputClass} mt-1`} value={note} onChange={(e) => setNote(e.target.value)} minLength={5} maxLength={1000} required disabled={busy} aria-describedby="membership-note-help" />
          </label>
          <p id="membership-note-help" className="text-xs text-muted-foreground">Record how you checked the roster (at least five characters). Other cohort memberships stay unchanged.</p>
          <Btn type="submit" variant="primary" disabled={!ready || busy || !selected || !cohort || note.trim().length < 5}>Save student assignment</Btn>
        </form>
      </div>
      <div className="mt-4" aria-live="polite">
        {busy ? <p role="status" className="text-sm text-muted-foreground">Saving…</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {notice ? <p role="status" className="text-sm text-foreground">{notice}</p> : null}
      </div>
    </Panel>
  );
}