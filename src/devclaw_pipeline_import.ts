// claw-graph v0.15 — devclaw pipeline directory composition (ADR-004).
//
// Formal home for the spike's batch wiring: scan `.devclaw/pipeline-state*.json`,
// attribute gate documents to runs (explicit mapping or exact tag boundaries),
// read structured gate events when present, then hand everything to the frozen
// v0.13 batch importer in ONE governed transaction. Parse/render stay frozen.
//
// No source is fabricated: docs without a single exact tag match are excluded;
// verdicts come only from structured events or the strict markdown allowlist;
// a run with no gate docs gets no gate edges (reported via runsWithNoDocs).

import { readdirSync, readFileSync } from "node:fs";
import { basename, join, relative } from "node:path";

import type { GovernedWriteGate } from "./gate";
import type { GateVerdict, GateVerdictSource } from "./model";
import { GATE_VERDICTS } from "./model";
import type { GraphStore } from "./store";
import { importRunLedger, scanLedgerDir } from "./ledger_import";
import type {
  ImportRunLedgerOptions,
  LedgerEntry,
  LedgerGateDoc,
  LedgerImportReport,
} from "./ledger_import";

export const GATE_EVENT_RELPATH = ".devclaw/gate-events.jsonl";
export const GATE_DOC_PATTERN = /gate.*\.md$/i;

// ── Structured gate event schema v1 (proposal consumed here) ─────────────

export interface GateEventV1 {
  schemaVersion: 1;
  eventId: string;
  runId: string;
  pipelineId: string;
  gate: string;
  verdict: GateVerdict;
  actor: string;
  actorRole?: string;
  timestamp: string;
  evidenceRef?: string;
  decisionRaw?: string;
}

export interface DevclawPipelineScanOptions {
  /** devclaw project root (contains `.devclaw/`). */
  projectRoot: string;
  /** Structured gate events; default `<projectRoot>/.devclaw/gate-events.jsonl`. */
  gateEventsPath?: string;
  /** Explicit tag → docs mapping wins over every filename rule. */
  explicitGateDocs?: Readonly<Record<string, readonly LedgerGateDoc[]>>;
  /** default "exact-boundary"; "explicit-only" disables filename attribution. */
  attribution?: "exact-boundary" | "explicit-only";
}

export interface DevclawAttributionReport {
  rule: "explicit" | "exact-boundary" | "none";
  attributedDocs: number;
  /** exact-boundary diagnostics: filename matches vs header-only metadata. */
  filenameMatches: number;
  excludedDocs: Array<{ file: string; reason: string }>;
  runsWithNoDocs: string[];
  gateEvents: {
    valid: number;
    superseded: number;
    unmatched: number;
    badLines: number;
  };
}

export interface DevclawPipelineScan {
  entries: LedgerEntry[];
  skipped: Array<{ file: string; reason: string }>;
  warnings: string[];
  attribution: DevclawAttributionReport;
}

export type DevclawPipelineImportReport = LedgerImportReport & {
  devclaw: DevclawAttributionReport;
};

// ── Markdown gate-doc metadata ───────────────────────────────────────────

interface GateDocMetadata {
  gate?: string;
  verdict?: GateVerdict;
  verdictSource?: GateVerdictSource;
  checkedAt?: string;
}

const FIELD_RE = (name: string): RegExp =>
  new RegExp(`^\\*\\*${name}\\*\\*:\\s*(.+?)\\s*$`, "im");

function fieldOf(text: string, name: string): string | null {
  const match = FIELD_RE(name).exec(text);
  return match === null ? null : match[1].trim();
}

/** Strip leading emoji/symbols and one trailing parenthetical; lowercase. */
export function normalizeVerdictText(raw: string): string {
  return raw
    .replace(/[*_`]/g, "")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/\s*\([^()]*\)\s*$/, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

const VERDICT_WORDS: Readonly<Record<string, GateVerdict>> = {
  passed: "passed",
  pass: "passed",
  approved: "passed",
  released: "passed",
  "ready for release": "passed",
  success: "passed",
  "approved & released": "passed",
  "approved and released": "passed",
  failed: "failed",
  fail: "failed",
  rejected: "failed",
  blocked: "blocked",
  denied: "blocked",
  pending: "pending",
  "pending approval": "pending",
};

/** Strict allowlist; null = no reliable verdict (never guessed). */
export function normalizeVerdict(raw: string): GateVerdict | null {
  return VERDICT_WORDS[normalizeVerdictText(raw)] ?? null;
}

function gateIdOf(headerGate: string | null, filename: string): string | undefined {
  const raw = headerGate ?? filename.split(/-gate-/i)[0];
  if (raw === null || raw.length === 0) return undefined;
  const id = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/-gate$/, "")
    .replace(/_/g, "-");
  return id.length > 0 ? id : undefined;
}

export function parseGateDocText(name: string, text: string): GateDocMetadata {
  const gate = gateIdOf(fieldOf(text, "Gate"), name);
  const status = fieldOf(text, "Status");
  const decision = fieldOf(text, "Decision");
  const statusVerdict = status === null ? null : normalizeVerdict(status);
  const decisionVerdict = decision === null ? null : normalizeVerdict(decision);

  let verdict: GateVerdict | undefined;
  if (statusVerdict !== null && decisionVerdict !== null) {
    // Conflicting fields are not resolved by guessing.
    verdict = statusVerdict === decisionVerdict ? statusVerdict : undefined;
  } else {
    verdict = statusVerdict ?? decisionVerdict ?? undefined;
  }

  const date = fieldOf(text, "Date");
  const checkedAt = date !== null && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : undefined;

  return {
    ...(gate !== undefined ? { gate } : {}),
    ...(verdict !== undefined
      ? { verdict, verdictSource: "markdown-normalized" as const }
      : {}),
    ...(checkedAt !== undefined ? { checkedAt } : {}),
  };
}

// ── Minimal stage-snapshot normalization (spike parity) ──────────────────
//
// Historical `.devclaw` records without a recognized face but with a recorded
// current stage are normalized to a minimal one-stage snapshot. This is the
// spike's derived face: only the recorded stage (and its status when present);
// no other stages or history are invented.

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizePipelineState(raw: unknown): unknown {
  if (!isRecord(raw)) return raw;
  if (isRecord(raw.stages) && Object.keys(raw.stages).length > 0) return raw;
  if (Array.isArray(raw.stageHistory) && raw.stageHistory.length > 0) return raw;
  if (Array.isArray(raw.subStageHistory) && raw.subStageHistory.length > 0) return raw;
  if (isRecord(raw.subStages) && Object.keys(raw.subStages).length > 0) return raw;

  const stage =
    typeof raw.currentStage === "string"
      ? raw.currentStage
      : typeof raw.stage === "string"
        ? raw.stage
        : null;
  if (stage === null || stage.length === 0) return raw;
  const status = typeof raw.status === "string" ? raw.status : undefined;
  return {
    ...raw,
    stages: { [stage]: status !== undefined ? { status } : {} },
    _adapter: {
      derivedFrom: "currentStage/status or stage/status",
      note: "minimal stage snapshot: only the recorded current stage; no other stages or history invented",
    },
  };
}

// ── Exact-boundary attribution ───────────────────────────────────────────

function exactBoundaryRegex(tag: string): RegExp {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}(?![0-9])`);
}

/** devclaw `version` fields may be bare ("9.0.0-rc.1"); gate docs and the
 *  graph namespace use the v-prefixed tag. One canonical form, no aliases. */
function normalizeTag(tag: string): string {
  return /^\d/.test(tag) ? `v${tag}` : tag;
}

function compareTags(a: string, b: string): number {
  const key = (tag: string): Array<number | string> => {
    const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([A-Za-z0-9.-]+))?/.exec(tag);
    if (match === null) return [0, 0, 0, tag];
    return [Number(match[1]), Number(match[2]), Number(match[3]), match[4] ?? ""];
  };
  const ka = key(a);
  const kb = key(b);
  for (let i = 0; i < 3; i++) {
    if (ka[i] !== kb[i]) return (ka[i] as number) - (kb[i] as number);
  }
  return String(ka[3]).localeCompare(String(kb[3]));
}

// ── Structured gate events ───────────────────────────────────────────────

function parseGateEvent(value: unknown): GateEventV1 | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== 1) return null;
  for (const key of ["eventId", "runId", "pipelineId", "gate", "actor", "timestamp"] as const) {
    if (typeof record[key] !== "string" || (record[key] as string).length === 0) return null;
  }
  if (!(GATE_VERDICTS as readonly string[]).includes(record.verdict as string)) return null;
  if (!Number.isFinite(Date.parse(record.timestamp as string))) return null;
  for (const key of ["actorRole", "evidenceRef", "decisionRaw"] as const) {
    if (record[key] !== undefined && typeof record[key] !== "string") return null;
  }
  return record as unknown as GateEventV1;
}

function readGateEvents(
  file: string,
  warnings: string[]
): { events: GateEventV1[]; badLines: number } {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return { events: [], badLines: 0 };
  }
  const events: GateEventV1[] = [];
  let badLines = 0;
  for (const [index, line] of text.split("\n").entries()) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      badLines += 1;
      warnings.push(`gate-events line ${index + 1} skipped: unreadable JSON`);
      continue;
    }
    const event = parseGateEvent(parsed);
    if (event === null) {
      badLines += 1;
      warnings.push(`gate-events line ${index + 1} skipped: invalid schema`);
      continue;
    }
    events.push(event);
  }
  return { events, badLines };
}

function entryRunIds(entry: LedgerEntry): string[] {
  const ids = new Set<string>([entry.tag]);
  const pipelineId = (entry.pipelineState as { pipelineId?: unknown } | null)?.pipelineId;
  if (typeof pipelineId === "string" && pipelineId.length > 0) ids.add(pipelineId);
  return [...ids];
}

// ── Scan ─────────────────────────────────────────────────────────────────

export function scanDevclawPipeline(opts: DevclawPipelineScanOptions): DevclawPipelineScan {
  const projectRoot = opts.projectRoot;
  const devclawDir = join(projectRoot, ".devclaw");
  const warnings: string[] = [];
  const scanned = scanLedgerDir(devclawDir);
  const entries: LedgerEntry[] = scanned.entries
    .map((entry) => ({
      tag: normalizeTag(entry.tag),
      pipelineState: normalizePipelineState(entry.pipelineState),
    }))
    .sort((a, b) => compareTags(a.tag, b.tag));

  const docsByTag = new Map<string, LedgerGateDoc[]>();
  const excludedDocs: DevclawAttributionReport["excludedDocs"] = [];
  let filenameMatches = 0;
  const rule: DevclawAttributionReport["rule"] =
    opts.explicitGateDocs !== undefined
      ? "explicit"
      : opts.attribution === "explicit-only"
        ? "none"
        : "exact-boundary";

  if (rule === "explicit" && opts.explicitGateDocs !== undefined) {
    for (const entry of entries) {
      const docs = opts.explicitGateDocs[entry.tag];
      if (docs !== undefined && docs.length > 0) docsByTag.set(entry.tag, [...docs]);
    }
  } else if (rule === "exact-boundary") {
    let names: string[];
    try {
      names = readdirSync(devclawDir).filter((name) => GATE_DOC_PATTERN.test(name)).sort();
    } catch (err) {
      names = [];
      excludedDocs.push({ file: devclawDir, reason: `directory unreadable: ${String(err)}` });
    }
    for (const name of names) {
      const file = join(devclawDir, name);
      let text: string;
      try {
        text = readFileSync(file, "utf8");
      } catch {
        excludedDocs.push({ file: name, reason: "unreadable" });
        continue;
      }
      const matchedTags = entries
        .map((entry) => entry.tag)
        .filter((tag) => exactBoundaryRegex(tag).test(name));
      if (matchedTags.length === 0) {
        excludedDocs.push({ file: name, reason: "no exact tag match" });
        continue;
      }
      if (matchedTags.length > 1) {
        excludedDocs.push({ file: name, reason: `multiple tag matches: ${matchedTags.join(", ")}` });
        continue;
      }
      filenameMatches += 1;
      const tag = matchedTags[0]!;
      const doc: LedgerGateDoc = {
        name,
        ref: relative(projectRoot, file),
        ...parseGateDocText(name, text),
      };
      const bucket = docsByTag.get(tag) ?? [];
      bucket.push(doc);
      docsByTag.set(tag, bucket);
    }
  }

  // Structured events: authoritative over markdown; `evidenceRef` merges into
  // an existing doc, otherwise a gate-event node is created.
  const gateEventPath = opts.gateEventsPath ?? join(projectRoot, GATE_EVENT_RELPATH);
  const eventRead = readGateEvents(gateEventPath, warnings);
  let superseded = 0;
  let unmatched = 0;
  const latest = new Map<string, GateEventV1>();
  const entryById = new Map<string, LedgerEntry>();
  for (const entry of entries) {
    for (const id of entryRunIds(entry)) entryById.set(id, entry);
  }
  for (const event of eventRead.events) {
    const entry = entryById.get(event.runId) ?? entryById.get(event.pipelineId);
    if (entry === undefined) {
      unmatched += 1;
      continue;
    }
    const key = `${entry.tag}\u0001${event.gate}`;
    const previous = latest.get(key);
    if (previous !== undefined) superseded += 1;
    if (previous === undefined || Date.parse(event.timestamp) >= Date.parse(previous.timestamp)) {
      latest.set(key, event);
    }
  }
  for (const event of latest.values()) {
    const entry = entryById.get(event.runId) ?? entryById.get(event.pipelineId);
    if (entry === undefined) continue;
    const bucket = docsByTag.get(entry.tag) ?? [];
    const evidenceRef = event.evidenceRef;
    const matched =
      evidenceRef !== undefined
        ? bucket.find(
            (doc) =>
              doc.ref === evidenceRef ||
              doc.ref?.endsWith(evidenceRef) === true ||
              doc.name === basename(evidenceRef)
          )
        : undefined;
    if (matched !== undefined) {
      matched.gate = event.gate;
      matched.verdict = event.verdict;
      matched.verdictSource = "structured";
      matched.checkedAt = event.timestamp;
    } else {
      bucket.push({
        name: `${event.gate}-gate-event-${event.eventId}.md`,
        ref: event.evidenceRef ?? `${GATE_EVENT_RELPATH}#${event.eventId}`,
        gate: event.gate,
        verdict: event.verdict,
        verdictSource: "structured",
        checkedAt: event.timestamp,
        nodeKind: "gate-event",
        eventId: event.eventId,
      });
    }
    docsByTag.set(entry.tag, bucket);
  }

  const runsWithNoDocs = entries
    .filter((entry) => (docsByTag.get(entry.tag)?.length ?? 0) === 0)
    .map((entry) => entry.tag);
  const attributedDocs = [...docsByTag.values()].reduce((n, docs) => n + docs.length, 0);

  for (const entry of entries) {
    const docs = docsByTag.get(entry.tag);
    if (docs !== undefined && docs.length > 0) entry.gateDocs = docs;
  }

  return {
    entries,
    skipped: scanned.skipped,
    warnings,
    attribution: {
      rule,
      attributedDocs,
      filenameMatches,
      excludedDocs,
      runsWithNoDocs,
      gateEvents: {
        valid: eventRead.events.length,
        superseded,
        unmatched,
        badLines: eventRead.badLines,
      },
    },
  };
}

export function importDevclawPipeline(
  store: GraphStore,
  gate: GovernedWriteGate,
  opts: DevclawPipelineScanOptions & ImportRunLedgerOptions
): DevclawPipelineImportReport {
  const scan = scanDevclawPipeline(opts);
  const tagSequence = opts.tagSequence ?? scan.entries.map((entry) => entry.tag);
  const report = importRunLedger(store, gate, scan.entries, { ...opts, tagSequence });
  return { ...report, devclaw: scan.attribution };
}
