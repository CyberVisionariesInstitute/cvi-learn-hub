<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- Week 11 simulator state is server-authoritative (`w11_*` tables); all writes go through `src/lib/week11/week11.functions.ts` using the atomic `w11_commit_command`/`w11_reset_attempt` DB functions — why: students must not forge directory state, evidence or readiness.
- Week 11 readiness predicates and the answer key live only in `*.server.ts` files — why: expected-state rules must never reach student bundles.
- Week 11 evidence recipes are presentation-only guidance sourced from public mission labels and hints; CaptureEvidence uses the existing store contract and never gates capture on recipe completion — why: selection coaching must not become assessment logic or a second evidence system.
- Week 11 Evidence Tray summaries read only captured snapshot record arrays, never live state or readiness — why: descriptions must remain faithful to immutable evidence as the simulator changes.
- Week 11 Case File builder guidance and presence checks are presentation-only; baseline presence uses the first two findings, extras keep individual progress, navigation never writes learner fields, and edits use the existing learner store and unchanged section keys — why: optional coaching must preserve saved work, exports and authoritative readiness.
- Week 11 mission-working guidance uses presentation-only substeps mapped to unchanged `seed.ts` mission steps through one persistent simulator-shell companion; checklist/resume preferences are browser-local and attempt-scoped, never learner records or readiness — why: clearer instructions must not change exports, assessment rules or saved work.
- Week 12 reads each student's Week 11 case file server-side (session owner only) into a frozen, student-safe snapshot in `w12_attempts`; it never writes `w11_*`, and refresh is student-triggered only — why: Week 12 writing must never be silently overwritten and answer keys must stay server-side.
- Week 12 teaching imagery and diagrams live in a presentation-only reusable visual component with stage variants, without store access — why: visual changes must not affect source snapshots, readiness, exports or student content.
- Week 12 stage guidance (DO THIS / GO HERE / LOOK FOR / WHEN DONE steps, one-item pagers, resume card) is presentation-only; guide position/checkmarks are browser-local keyed by account + attempt, never learner content, Final QA or exports — why: clearer instructions must not change saved work or assessment.
- Week 11 completion uses a shorter required path: which missions, evidence slots and questions count lives only in src/lib/week11/requirements.ts (client-safe IDs, no answers); readiness returns required/optional per mission, required rules stay a strict subset of the original rules, M06 keeps every Week 12 dependency, and the guided view (default; classic at ?mode=classic) orders required screens before optional practice via guided-steps.ts — why: beginners get less work without losing saved credit or breaking Week 12 imports.
- Week 11 guided layout uses a responsive guidance/activity grid, top step navigation, and opt-in focused shared views; historical-review subtask position is attempt-local browser state, never learner data — why: prioritize the current task while preserving classic mode and learner contracts.
- Week 11 record-field cue wording and the compact log-table column list live together in `src/lib/week11/field-cue.ts`, imported by both the log table and the guided guidance column — why: beginner prompts must keep naming a control and fields that actually exist, and stay presentation-only.
- Week 12 ↔ Week 11 links use `?lab=3` for navigation only, and source refresh may fill only empty Week 12 fields via `fillEmptyFromSource` — why: students reach the right lab without risking their Week 12 writing.

- Week 12 uses a scoped wide guidance/activity layout with navigation-only focused executive/final-action pagers and adjacent read-only source disclosures; approved artwork is compact — why: reduce cognitive load without changing learner payloads or QA.
- Week 12 browser saves are serialized and refresh/download require confirmed saves; save status cannot show saved while newer edits remain — why: prevent stale exports and source refresh during failed or conflicting writes.
- Week 12 source reads distinguish query failure from absence, and current-source check failures keep existing drafts accessible with an explicit error; source status uses one compact summary with optional details — why: failed reads must not create misleading missing-work snapshots or bury the writing task.
- Week 12 explicit refresh compares the confirmed draft revision and frozen-source hash before and during its update — why: another tab's saved work or source must cause a visible retry instead of a silent source replacement.
- Week 11 M06 correlation readiness is derived from seed data (completed findings together must cite a historical sign-in and audit record sharing a real, non-`not_available` correlation_id), never a hard-coded event list — why: the check must reflect genuine cross-log correlation without exposing answers.
- Week 11 `flush()` resolves true only on confirmed persistence; capture/export/reset never adopt server text over unsaved local writing — why: success messages must mean saved and pending student writing must never be discarded.
- Week 11 download mapping is presentation-only in `requirements.ts`, shared by Downloads and both exported READMEs; optional questions use its existing predicate — why: the guided explanation must agree with exports without renaming legacy files or changing completion.
- Capstone Evidence Archive (`src/lib/archive`, `/admin/evidence-archive`) is administrator-only: every server function calls `requireAdmin` first, reads through the caller's own client (never the service-role client) and writes only `archive_*` tables — why: preservation must not bypass access rules, act as a student or change learner records.
- Archive contents are per-table field allowlists in `records.server.ts`; a cohort export holds only records with a verified `archive_cohort_links` row for that exact cohort, and submitted/evaluated labels come only from stored submission or review rows — why: no answer keys or unreviewed payloads, no guessed cohorts, no draft presented as final.
