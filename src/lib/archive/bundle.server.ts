/** SERVER-ONLY: archive file set, path safety, hashing, sensitivity screening, manifest and ZIP. Pure — no database access. */
import { createHash } from "node:crypto";
import { strToU8, zipSync } from "fflate";
import { EXCLUDED_BY_DESIGN, EXTERNAL_EVIDENCE_CHECKLIST, type FileKind } from "./types";

export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertUuid(id: unknown): string {
  if (typeof id !== "string" || !UUID_RE.test(id)) throw new Error("Archive path rejected: identifier is not a stable record ID.");
  return id.toLowerCase();
}

/** One path segment: letters, digits, dot, dash, underscore only. Blocks traversal, separators and hidden names. */
export function safeSegment(seg: string): string {
  if (typeof seg !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(seg) || seg.includes("..") || seg.endsWith(".")) {
    throw new Error(`Archive path rejected: unsafe segment "${String(seg).slice(0, 40)}".`);
  }
  return seg;
}
export const safePath = (segments: string[]) => {
  if (!segments.length || segments.length > 12) throw new Error("Archive path rejected: invalid depth.");
  return segments.map(safeSegment).join("/");
};

/* ------------------------------ Sensitivity ------------------------------ */

const WITHHOLD: [string, RegExp][] = [
  ["private key block", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ["bearer/JWT token", /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/],
  ["service secret key", /\bsb_secret_[\w-]{8,}/],
  ["GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/],
  ["cloud access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["access or refresh token value", /["']?(access|refresh)_token["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];
const REVIEW: [string, RegExp][] = [
  ["possible password", /\bpass(word|wd)?\s*[:=]\s*\S{4,}/i],
  ["possible API key or secret", /\b(api[_-]?key|client[_-]?secret|secret)\s*[:=]\s*\S{8,}/i],
  ["URL with embedded credentials", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i],
];
export function scanSensitive(text: string): { withhold: string[]; review: string[] } {
  return { withhold: WITHHOLD.filter(([, re]) => re.test(text)).map(([n]) => n), review: REVIEW.filter(([, re]) => re.test(text)).map(([n]) => n) };
}

/* -------------------------------- File set -------------------------------- */

export interface ArchiveFile { path: string; bytes: Uint8Array; kind: FileKind; record: string | null; sha256: string }
export interface SensitivityFlag { path: string; level: "withheld" | "review" | "omitted"; reasons: string[] }

export class ArchiveFileSet {
  readonly files: ArchiveFile[] = [];
  readonly flags: SensitivityFlag[] = [];
  private readonly seen = new Set<string>();
  totalBytes = 0;

  constructor(private readonly maxBytes = 30 * 1024 * 1024) {}

  private put(path: string, text: string, kind: FileKind, record: string | null) {
    const key = path.toLowerCase();
    if (this.seen.has(key)) throw new Error(`Archive path collision: ${path}`);
    this.seen.add(key);
    const bytes = strToU8(text);
    this.totalBytes += bytes.length;
    if (this.totalBytes > this.maxBytes) throw new Error("ARCHIVE_TOO_LARGE");
    this.files.push({ path, bytes, kind, record, sha256: sha256(bytes) });
  }

  /**
   * Adds one file. Source and derived content is screened first: high-confidence secret material is withheld
   * (an explicit notice with the withheld content's SHA-256 takes its place); lower-confidence matches are
   * included unaltered and flagged for controlled review. Nothing is silently edited.
   */
  add(segments: string[], text: string, kind: FileKind, record: string | null = null) {
    const path = safePath(segments);
    if (kind === "source_record" || kind === "derived_artifact") {
      const scan = scanSensitive(text);
      if (scan.withhold.length) {
        const notice = { withheldPath: path, originalKind: kind, reason: "Possible secret material detected. Content withheld from this archive pending controlled review; the stored original is unchanged.", detected: scan.withhold, withheldSha256: sha256(text), withheldBytes: strToU8(text).length };
        this.flags.push({ path, level: "withheld", reasons: scan.withhold });
        this.put(`${path}.WITHHELD.json`, json(notice), "withheld_notice", record);
        return;
      }
      if (scan.review.length) this.flags.push({ path, level: "review", reasons: scan.review });
    }
    this.put(path, text, kind, record);
  }

  flagOmitted(path: string, reason: string) { this.flags.push({ path, level: "omitted", reasons: [reason] }); }
}

export const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/* -------------------------------- Manifest -------------------------------- */

export interface ExportContext {
  exportId: string; exportedAt: string;
  actor: { userId: string; email: string | null };
  scope: { type: "individual" } | { type: "cohort"; code: string; title: string; workflowFilter: "all" | "w12" | "pki"; verifiedRecordCount: number };
}

export const FILE_KIND_DEFINITIONS: Record<FileKind, string> = {
  source_record: "Stored database record exported as JSON, restricted to an allowlist of fields. Values are unaltered; only serialization (JSON formatting) differs from storage. Neither workflow stores uploaded binary files, so no file here is a byte-for-byte copy of a student upload.",
  derived_artifact: "Generated at export time from the source records by the application's existing export generators. Reproducible from the source records; not an original.",
  archive_metadata: "Written by the archive export itself (record summaries, checklists, references).",
  withheld_notice: "Placeholder for a file withheld because possible secret material was detected. Carries the SHA-256 of the withheld content.",
};

export function finalizeArchive(set: ArchiveFileSet, ctx: ExportContext, records: unknown[]) {
  set.add(["README-RESTRICTED-ARCHIVE.md"], readme(ctx, records.length), "archive_metadata");
  set.add(["external-evidence-checklist.json"], json({ note: "These items are outside this application. None was fetched, inferred or invented. Complete manually and store beside this archive.", exportId: ctx.exportId, items: EXTERNAL_EVIDENCE_CHECKLIST }), "archive_metadata");
  const files = [...set.files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest = {
    format: "cvi-capstone-evidence-archive", formatVersion: 1,
    classification: "INSTITUTIONAL — RESTRICTED ARCHIVE. Academic preservation record. Not a public student portfolio. Do not distribute.",
    exportId: ctx.exportId, exportedAt: ctx.exportedAt,
    exportedBy: { userId: ctx.actor.userId, email: ctx.actor.email, authorization: "administrator role verified server-side at export time" },
    scope: ctx.scope,
    evaluatedCommit: { value: null, note: "Not available: this application does not store the repository commit or hash that was evaluated. See external-evidence-checklist.json." },
    hashing: { algorithm: "SHA-256", perFile: "files[].sha256 is computed over the exact bytes in this archive.", manifest: "The manifest SHA-256 is in MANIFEST.sha256 and shown at export.", archive: "The archive (ZIP) SHA-256 cannot be stored inside the archive; it is shown at export, offered as a separate checksum file and written to the export log.", storedHashes: "Hashes recorded in source records (Week 11 evidence content hashes, Week 12 source snapshot hash) were computed by the application when the record was captured and are reproduced as stored." },
    fileKinds: FILE_KIND_DEFINITIONS,
    records,
    files: files.map((f) => ({ path: f.path, sha256: f.sha256, bytes: f.bytes.length, kind: f.kind, record: f.record })),
    notListedInFiles: ["MANIFEST.json", "MANIFEST.sha256"],
    sensitivityReview: set.flags,
    excludedByDesign: EXCLUDED_BY_DESIGN,
    externalEvidenceChecklist: EXTERNAL_EVIDENCE_CHECKLIST,
    manualHandling: [
      "Store this ZIP manually in the restricted institutional archive location. Nothing was uploaded automatically.",
      "For Nexus verification, quote exportId and the manifest SHA-256.",
      "Verify the ZIP against the archive SHA-256 shown at export before filing.",
    ],
  };
  const manifestJson = json(manifest);
  const manifestSha256 = sha256(manifestJson);
  const mtime = new Date(ctx.exportedAt);
  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const f of files) entries[f.path] = [f.bytes, { mtime }];
  entries["MANIFEST.json"] = [strToU8(manifestJson), { mtime }];
  entries["MANIFEST.sha256"] = [strToU8(`${manifestSha256}  MANIFEST.json\n`), { mtime }];
  const zip = zipSync(entries as never);
  return { zip, manifestJson, manifestSha256, archiveSha256: sha256(zip), fileCount: Object.keys(entries).length };
}

function readme(ctx: ExportContext, n: number) {
  return `# Capstone Evidence Archive — RESTRICTED

**Institutional restricted archive. Academic preservation record. Not a public student portfolio. Do not distribute.**

- Export ID: ${ctx.exportId}
- Exported at (UTC): ${ctx.exportedAt}
- Exported by: ${ctx.actor.email ?? "(email not available)"} (${ctx.actor.userId}) — administrator
- Scope: ${ctx.scope.type === "cohort" ? `verified cohort ${ctx.scope.code} — ${ctx.scope.title}` : "individual record"}
- Records: ${n}

## Read first
- \`MANIFEST.json\` lists every file with its SHA-256, size and kind, and every record with its source IDs, revisions and timestamps.
- \`source/\` folders hold stored records (allowlisted fields, values unaltered). \`derived/\` folders hold files generated at export time from those records; they are not originals.
- Each record's \`record.json\` states its version state. A record is described as submitted or evaluated only when a stored submission or review row says so. "Working state" means the content may have changed after any evaluation.
- Anything missing is listed under \`missing\` in the manifest and in \`record.json\`. Nothing was invented to fill a gap.
- \`external-evidence-checklist.json\` lists evidence held outside this application (Lab Tracker, GitHub, Nexus, hosted video). None of it is in this archive.
- Files ending \`.WITHHELD.json\` replace content withheld for controlled review.

## Handling
Store manually in the restricted archive location. Nothing was uploaded anywhere by this export.
`;
}
