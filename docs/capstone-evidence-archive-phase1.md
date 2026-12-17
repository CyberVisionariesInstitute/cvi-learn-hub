# Capstone Evidence Archive — Phase 1 (draft only)

Administrator page: `/admin/evidence-archive`. Not merged, not published. All testing used invented example data.

## Audit findings
- **Week 11 → Week 12.** `w12_attempts` keeps one current content version (`content`, `text_revision`) plus a frozen Week 11 source snapshot with its stored hash and source revisions. `w12_reviews` records the text revision that was evaluated, but not the wording at that revision. There is no Week 12 submission record. `w11_attempts.cohort_label` is the only cohort identifier in the application and nothing in the application sets it.
- **PKI capstone.** `submissions.snapshot` is the stored submission (one row per project; a resubmission replaces it). `project_revisions` holds the save history. Nothing in the PKI tables identifies a cohort.
- **Existing exports.** The Week 11, Week 12 and PKI portfolio generators are reused unchanged for the generated files. The signed PKI project backup is not produced: it can be re-imported, so issuing one from an administrator account would act for the student.
- **Outside systems.** No Lab Tracker, GitHub or Nexus integration exists. The application stores no evaluated commit or hash.

## What was built
- Administrator-only list with filters (cohort, workflow, state, student), completeness, missing sources and last update.
- Cohorts and administrator-verified links (basis, note, who, when). One cohort per record. Optional roster paste only pre-selects records for review.
- Individual and verified-cohort ZIP exports behind a typed confirmation, with `MANIFEST.json`, a SHA-256 per file, the manifest SHA-256, and the archive SHA-256 shown on screen, downloadable separately and written to an export log.
- Per-record folders use record IDs: `records/w12/<attempt id>/…`, `records/pki/<project id>/…`; `source/` = stored records, `derived/` = generated files.

## Data-structure change (additive, this draft only)
`drizzle/migrations/0000_capstone_evidence_archive.sql` and `0001_capstone_evidence_archive_tighten_grants.sql` add `archive_cohorts`, `archive_cohort_links`, `archive_export_log`, administrator-only. No existing table, policy, role or function is changed. Accepting the draft applies both to the app; the draft's data never moves.

## Tests run
- `bunx vitest run src/lib/archive` — 25 passed.
- `bunx vitest run` — 297 passed (21 files).
- Typecheck and build: build log "build OK".
- Browser (signed in with invented accounts, 11 checks): signed-out redirect; student and instructor refused; administrator list; cohort cannot export before verification; roster proposal then explicit verification; filters; revoked student export; private-key evidence withheld; cohort ZIP holds only verified records; export log; 390px width. Each downloaded ZIP was re-hashed and every manifest entry verified.
- Access rules checked directly against this draft's data for signed-out, student, instructor and administrator.
- Learner tables fingerprinted before and after: unchanged.

## Limitations
- Evaluated Week 12 wording is preserved only when the content has not changed since the review; otherwise the record is marked "changed after evaluation".
- Only the latest PKI submission exists; earlier submissions are not kept by the platform.
- Deleting a student account deletes their records, so export before any account deletion.
- No original uploaded files exist in either workflow; `source/` files are stored records written as JSON. Stored hashes are reproduced as stored and cannot be recomputed after storage.
- One export is capped at 120 records and 30 MB uncompressed, and at the 300 most recent PKI revisions per project.
- Not tested: real student data, screen reader, a full-size cohort.
