/** SERVER-ONLY: archive file set, path safety, hashing, sensitivity screening, manifest and ZIP. Pure — no database access. */
import { createHash } from "node:crypto";
import { strFromU8, strToU8, zipSync } from "fflate";
import { ARCHIVE_LIMITS, EXCLUDED_BY_DESIGN, EXTERNAL_EVIDENCE_CHECKLIST, LINK_ISSUE_LABEL, SCREENING_LIMITS, type FileKind, type LinkIssue, type SensitivityFlag } from "./types";

export const sha256 = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function assertUuid(id: unknown): string {
  if (typeof id !== "string" || !UUID_RE.test(id)) throw new Error("Archive path rejected: identifier is not a stable record ID.");
  return id.toLowerCase();
}

/** One path segment: letters, digits, dot, dash, underscore only. Blocks traversal, separators and hidden names. */
export function safeSegment(seg: string): string {
  if (typeof seg !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(seg) || seg.includes("..") || seg.endsWith(".")) {
    throw new Error("Archive path rejected: unsafe segment.");
  }
  return seg;
}
export const safePath = (segments: string[]) => {
  if (!segments.length || segments.length > 12) throw new Error("Archive path rejected: invalid depth.");
  return segments.map(safeSegment).join("/");
};

/* ------------------------------ Sensitivity ------------------------------ */

export type Confidence = "high" | "possible";
export interface SensitiveFinding { category: string; confidence: Confidence; location: string }

const PATTERNS: [string, Confidence, RegExp][] = [
  ["private key block", "high", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g],
  ["bearer/JWT token", "high", /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g],
  ["service secret key", "high", /\bsb_secret_[\w-]{8,}/g],
  ["GitHub token", "high", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/g],
  ["cloud access key", "high", /\bAKIA[0-9A-Z]{16}\b/g],
  ["access or refresh token value", "high", /["']?(?:access|refresh)_token["']?\s*[:=]\s*["'][^"'\s]{12,}["']/gi],
  ["authorization header value", "high", /\bauthorization["']?\s*[:=]\s*["']?(?:bearer|basic)\s+\S{8,}/gi],
  ["possible password", "possible", /\b(?:pass(?:word|wd|phrase)?|pwd)["']?\s*[:=]\s*["']?[^\s"']{4,}/gi],
  ["possible API key or secret", "possible", /\b(?:api[_-]?key|client[_-]?secret|secret(?:[_-]?key)?|access[_-]?key)["']?\s*[:=]\s*["']?[^\s"']{8,}/gi],
  ["URL with embedded credentials", "possible", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/gi],
];
/** A stored value under a credential-style field name is treated as a possible secret whatever it looks like. */
const CREDENTIAL_KEY = /^(?:pass(?:word|wd|phrase)?|pwd|secret|client[_-]?secret|secret[_-]?key|api[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|authorization|credentials?)$/i;

type Hit = { category: string; confidence: Confidence; fragment: string };
function scanString(s: string): Hit[] {
  const out: Hit[] = [];
  for (const [category, confidence, re] of PATTERNS) {
    re.lastIndex = 0;
    for (const m of s.matchAll(re)) out.push({ category, confidence, fragment: m[0] });
  }
  return out;
}

/** Field locations name keys and positions only. A location that itself looks sensitive is not reported. */
const safeLocation = (loc: string) => (scanString(loc).length || loc.length > 200 ? "(location not shown)" : loc);

function walk(value: unknown, path: string, out: SensitiveFinding[], taints: Set<string>, depth = 0): void {
  if (depth > 40) { out.push({ category: "content nested too deeply to screen", confidence: "possible", location: safeLocation(path) }); return; }
  if (typeof value === "string") {
    for (const h of scanString(value)) { out.push({ category: h.category, confidence: h.confidence, location: safeLocation(path) }); taints.add(h.fragment); }
    return;
  }
  if (Array.isArray(value)) { value.forEach((v, i) => walk(v, `${path}[${i}]`, out, taints, depth + 1)); return; }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const child = /^[A-Za-z_][\w-]*$/.test(k) ? `${path}.${k}` : `${path}[key]`;
      for (const h of scanString(k)) { out.push({ category: `${h.category} (in a field name)`, confidence: h.confidence, location: safeLocation(path) }); taints.add(h.fragment); }
      if (CREDENTIAL_KEY.test(k) && typeof v === "string" && v.trim().length >= 4) {
        out.push({ category: "value stored under a credential-style field name", confidence: "possible", location: safeLocation(child) });
        taints.add(v);
      }
      walk(v, child, out, taints, depth + 1);
    }
  }
}

/**
 * Screens one file's content. JSON is parsed and every nested string and field name is screened in its decoded
 * form (so escaping cannot hide a match); other text is screened line by line. Returns categories and locations
 * only — never the matched value. `taints` collects matched fragments in memory for cross-file screening.
 */
export function scanSensitive(text: string, isJson = false, taints: Set<string> = new Set()): SensitiveFinding[] {
  const out: SensitiveFinding[] = [];
  let parsed: unknown;
  let ok = false;
  if (isJson) { try { parsed = JSON.parse(text); ok = true; } catch { ok = false; } }
  if (ok) walk(parsed, "$", out, taints);
  else {
    const lines = text.split("\n");
    lines.forEach((line, i) => { for (const h of scanString(line)) { out.push({ category: h.category, confidence: h.confidence, location: `line ${i + 1}` }); taints.add(h.fragment); } });
    // Multi-line material (for example a key block split across lines) is caught on the whole text.
    for (const h of scanString(text)) if (!out.some((f) => f.category === h.category)) { out.push({ category: h.category, confidence: h.confidence, location: "multiple lines" }); taints.add(h.fragment); }
  }
  const seen = new Set<string>();
  return out.filter((f) => { const k = `${f.category}|${f.location}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

const WITHHELD_FIELD = (cats: string[]) => `[WITHHELD FROM THIS ARCHIVE — ${cats.join("; ")}. The stored original is unchanged; see WITHHELD-FOR-CONTROLLED-REVIEW.json]`;

/* -------------------------------- File set -------------------------------- */

export interface ArchiveFile { path: string; bytes: Uint8Array; kind: FileKind; record: string | null; sha256: string }
export type { SensitivityFlag };

const REVIEW_PROCEDURE = [
  "This content is NOT in the archive and cannot be released from the archive screen. There is no override.",
  "The stored original was not changed. A reviewer authorized by the institution inspects it in the source system under the institution's controlled-review process, outside this archive.",
  "Record the review outcome beside the archive, quoting the export ID, the withheld path and the withheld SHA-256 below.",
  "If the content is cleared and must be preserved, preserve it through the controlled process. If it is a real credential, treat it as exposed and rotate it.",
];

export class ArchiveFileSet {
  files: ArchiveFile[] = [];
  readonly flags: SensitivityFlag[] = [];
  private readonly seen = new Set<string>();
  private readonly taints = new Set<string>();
  totalBytes = 0;

  constructor(private readonly maxBytes = ARCHIVE_LIMITS.maxArchiveBytes) {}

  private put(path: string, text: string, kind: FileKind, record: string | null) {
    const key = path.toLowerCase();
    if (this.seen.has(key)) throw new Error(`Archive path collision: ${path}`);
    this.seen.add(key);
    const bytes = strToU8(text);
    this.totalBytes += bytes.length;
    if (this.totalBytes > this.maxBytes) throw new Error("ARCHIVE_TOO_LARGE");
    this.files.push({ path, bytes, kind, record, sha256: sha256(bytes) });
  }

  private hitsTaint(text: string): boolean {
    for (const t of this.taints) {
      if (t.length < 8) continue;
      if (text.includes(t) || text.includes(JSON.stringify(t).slice(1, -1))) return true;
    }
    return false;
  }

  private withhold(path: string, text: string, kind: FileKind, record: string | null, findings: SensitiveFinding[]) {
    const categories = [...new Set(findings.map((f) => f.category))];
    const confidence: Confidence = findings.some((f) => f.confidence === "high") ? "high" : "possible";
    const locations = findings.slice(0, 40).map((f) => `${f.location} — ${f.category}`);
    const notice = {
      status: "WITHHELD — NOT IN THIS ARCHIVE", withheldPath: path, originalKind: kind, record,
      reason: "Screening matched possible secret or credential material. The whole file is withheld rather than edited, so no altered copy of an original is presented. The stored original is unchanged.",
      confidence: confidence === "high" ? "high-confidence match" : "possible match (pattern or field name)", categories,
      matchLocations: locations, matchLocationsTruncated: findings.length > 40,
      withheldSha256: sha256(text), withheldBytes: strToU8(text).length,
      matchedValuesIncluded: false, controlledReview: REVIEW_PROCEDURE,
    };
    this.flags.push({ path, level: "withheld", reasons: categories, confidence, locations, record });
    this.put(`${path}.WITHHELD.json`, json(notice), "withheld_notice", record);
  }

  /**
   * Adds one file. Source and derived content is screened first. Any match — high-confidence or only possible —
   * withholds the whole file: an explicit notice with the withheld content's SHA-256, categories and field
   * locations takes its place. Nothing is edited in place and no matched value is written anywhere.
   */
  add(segments: string[], text: string, kind: FileKind, record: string | null = null) {
    const path = safePath(segments);
    if (kind === "source_record" || kind === "derived_artifact") {
      const findings = scanSensitive(text, path.endsWith(".json"), this.taints);
      if (findings.length) { this.withhold(path, text, kind, record, findings); return; }
      if (this.hitsTaint(text)) { this.withhold(path, text, kind, record, [{ category: "repeats content withheld elsewhere in this export", confidence: "possible", location: "not shown" }]); return; }
    }
    this.put(path, text, kind, record);
  }

  /**
   * Archive-authored metadata cannot be withheld as a file, so any string in it that matches screening is replaced
   * by an explicit marker and flagged. Metadata is written by the export itself; it is not an original.
   */
  sanitizeMeta<T>(value: T, where: string, record: string | null): T {
    const visit = (v: unknown, path: string): unknown => {
      if (typeof v === "string") {
        const hits = scanString(v);
        if (!hits.length && !this.hitsTaint(v)) return v;
        const cats = hits.length ? [...new Set(hits.map((h) => h.category))] : ["repeats content withheld elsewhere in this export"];
        for (const h of hits) this.taints.add(h.fragment);
        this.flags.push({ path: `${where}#${safeLocation(path)}`, level: "withheld", reasons: cats, confidence: hits.some((h) => h.confidence === "high") ? "high" : "possible", locations: [`${safeLocation(path)} — ${cats.join("; ")}`], record });
        return WITHHELD_FIELD(cats);
      }
      if (Array.isArray(v)) return v.map((x, i) => visit(x, `${path}[${i}]`));
      if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, visit(x, `${path}.${k}`)]));
      return v;
    };
    return visit(value, "$") as T;
  }

  flagOmitted(path: string, reason: string, record: string | null = null) { this.flags.push({ path, level: "omitted", reasons: [reason], record }); }

  get withheld() { return this.flags.filter((f) => f.level === "withheld"); }

  /** Second pass: a file added before a match was found elsewhere is withheld too if it repeats the matched content. */
  sweep() {
    const keep: ArchiveFile[] = [];
    const again: ArchiveFile[] = [];
    for (const f of this.files) ((f.kind === "source_record" || f.kind === "derived_artifact") && this.hitsTaint(strFromU8(f.bytes)) ? again : keep).push(f);
    this.files = keep;
    for (const f of again) {
      this.totalBytes -= f.bytes.length;
      this.withhold(f.path, strFromU8(f.bytes), f.kind, f.record, [{ category: "repeats content withheld elsewhere in this export", confidence: "possible", location: "not shown" }]);
    }
  }

  /** Fail closed: archive-authored files must never carry a screening match. */
  assertMetadataClean() {
    for (const f of this.files) {
      if (f.kind !== "archive_metadata") continue;
      const text = strFromU8(f.bytes);
      if (scanSensitive(text, f.path.endsWith(".json")).length || this.hitsTaint(text)) throw new Error("ARCHIVE_METADATA_SENSITIVE");
    }
  }
}

export const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

/* -------------------------------- Manifest -------------------------------- */

export interface CohortExclusion { record: string; issue: LinkIssue }
export interface ExportContext {
  exportId: string; exportedAt: string;
  actor: { userId: string; email: string | null };
  scope: { type: "individual" } | { type: "cohort"; code: string; title: string; workflowFilter: "all" | "w12" | "pki"; verifiedRecordCount: number; exportedRecordCount: number };
  excluded: CohortExclusion[];
}

export const FILE_KIND_DEFINITIONS: Record<FileKind, string> = {
  source_record: "Stored database record exported as JSON, restricted to an allowlist of fields. Values are unaltered; only serialization (JSON formatting) differs from storage. Neither workflow stores uploaded binary files, so no file here is a byte-for-byte copy of a student upload.",
  derived_artifact: "Generated at export time from the source records by the application's existing export generators. Reproducible from the source records; not an original.",
  archive_metadata: "Written by the archive export itself (record summaries, checklists, references).",
  withheld_notice: "Placeholder for a file withheld because screening matched possible secret or credential material. Carries the SHA-256 of the withheld content, the match categories and field locations — never the matched value.",
};

export function finalizeArchive(set: ArchiveFileSet, ctx: ExportContext, records: Record<string, unknown>[]) {
  set.sweep();
  const withheld = set.withheld;
  const partial = withheld.length > 0 || ctx.excluded.length > 0;
  const completeness = {
    status: partial ? "PARTIAL — content was withheld or records were excluded" : "NO IN-APPLICATION CONTENT WITHHELD",
    withheldItems: withheld.length, cohortRecordsExcluded: ctx.excluded.length,
    statement: "This archive is never a complete record of a student's capstone evidence. Evidence held outside this application is not included (see externalEvidenceChecklist), missing sources are listed per record, and the limits below apply.",
  };
  const exclusions = ctx.excluded.map((x) => ({ record: x.record, issue: x.issue, meaning: LINK_ISSUE_LABEL[x.issue], action: "Excluded from this cohort export until an administrator reconciles the cohort link." }));
  if (withheld.length) {
    set.add(["WITHHELD-FOR-CONTROLLED-REVIEW.json"], json({
      exportId: ctx.exportId, note: "Items withheld from this archive. Matched values are not recorded here or anywhere in this archive.",
      procedure: REVIEW_PROCEDURE, screeningLimits: SCREENING_LIMITS,
      items: withheld.map((f) => ({ path: f.path, record: f.record ?? null, confidence: f.confidence ?? null, categories: f.reasons, locations: f.locations ?? [] })),
    }), "archive_metadata");
  }
  set.add(["README-RESTRICTED-ARCHIVE.md"], readme(ctx, records.length, withheld.length), "archive_metadata");
  set.add(["external-evidence-checklist.json"], json({ note: "These items are outside this application. None was fetched, inferred or invented. Complete manually and store beside this archive.", exportId: ctx.exportId, items: EXTERNAL_EVIDENCE_CHECKLIST }), "archive_metadata");
  set.assertMetadataClean();
  const files = [...set.files].sort((a, b) => (a.path < b.path ? -1 : 1));
  const manifest = {
    format: "cvi-capstone-evidence-archive", formatVersion: 2,
    classification: "INSTITUTIONAL — RESTRICTED ARCHIVE. Academic preservation record. Not a public student portfolio. Do not distribute.",
    exportId: ctx.exportId, exportedAt: ctx.exportedAt,
    exportedBy: { userId: ctx.actor.userId, email: ctx.actor.email, authorizedAs: "administrator role verified server-side at export time" },
    scope: ctx.scope,
    completeness,
    cohortExclusions: exclusions,
    limits: { ...ARCHIVE_LIMITS, note: "A record that reaches a limit says so under its own missing list. An export that would exceed the record or size limit is refused, not truncated." },
    evaluatedCommit: { value: null, note: "Not available: this application does not store the repository commit or hash that was evaluated. See external-evidence-checklist.json." },
    hashing: { algorithm: "SHA-256", perFile: "files[].sha256 is computed over the exact bytes in this archive.", manifest: "The manifest SHA-256 is in MANIFEST.sha256 and shown at export.", archive: "The archive (ZIP) SHA-256 cannot be stored inside the archive; it is shown at export, offered as a separate checksum file and written to the export log by the server.", storedHashes: "Hashes recorded in source records (Week 11 evidence content hashes, Week 12 source snapshot hash) were computed by the application when the record was captured and are reproduced as stored." },
    fileKinds: FILE_KIND_DEFINITIONS,
    records: records.map((r) => ({ ...r, withheldFromThisArchive: withheld.filter((f) => f.record === `${String(r["workflow"])}:${String(r["recordId"])}`).map((f) => f.path) })),
    files: files.map((f) => ({ path: f.path, sha256: f.sha256, bytes: f.bytes.length, kind: f.kind, record: f.record })),
    notListedInFiles: ["MANIFEST.json", "MANIFEST.sha256"],
    sensitivityReview: { policy: "Any screening match — high-confidence or only possible — withholds the whole file. There is no override in the application.", limits: SCREENING_LIMITS, items: set.flags },
    excludedByDesign: EXCLUDED_BY_DESIGN,
    externalEvidenceChecklist: EXTERNAL_EVIDENCE_CHECKLIST,
    manualHandling: [
      "Store this ZIP manually in the restricted institutional archive location. Nothing was uploaded automatically.",
      "For Nexus verification, quote exportId and the manifest SHA-256.",
      "Verify the ZIP against the archive SHA-256 shown at export before filing.",
    ],
  };
  const manifestJson = json(manifest);
  if (scanSensitive(manifestJson, true).length) throw new Error("ARCHIVE_METADATA_SENSITIVE");
  const manifestSha256 = sha256(manifestJson);
  const mtime = new Date(ctx.exportedAt);
  const entries: Record<string, [Uint8Array, { mtime: Date }]> = {};
  for (const f of files) entries[f.path] = [f.bytes, { mtime }];
  entries["MANIFEST.json"] = [strToU8(manifestJson), { mtime }];
  entries["MANIFEST.sha256"] = [strToU8(`${manifestSha256}  MANIFEST.json\n`), { mtime }];
  const zip = zipSync(entries as never);
  return { zip, manifestJson, manifestSha256, archiveSha256: sha256(zip), fileCount: Object.keys(entries).length, withheldCount: withheld.length, partial };
}

function readme(ctx: ExportContext, n: number, withheld: number) {
  const partial = withheld > 0 || ctx.excluded.length > 0;
  return `# Capstone Evidence Archive — RESTRICTED

**Institutional restricted archive. Academic preservation record. Not a public student portfolio. Do not distribute.**

- Export ID: ${ctx.exportId}
- Exported at (UTC): ${ctx.exportedAt}
- Exported by: ${ctx.actor.email ?? "(email not available)"} (${ctx.actor.userId}) — administrator
- Scope: ${ctx.scope.type === "cohort" ? `verified cohort ${ctx.scope.code} — ${ctx.scope.title}` : "individual record"}
- Records: ${n}
- Completeness: ${partial ? `**PARTIAL** — ${withheld} item(s) withheld for controlled review, ${ctx.excluded.length} cohort record(s) excluded` : "no in-application content withheld"}

## This archive is not a complete record
- Evidence held outside this application (Lab Tracker, GitHub, Nexus, hosted video) is not in this archive. See \`external-evidence-checklist.json\`.
- Missing sources are listed under \`missing\` for each record. Nothing was invented to fill a gap.
- Limits: at most ${ARCHIVE_LIMITS.maxRecordsPerExport} records and ${Math.round(ARCHIVE_LIMITS.maxArchiveBytes / 1048576)} MB per export, and the ${ARCHIVE_LIMITS.maxPkiRevisionsPerProject} most recent saved revisions per PKI project.
${withheld ? `- **${withheld} item(s) were withheld.** Files ending \`.WITHHELD.json\` stand in for them, and \`WITHHELD-FOR-CONTROLLED-REVIEW.json\` lists them all with the review procedure.\n` : ""}${ctx.excluded.length ? `- **${ctx.excluded.length} record(s) verified for this cohort were excluded** because their cohort link no longer matches the stored record. See \`cohortExclusions\` in \`MANIFEST.json\`.\n` : ""}
## Read first
- \`MANIFEST.json\` lists every file with its SHA-256, size and kind, and every record with its source IDs, revisions and timestamps.
- \`source/\` folders hold stored records (allowlisted fields, values unaltered). \`derived/\` folders hold files generated at export time from those records; they are not originals.
- Each record's \`record.json\` states its version state. A record is described as submitted or evaluated only when a stored submission or review row says so. "Working state" means the content may have changed after any evaluation.

## Screening for secrets
Content matching a secret or credential pattern — whether a strong match or only a possible one — is withheld as a whole file and never edited. The stored original is unchanged. There is no override in the application; review happens outside this archive.
${SCREENING_LIMITS.map((l) => `- ${l}`).join("\n")}

## Handling
Store manually in the restricted archive location. Nothing was uploaded anywhere by this export.
`;
}
