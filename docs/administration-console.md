# Administration Console — User Management (draft only)

Status: built and checked in the draft "Administration Console — User Management". Not merged, not published. No real account was read, changed, deactivated or deleted. Every check used invented `@example.com` accounts in this draft's own separate data.

## What was added

- `/admin` — administrator-only console with its own sidebar: Overview, User Management, Evidence Archive, plus Back to main portal, Instructor Console and Sign out. The header link for administrators is now "Administration". Signed-out visitors go to sign-in; signed-in non-administrators see "Administrators only".
- `/admin/evidence-archive` — the existing Evidence Archive page, unchanged in behaviour and address, now shown inside the console layout. Its server functions, access rules, hashes, filters and exports are untouched.
- `/admin/users` — account directory (name, email, roles, status, verified cohort or "Unknown", Week 11 / Week 12 / PKI record counts, archive link counts), search and filters, and an account screen with identity, verified cohort membership, records held, exports naming the account's records, deactivate / reactivate, delete and permanent history.

## Rules enforced on the server and in the database

Every administrator server function checks the sign-in and the administrator role through the caller's own session first. Account data is then read and changed only by database routines that only the server's privileged client may run, and each routine re-checks the administrator role of the verified session user. A signed-in browser session — an administrator's included — cannot run those routines or write the three new tables.

Cohort membership is an explicit, administrator-recorded entry per account and cohort (active, completed, transferred out, withdrawn, recorded in error) with a review note. Nothing is filled in automatically and nothing is derived from a name, an email or an Evidence Archive link. An account may have no entry (shown as Unknown) or several.

Deactivation is refused for the administrator's own account and for administrator and instructor accounts. It does not delete or change any record.

Deletion is one account per request and is refused unless all of these hold when the request reaches the database:

1. The actor is an administrator, and the account is not the actor's own.
2. The account holds no administrator or instructor role.
3. The account is deactivated and its sign-in block is in place.
4. At least one verified cohort membership exists and none is active (unknown or active membership refuses).
5. No other person's record refers to this account's records.
6. The preview the administrator confirmed still matches the stored state (records, counts, last-change marks, roles, status, memberships). Any change refuses with "changed after the preview".
7. The typed text is exactly `DELETE <account email>`.
8. The attestation is complete: "everything is archived and checked", "no active or other cohort or program assignment", "this is permanent", an extra confirmation when a PKI assignment is still active, a verification date that is real and not in the future, a note of at least ten characters, and an archive reference — either a manual institutional reference (for example SharePoint) or an Evidence Archive export ID with its SHA-256 checksum, which must match one export log entry.

An export log entry never makes an account deletable on its own, and a cohort-level export is not required.

## What deleting an account actually removes

The account is removed through the authentication service's administrator API. The database then removes, in the same step, everything that belongs to it:

- sign-in account, profile, role entries;
- Week 11 attempts, captured evidence, action history, instructor reviews, reset history;
- Week 12 attempts and instructor reviews;
- PKI assignments, projects, project revisions, evidence items, submissions, checkpoints, defense records, stage feedback and the scenario events of that assignment.

Kept on purpose:

- the permanent account history (who, which account ID, email and name, archive reference, verification date, record counts at deletion, outcome) — no evidence content, no credentials;
- verified cohort membership entries;
- Evidence Archive cohort links, link history and export log entries. A kept link then points at a record that no longer exists; the Evidence Archive already lists such links separately and never exports them. Archive files already downloaded are not touched;
- PKI audit log entries, with their reference to the removed account or project cleared;
- anything where the account acted as someone else's reviewer (not applicable to students; staff accounts are protected).

One existing rule had to change so deletion can work at all: Week 11 reset history used to block the removal of the attempts it refers to. It is now removed together with those attempts. This is the only change to an existing relationship.

Outcome reporting: the database records the attempt before anything is removed, and afterwards records what it finds — `deleted` (account and all records gone), `failed` (account and records still in place) or `partial` (account gone, some record remains). If the outcome cannot be recorded, the screen says so instead of reporting success.

## Deactivated accounts and open sessions — what is and is not immediate

Immediate, for a deactivated account:

- every read and write of Week 11, Week 12 and PKI records is refused by the database, including for a session that is still open and for requests sent directly to the data service;
- every server function call made with that account's sign-in is refused before it runs;
- new sign-ins and session renewals are refused by the authentication service.

Not immediate: the authentication service offers no way for an administrator to end another person's session that is already open. That browser stays "signed in" on screen until its session next renews (within about an hour by default) and then is signed out. During that time it cannot read or save any record. Public demo pages that need no sign-in remain visible to anyone, as before.

If the sign-in block cannot be applied, the screen reports "Partly done" and the account history records the failure; deletion stays unavailable until the block succeeds.

## Change to how data is structured

One additive change, `drizzle/migrations/0004_admin_console_user_management.sql`. It applies to the app only if this draft is accepted, with no extra step; this draft's own example data never moves to the app. It adds three lists (account status, verified cohort membership, account history), the server-only routines, the "deactivated accounts are blocked" rule on the learner record tables, and the reset-history change above. It contains no accounts, no learner rows and no example data. All accounts start as active with no cohort membership.

## Checks run (invented accounts only)

- `bunx vitest run` — 352 tests pass (39 new in `src/lib/admin/admin.test.ts`).
- `bun scripts/admin-console-draft-check.ts` — 130 checks pass against this draft's own data: direct calls refused for student, instructor and an administrator's browser session; self, protected, active, unknown-cohort and multi-cohort refusals; missing or invalid attestation; no eligibility from an export entry alone; stale preview; failed removal and unrecorded outcome; deliberate deletion with a manual reference and with a matching export reference; nothing else changed (row-by-row fingerprint of every other account's data, cohorts, archive links, link history and export log); history cannot be edited or removed. The script refuses to run against anything but a local draft backend with example accounts only.
- Browser walk-through, 17 checks at 1280 px and 390 px: signed-out, student and instructor refusals; a directory request replayed with an instructor's sign-in and with no sign-in; console navigation; Evidence Archive export still works at its old address; cohort recording; deactivate; disabled delete button; stale preview; deletion; a session already open before deactivation; keyboard; phone layout.
- Typecheck and build pass.

Not checked: a screen reader; Google sign-in for a deactivated account (password sign-in and session renewal were checked); the published app; any real account.

## Verifying July accounts by hand before any deletion

Nothing was prepared for July accounts and none was touched. For each account, after the draft is accepted and published:

1. Open the account in User Management and confirm name, email and account ID against the July roster.
2. Record its verified cohort membership (create the cohort in the Evidence Archive first if needed) and set it to completed, transferred out or withdrawn — never leave it active or unknown.
3. Check "Records held" and "PKI assignments" for other access. An account with an active PKI assignment or membership in another cohort is still in use.
4. Open the institutional archive (SharePoint or the Evidence Archive ZIP) and confirm each listed record type is present and opens: Week 11 case file and evidence, Week 12 report and summary or video link, PKI project, evidence and submissions, and instructor reviews. For an Evidence Archive ZIP, recompute its SHA-256 and compare it with the export log.
5. Deactivate the account and wait for any questions from the student.
6. Only then use "Review and delete this account…", enter the archive reference and the date you checked it, and type the confirmation text.
