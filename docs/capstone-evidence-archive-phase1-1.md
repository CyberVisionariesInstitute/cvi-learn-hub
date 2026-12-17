# Capstone Evidence Archive — Phase 1.1: security and evidence-integrity hardening

Status: implemented in the draft "Capstone Evidence Archive — Phase 1" only. Not accepted, not published.
Baseline reviewed: commit `8fb2fc5`. All checks used invented example accounts and records in the draft's own data.

## 1. Sensitive evidence fails closed

- Any screening match withholds the **whole file** — strong matches (private key blocks, JWT/bearer tokens, service keys, GitHub tokens, cloud access keys, token values, Authorization headers) **and** possible matches (password-style wording, API key / client secret wording, URLs with embedded credentials, any value stored under a credential-style field name).
- JSON is parsed and every nested string and field name is screened in decoded form, so escaping cannot hide a match. Other text is screened line by line and as a whole.
- A withheld file is replaced by `<path>.WITHHELD.json`: status, original kind, record, confidence, categories, field locations, SHA-256 and size of the withheld content, and the review procedure. The matched value is never written — not in the notice, manifest, file names, export log, server responses or the screen.
- Cross-file screening: a matched value found in one file withholds any other source or derived file that repeats it, whichever was added first.
- Archive-written summaries (`record.json`, the video reference, the manifest) cannot be withheld as files, so a matching string in them is replaced by an explicit marker and flagged; if a match still remains the export is refused.
- A partial export says so everywhere: `completeness` and `withheldFromThisArchive` in the manifest, `WITHHELD-FOR-CONTROLLED-REVIEW.json`, the README, `_PARTIAL_` in the file name, the result panel and the export-log entry. No export is ever described as complete.
- No override exists. Originals are never changed. Review of withheld content happens in the source system under the institution's own process, outside the archive.
- Cohort code, title and notes are screened when a cohort is created.

Limits (stated in the README, manifest and on the page): pattern matching can miss unusual, split or encoded secrets, and it deliberately withholds harmless look-alikes. A person must still review archives before they leave restricted storage.

## 2. Audit integrity and trusted writes

- Browsers — including a signed-in administrator's — have **no** write access to `archive_cohorts`, `archive_cohort_links`, `archive_cohort_link_events` or `archive_export_log`. Insert/delete policies were dropped and all write privileges revoked (also from the server's privileged key, which keeps read only).
- Writes go through four database routines (`archive_create_cohort`, `archive_verify_links`, `archive_withdraw_link`, `archive_log_export`). Only the server's privileged key may execute them; each re-checks the administrator role of the actor, sets time and assurance itself, and uses an empty `search_path`.
- Server functions verify the administrator through the caller's own session first, then pass that session's user ID as the actor. `src/lib/archive/trusted.server.ts` is the only file that touches the privileged client, and only to call those four routines.
- The export computes the manifest and archive SHA-256 from the bytes it is about to return and has the server record them **before** the ZIP is released; if recording fails, nothing is released.
- Export log and mapping history are append-only (update, delete and truncate are blocked by triggers; links and cohorts cannot be deleted).
- Rows that existed before this change are kept and labelled `legacy_client_write`; new rows are `server_verified`.

## 3. Cohort assignment integrity

- A link request carries only workflow + record ID. The owner is read from the stored record in the server check and again in the database routine. A missing record, a record under the wrong workflow, a PKI project whose assignment is missing or owned by another account, a label basis without the exact stored label, and a record that already has an active link are all refused.
- On every list and export the link is compared with the stored record again. `record_missing`, `owner_mismatch` and `assignment_owner_mismatch` flag the link; flagged records are shown, left out of the cohort's verified count, excluded from the cohort export and named under `cohortExclusions`. If every link is flagged the export is refused.
- Links are never deleted. Withdrawal needs a reason and a typed phrase; every verification and withdrawal is kept in the mapping history with actor, time and reason. A withdrawn record can be verified again (a superseding correction).
- PKI isolation: an assignment owned by another account contributes nothing — not its row, its assignment-level audit events or its scenario events — and project audit events must name the project's own assignment.
- Nothing here changes enrolment, cohort membership, submissions or grades; roster matching still only pre-selects for review.

## 4. Navigation

- "Evidence Archive" appears in the header only for administrator accounts, on desktop and mobile. The page and every server function keep their own administrator check.

## 5. Example data and acceptance

- Database changes that reach the app on acceptance are only the four files in `drizzle/migrations`. They contain no accounts and no learner rows; the only row change is copying existing archive links into the new history (none exist in the app, since the archive tables are created by the same acceptance).
- `db/seed.sql` is not referenced by any migration, build script or app code. A test asserts this. It now begins with a guard that fails if any non-example account exists, so if it were ever run against real data in one transaction nothing would be written. In this draft the guard already refuses, because two real-domain accounts have since signed up here.
- What cannot be proven from inside the draft: that the platform never replays `db/seed.sql` outside drafts. Platform guidance states it is replayed only when a draft is created.

## Database changes (additive)

- `0002_archive_hardening_trusted_writes`: drops 4 write policies; revokes write privileges; adds assurance/status/count columns (all nullable or defaulted); creates `archive_cohort_link_events`; backfills it from existing links; adds append-only triggers and the five routines.
- `0003_archive_link_events_read_only`: removes default write privileges the new history table had received (found by the bypass test).
- No existing table outside `archive_*` is altered. No column or table is dropped.

## Verification

- Archive unit tests: 38 passing (`src/lib/archive/archive.test.ts`). Full suite: 310 passing in 21 files. Typecheck clean. Production build succeeds.
- Direct bypass test against the draft's backend: 107 of 107 checks. Signed-out, student, instructor and administrator sessions cannot insert, edit or delete any archive row or call any routine; the privileged key cannot write tables directly; routines refuse student, instructor, unknown and empty actors, malformed digests, unknown cohorts, missing records, wrong-workflow IDs, already-linked records, label mismatches and missing reasons; no row changed.
- Signed-in browser rehearsal: 15 of 15 checks (menu link per role, keyboard access, legacy labels, create cohort, verify, withdraw with reason, re-verify, 3-step history, possible and strong matches withheld, clean record whole, cohort ZIP with hashes equal to the server's log entry, withdrawn-only cohort not exportable, limits shown, 390px).
- Learner tables and accounts: fingerprint identical before and after.
- Browser bundle: no privileged key name, routine name or trusted module.

## Not verified / limits

- The append-only triggers are installed but were not exercised: every role available in the draft is already stopped earlier by missing privileges.
- Stale, mismatched and dangling links are covered by unit tests with a synthetic database, not in the browser (that would need editing example learner rows).
- Screen-reader behaviour was not tested; keyboard access to the menu link and dialogs was.
- Earlier limits still apply: account deletion removes records; only the latest PKI submission and latest Week 12 wording are kept by the platform; no Lab Tracker, GitHub or Nexus integration.
