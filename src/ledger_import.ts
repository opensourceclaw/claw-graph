// claw-graph v0.13.0 — batch ledger import + multi-run namespaces (ledger_import T1+T2)
//
// Batch front-end over the frozen v0.9 single-run adapter (run_import.ts):
// parseDevclawRun / generateRunWrites are called untouched; this module owns a
// post-render namespace rewrite pass (`run:<tag>:` prefix on `pipeline:*` node
// ids and edge endpoints; `persona:*` stays global), a plan/write split with
// structural idempotency (missing → add, same attrs → skip, differing attrs →
// update-node; existing edges never resurrect an archived status), and a
// per-entry report that never lets one bad record block the batch. Cross-run
// version edges reuse the `depends-on` predicate (new run root → old run root)
// from a caller-supplied tagSequence — the graph never infers version order.
// Gate docs become namespaced artifact nodes (kind "gate-doc"), nodes-only: no
// task↔artifact predicate exists in the registry and none is invented here.
// One governed transaction per batch: plan pre-validates everything foreseeable,
// so a write-stage rejection is an environment fault and rolls the whole batch
// back atomically. contentHash is a report-level fingerprint over the run's
// graph-visible projection (provenance/time excluded) — it never lands in the
// graph and never drives idempotency decisions.
//
// Frozen on purpose (v0.13 rulings, docs/design-review-v013.md): evidence_bundle
// and locateFirstDivergence are namespace-unaware and are NOT adapted here;
// unsupported (unknown-face) files produce no placeholder run root.
//
// Licensed under the Apache License, Version 2.0

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { Edge, EdgePredicate, GateVerdict, GateVerdictSource, Node, NodeId, Provenance } from "./model";
import { GATE_VERDICTS, edgeKey } from "./model";
import { RUN_IMPORT_PRINCIPAL, generateRunWrites, parseDevclawRun } from "./run_import";
import type { RunParseResult, RunShape } from "./run_import";
import type { GraphStore } from "./store";
import { GovernedWriteGate, GraphWriteError } from "./gate";

// ── Constants (design §7) ────────────────────────────────────────────────

export const LEDGER_NAMESPACE_PREFIX = "run";
/** Namespace segments must stay colon-free or the `run:<tag>:` prefix is unparseable. */
export const TAG_PATTERN = /^[A-Za-z0-9._-]+$/;
export const GATE_DOC_KIND = "gate-doc";
/** Structured gate events without a matching markdown doc. */
export const GATE_EVENT_KIND = "gate-event";
export const GATE_DOC_SLUG_MAX = 128;
export const RAW_KEYS_LIMIT = 20;
/** Directory scan accepts the devclaw snapshot naming (`pipeline-state*.json`). */
export const SUPPORTED_SCAN_PATTERN = /^pipeline-state.*\.json$/;

const DEFAULT_SOURCE_PREFIX = "devclaw-ledger";

// ── Input types ──────────────────────────────────────────────────────────

/** One run to import. tag = caller-declared namespace segment (e.g. "v9.0.0-rc.8"). */
export interface LedgerEntry {
  tag: string;
  /** Raw run JSON — parseDevclawRun's input face; tolerance lives in the parse layer. */
  pipelineState: unknown;
  /** Optional gate docs (file↔run attribution is the caller's judgment, not filename inference). */
  gateDocs?: LedgerGateDoc[];
}

export type GateDocNodeKind = "gate-doc" | "gate-event";

export interface LedgerGateDoc {
  /** Doc name (e.g. "build-gate-v9.0.0-rc.8.md") — unique within the entry. */
  name: string;
  /** Source reference (path/URL/id) → provenance.source. */
  ref?: string;
  /** v0.15 (ADR-004): canonical gate id, e.g. "build" / "plan-approval". */
  gate?: string;
  /** v0.15: verdict; requires verdictSource or it is dropped with a warning. */
  verdict?: GateVerdict;
  verdictSource?: GateVerdictSource;
  /** ISO-8601; kept only when parseable. */
  checkedAt?: string;
  /** Default "gate-doc"; structured events without a matching doc use "gate-event". */
  nodeKind?: GateDocNodeKind;
  /** Required for nodeKind "gate-event": deterministic event id → node id. */
  eventId?: string;
}

export interface ImportRunLedgerOptions {
  /** Cross-run order, old → new, by tag. Tags not listed get no cross-run edge. */
  tagSequence?: readonly string[];
  /** true = compute the would-be write plan only: no tx, no gate call, no writes, no audit. */
  dryRun?: boolean;
  /** Inject the import time (provenance.time + report time) for deterministic replay. */
  time?: string;
  /** provenance.source prefix; default `devclaw-ledger`; per-entry source = `<prefix>:<tag>`. */
  sourcePrefix?: string;
}

// ── Report types ─────────────────────────────────────────────────────────

export type EntryStatus =
  | "imported" // ≥1 op issued (cross-run edges count toward the newer entry)
  | "unchanged" // every planned op was a no-op (idempotent hit)
  | "planned" // dryRun: ≥1 would-op
  | "unsupported" // ok:true but unknown face (0 events) → 0 writes + rawKeys diagnosis
  | "error"; // ok:false / bad tag / duplicate (tag, pipelineId) / node-id type clash

export interface EntryReport {
  tag: string;
  pipelineId: string; // "" = unavailable (error entries)
  namespace: string; // `run:<tag>`
  status: EntryStatus;
  shape: RunShape;
  counts: {
    nodesAdded: number;
    nodesUpdated: number;
    nodesSkipped: number;
    edgesAdded: number;
    edgesSkipped: number;
    docsAdded: number;
    docsSkipped: number;
    /** v0.15: run root → gate artifact edges (counted separately from run
     *  edges). Omitted entirely when the entry carries no gate docs, keeping
     *  legacy reports byte-identical. */
    gateEdgesAdded?: number;
    gateEdgesSkipped?: number;
  };
  /** Parse warnings from this file (run_import warnings, passed through). */
  warnings: string[];
  /** Per-entry errors (R2: one bad record never blocks the batch). */
  errors: string[];
  /** unsupported diagnosis: raw top-level keys (sorted, ≤ RAW_KEYS_LIMIT). */
  rawKeys?: string[];
  /** Report-level fingerprint of this run's planned graph-visible projection. */
  contentHash?: { alg: "sha256"; value: string };
  /** In-namespace nodes present in the store but absent from this render (reported, never deleted). */
  orphans: string[];
}

export interface LedgerImportReport {
  dryRun: boolean;
  time: string;
  entries: EntryReport[];
  crossRunEdges: Array<{
    from: string;
    to: string;
    predicate: "depends-on";
    added: boolean; // dryRun: would-add
    note?: string;
  }>;
  totals: {
    entries: number;
    imported: number;
    unchanged: number;
    unsupported: number;
    errors: number;
    nodesAdded: number;
    nodesUpdated: number;
    edgesAdded: number;
    docsAdded: number;
    /** v0.15: omitted for legacy reports with no gate docs (byte-identical). */
    gateEdgesAdded?: number;
    opsIssued: number;
  };
}

// ── Namespace rewrite pass (pure, design §3.2) ───────────────────────────

const namespaceId = (tag: string, id: NodeId): NodeId =>
  id.startsWith("pipeline:") ? `${LEDGER_NAMESPACE_PREFIX}:${tag}:${id}` : id;

/**
 * Post-render rewrite: `pipeline:*` node ids and edge endpoints gain the
 * `run:<tag>:` prefix; `persona:*` stays global (agent identity, not data).
 * attrs are untouched (the run root keeps the raw pipelineId as its name —
 * readable, and the tag is recoverable from the id prefix). Pure: fresh
 * containers, fresh element objects, input never mutated. Invalid tags throw
 * (a colon inside a tag would make the prefix ambiguous for consumers).
 */
export function namespaceRunWrites(
  writes: { nodes: Node[]; edges: Edge[] },
  tag: string
): { nodes: Node[]; edges: Edge[] } {
  assertValidTag(tag);
  return {
    nodes: writes.nodes.map((n) => ({ ...n, id: namespaceId(tag, n.id) })),
    edges: writes.edges.map((e) => ({ ...e, from: namespaceId(tag, e.from), to: namespaceId(tag, e.to) })),
  };
}

function assertValidTag(tag: string): void {
  if (typeof tag !== "string" || tag.length === 0 || !TAG_PATTERN.test(tag)) {
    throw new RangeError(`invalid ledger tag ${JSON.stringify(tag)}: must match ${TAG_PATTERN} (no ":")`);
  }
}

// ── Directory scan (pure filesystem reads; never touches a graph) ────────

export interface ScannedLedgerEntry {
  tag: string;
  tagSource: "version-field" | "filename";
  file: string;
  pipelineState: unknown;
}

/**
 * Scan a directory for `pipeline-state*.json` snapshots. tag = the record's
 * string `version` field when present, else derived from the filename
 * (`pipeline-state-v8.8.1.json` → `v8.8.1`; bare `pipeline-state.json` →
 * `pipeline-state`). Non-JSON / unreadable files and underrivable tags land in
 * `skipped` with a reason — scanning never throws on individual files.
 */
export function scanLedgerDir(dir: string): {
  entries: ScannedLedgerEntry[];
  skipped: Array<{ file: string; reason: string }>;
} {
  const entries: ScannedLedgerEntry[] = [];
  const skipped: Array<{ file: string; reason: string }> = [];
  let names: string[];
  try {
    names = readdirSync(dir).filter((n) => SUPPORTED_SCAN_PATTERN.test(n)).sort();
  } catch (e) {
    return { entries, skipped: [{ file: dir, reason: `directory unreadable: ${(e as Error).message}` }] };
  }
  for (const name of names) {
    const file = join(dir, name);
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      skipped.push({ file, reason: `unreadable or non-JSON: ${(e as Error).message}` });
      continue;
    }
    const version = (raw as { version?: unknown } | null)?.version;
    if (typeof version === "string" && version.length > 0) {
      if (TAG_PATTERN.test(version)) {
        entries.push({ tag: version, tagSource: "version-field", file, pipelineState: raw });
      } else {
        skipped.push({ file, reason: `version field ${JSON.stringify(version)} fails ${TAG_PATTERN}` });
      }
      continue;
    }
    const derived = name.replace(/^pipeline-state-?/, "").replace(/\.json$/, "") || "pipeline-state";
    if (TAG_PATTERN.test(derived)) {
      entries.push({ tag: derived, tagSource: "filename", file, pipelineState: raw });
    } else {
      skipped.push({ file, reason: `filename-derived tag ${JSON.stringify(derived)} fails ${TAG_PATTERN}` });
    }
  }
  return { entries, skipped };
}

// ── Plan/write internals ─────────────────────────────────────────────────

interface PlannedNodeOp {
  kind: "add-node" | "update-node";
  node: Node;
}
interface PlannedWrite {
  ops: Array<PlannedNodeOp | { kind: "add-edge"; edge: Edge }>;
  plannedNodeIds: Set<NodeId>;
}

interface PlanAccumulator {
  /** Existing graph state: the store, overlaid with nodes planned earlier in this batch. */
  store: GraphStore;
  /** Nodes/edges planned by earlier entries of this batch (not yet in the store). */
  batchNodes: Map<NodeId, Node>;
  batchEdgeKeys: Set<string>;
  /** Namespace buckets from one store pass — orphan reporting + listLedgerNamespaces. */
  namespaceBuckets: Map<string, NodeId[]>;
}

function namespaceOfPrefixed(id: NodeId): string | undefined {
  if (!id.startsWith(`${LEDGER_NAMESPACE_PREFIX}:`)) return undefined;
  const rest = id.slice(LEDGER_NAMESPACE_PREFIX.length + 1);
  const sep = rest.indexOf(":");
  return sep === -1 ? undefined : rest.slice(0, sep);
}

function scanNamespaces(store: GraphStore): Map<string, NodeId[]> {
  const buckets = new Map<string, NodeId[]>();
  for (const n of store.nodes()) {
    const ns = namespaceOfPrefixed(n.id);
    if (ns === undefined) continue;
    const bucket = buckets.get(ns);
    if (bucket) bucket.push(n.id);
    else buckets.set(ns, [n.id]);
  }
  return buckets;
}

// Implementation-period correction (v0.14; flagged in the receipt): design
// §1.2 asserted "shallow == deep because values are all primitives" — the
// v0.14 nested slots (lifecycle/acceptanceCost) falsify that premise, and a
// `===` compare would emit a redundant update-node on every re-import. Deep
// value equality restores the mandated idempotency (design §9 D group) and is
// behavior-identical for the pre-v0.14 primitive attrs.
function attrsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => isDeepStrictEqual(a[k], b[k]));
}

/** Gate-doc slug: path separators and colons → `_` (id stays prefix-parseable), capped at GATE_DOC_SLUG_MAX. */
function gateDocSlug(name: string): { slug: string; truncated: boolean } {
  const slug = name.replace(/[/\\:]/g, "_");
  return {
    slug: slug.length > GATE_DOC_SLUG_MAX ? slug.slice(0, GATE_DOC_SLUG_MAX) : slug,
    truncated: slug.length > GATE_DOC_SLUG_MAX,
  };
}

/** v0.15: schema-conforming artifact attrs in fixed key order; invalid slots
 *  are dropped with a warning (plan stage kills foreseeable errors). */
function gateDocAttrs(
  doc: LedgerGateDoc,
  kind: GateDocNodeKind,
  warnings: string[]
): Record<string, unknown> {
  const attrs: Record<string, unknown> = { name: doc.name, kind };
  if (typeof doc.gate === "string" && doc.gate.trim().length > 0) attrs.gate = doc.gate.trim();
  if (doc.verdict !== undefined) {
    if (!(GATE_VERDICTS as readonly string[]).includes(doc.verdict)) {
      warnings.push(`gate doc verdict dropped (out of enum): ${doc.name}`);
    } else if (doc.verdictSource !== "structured" && doc.verdictSource !== "markdown-normalized") {
      warnings.push(`gate doc verdict dropped (missing/invalid verdictSource): ${doc.name}`);
    } else {
      attrs.verdict = doc.verdict;
      attrs.verdictSource = doc.verdictSource;
    }
  } else if (doc.verdictSource !== undefined) {
    warnings.push(`gate doc verdictSource dropped (no verdict): ${doc.name}`);
  }
  if (doc.checkedAt !== undefined) {
    if (Number.isFinite(Date.parse(doc.checkedAt))) attrs.checkedAt = doc.checkedAt;
    else warnings.push(`gate doc checkedAt dropped (unparseable): ${doc.name}`);
  }
  return attrs;
}

interface EntryPlan {
  report: EntryReport;
  ops: PlannedWrite["ops"];
  pipelineId: string;
}

function planEntry(
  entry: LedgerEntry,
  time: string,
  sourcePrefix: string,
  acc: PlanAccumulator,
  seenPairs: Set<string>
): EntryPlan {
  const lookupNode = (id: NodeId): Node | undefined => acc.store.getNode(id) ?? acc.batchNodes.get(id);
  const report: EntryReport = {
    tag: entry.tag,
    pipelineId: "",
    namespace: `${LEDGER_NAMESPACE_PREFIX}:${entry.tag}`,
    status: "error",
    shape: "unknown",
    counts: {
      nodesAdded: 0,
      nodesUpdated: 0,
      nodesSkipped: 0,
      edgesAdded: 0,
      edgesSkipped: 0,
      docsAdded: 0,
      docsSkipped: 0,
    },
    warnings: [],
    errors: [],
    orphans: [],
  };
  const ops: PlannedWrite["ops"] = [];
  const plannedNodeIds = new Set<NodeId>();
  const plannedHashNodes: Array<{ id: NodeId; type: Node["type"]; attrs: Record<string, unknown> }> = [];
  const plannedHashEdges: Array<{ from: NodeId; to: NodeId; predicate: EdgePredicate }> = [];
  const plannedHashDocs: Array<{ id: NodeId; name: string }> = [];

  const fail = (reason: string): EntryPlan => {
    report.errors.push(reason);
    return { report, ops: [], pipelineId: "", };
  };

  // 1. tag validation (colon-free namespace segment)
  if (typeof entry.tag !== "string" || entry.tag.length === 0 || !TAG_PATTERN.test(entry.tag)) {
    return fail(`invalid tag ${JSON.stringify(entry.tag)}: must match ${TAG_PATTERN}`);
  }

  // 2. parse (frozen v0.9 detector set)
  const parsed: RunParseResult = parseDevclawRun(entry.pipelineState);
  report.shape = parsed.shape;
  report.warnings = [...parsed.warnings];
  if (!parsed.ok) {
    return fail(`parse failed: ${parsed.errors.map((e) => e.reason).join("; ") || "unknown parse error"}`);
  }
  report.pipelineId = parsed.pipelineId;

  // 3. batch-wide (tag, pipelineId) uniqueness
  const pairKey = `${entry.tag}\u0001${parsed.pipelineId}`;
  if (seenPairs.has(pairKey)) {
    return fail(`duplicate (tag, pipelineId) pair in batch: ${entry.tag} + ${parsed.pipelineId}`);
  }
  seenPairs.add(pairKey);

  // 4. unknown face → unsupported, no placeholder run root (ruling #7), rawKeys diagnosis
  if (parsed.shape === "unknown") {
    report.status = "unsupported";
    const keys = Object.keys((entry.pipelineState ?? {}) as object).sort();
    report.rawKeys = keys.slice(0, RAW_KEYS_LIMIT);
    return { report, ops: [], pipelineId: parsed.pipelineId };
  }

  // 5. render (frozen v0.9) → namespace rewrite (v0.13 pure pass)
  const source = `${sourcePrefix}:${entry.tag}`;
  const rendered = generateRunWrites(parsed, { time, source });
  const namespaced = namespaceRunWrites(rendered, entry.tag);

  // 6. gate docs → namespaced artifact nodes (v0.15: optional verdict attrs;
  //    duplicate ids dedup with a warning). Verdicts are schema-validated here:
  //    an unlabeled or out-of-enum verdict is dropped with a warning rather
  //    than rolling the whole batch back at the write gate.
  const docNodes: Node[] = [];
  const seenSlugs = new Set<string>();
  for (const doc of entry.gateDocs ?? []) {
    const kind = doc.nodeKind === GATE_EVENT_KIND ? GATE_EVENT_KIND : GATE_DOC_KIND;
    const idSource =
      kind === GATE_EVENT_KIND
        ? doc.eventId !== undefined && doc.eventId.length > 0
          ? doc.eventId
          : doc.name
        : doc.name;
    if (kind === GATE_EVENT_KIND && (doc.eventId === undefined || doc.eventId.length === 0)) {
      report.warnings.push(`gate event without eventId uses its name as id: ${doc.name}`);
    }
    const { slug, truncated } = gateDocSlug(idSource);
    if (truncated) report.warnings.push(`gate doc slug truncated at ${GATE_DOC_SLUG_MAX} chars: ${idSource}`);
    if (seenSlugs.has(slug)) {
      report.warnings.push(`duplicate gate doc name within entry, deduplicated: ${doc.name}`);
      continue;
    }
    seenSlugs.add(slug);
    const id = `${LEDGER_NAMESPACE_PREFIX}:${entry.tag}:artifact:${
      kind === GATE_EVENT_KIND ? GATE_EVENT_KIND : "gate"
    }:${slug}`;
    const provenance: Provenance = {
      actor: RUN_IMPORT_PRINCIPAL,
      action: "import",
      time,
      source: doc.ref ?? source,
    };
    docNodes.push({
      id,
      type: "artifact",
      attrs: gateDocAttrs(doc, kind, report.warnings),
      provenance,
    });
  }

  // 7. structural diff against the store (and earlier batch entries) — decide ops
  //    Two passes: decide everything first, then commit to the batch bookkeeping,
  //    so a type clash marks the whole entry as error with zero partial planning.
  const resolved: Array<{
    op: PlannedNodeOp | { kind: "add-edge"; edge: Edge };
    isDoc: boolean;
    gateEdge?: boolean;
  }> = [];
  const allPlanned = [...namespaced.nodes, ...docNodes];
  const isDoc = new Map<NodeId, boolean>(docNodes.map((d) => [d.id, true]));

  for (const node of allPlanned) {
    const existing = lookupNode(node.id);
    if (existing === undefined) {
      resolved.push({ op: { kind: "add-node", node }, isDoc: isDoc.get(node.id) === true });
      continue;
    }
    if (existing.type !== node.type) {
      return fail(`node id already exists with a different type: ${node.id} (store: ${existing.type}, planned: ${node.type})`);
    }
    if (attrsEqual(existing.attrs, node.attrs)) {
      if (isDoc.get(node.id) === true) report.counts.docsSkipped += 1;
      else report.counts.nodesSkipped += 1;
      plannedNodeIds.add(node.id);
      continue;
    }
    resolved.push({
      op: { kind: "update-node", node: { ...node, attrs: node.attrs } },
      isDoc: isDoc.get(node.id) === true,
    });
  }

  for (const edge of namespaced.edges) {
    const key = edgeKey(edge.from, edge.to, edge.predicate);
    if (acc.batchEdgeKeys.has(key) || acc.store.getEdge(edge.from, edge.to, edge.predicate) !== undefined) {
      report.counts.edgesSkipped += 1;
      continue;
    }
    resolved.push({ op: { kind: "add-edge", edge }, isDoc: false });
  }

  // 7b. v0.15 (ADR-004): one `gated-by` edge per planned gate artifact:
  //     run root → gate artifact. Only successful parses reach here, so the
  //     run root is always planned in this entry.
  const runRootId = `${LEDGER_NAMESPACE_PREFIX}:${entry.tag}:pipeline:${parsed.pipelineId}`;
  for (const docNode of docNodes) {
    const edge: Edge = {
      from: runRootId,
      to: docNode.id,
      predicate: "gated-by",
      status: "active",
      provenance: docNode.provenance,
    };
    const key = edgeKey(edge.from, edge.to, edge.predicate);
    if (acc.batchEdgeKeys.has(key) || acc.store.getEdge(edge.from, edge.to, edge.predicate) !== undefined) {
      report.counts.gateEdgesSkipped = (report.counts.gateEdgesSkipped ?? 0) + 1;
      continue;
    }
    resolved.push({ op: { kind: "add-edge", edge }, isDoc: false, gateEdge: true });
  }

  // commit the plan to batch bookkeeping
  for (const { op, isDoc: doc, gateEdge } of resolved) {
    if (op.kind === "add-node") {
      acc.batchNodes.set(op.node.id, op.node);
      plannedNodeIds.add(op.node.id);
      if (doc) {
        report.counts.docsAdded += 1;
        plannedHashDocs.push({ id: op.node.id, name: String(op.node.attrs.name) });
      } else {
        report.counts.nodesAdded += 1;
        plannedHashNodes.push({ id: op.node.id, type: op.node.type, attrs: op.node.attrs });
      }
    } else if (op.kind === "update-node") {
      acc.batchNodes.set(op.node.id, op.node);
      plannedNodeIds.add(op.node.id);
      if (doc) report.counts.docsAdded += 1;
      else report.counts.nodesUpdated += 1;
      plannedHashNodes.push({ id: op.node.id, type: op.node.type, attrs: op.node.attrs });
    } else if (op.kind === "add-edge") {
      acc.batchEdgeKeys.add(edgeKey(op.edge.from, op.edge.to, op.edge.predicate));
      if (gateEdge === true) report.counts.gateEdgesAdded = (report.counts.gateEdgesAdded ?? 0) + 1;
      else report.counts.edgesAdded += 1;
      plannedHashEdges.push({ from: op.edge.from, to: op.edge.to, predicate: op.edge.predicate });
    }
    ops.push(op);
  }

  // persona nodes referenced by earlier batch entries may already be planned;
  // edges pointing at them are still distinct (namespaced from-endpoints).

  // orphans: in-namespace store nodes absent from this render (reported, never deleted)
  const bucket = acc.namespaceBuckets.get(entry.tag) ?? [];
  report.orphans = bucket.filter((id) => !plannedNodeIds.has(id)).sort();

  // contentHash: report-level fingerprint over the graph-visible projection
  if (ops.length > 0 || plannedNodeIds.size > 0) {
    const projection = {
      tag: entry.tag,
      pipelineId: parsed.pipelineId,
      shape: parsed.shape,
      nodes: plannedHashNodes,
      edges: plannedHashEdges,
      docs: plannedHashDocs,
    };
    report.contentHash = { alg: "sha256", value: createHash("sha256").update(JSON.stringify(projection)).digest("hex") };
  }

  report.status = ops.length > 0 ? "imported" : "unchanged";
  return { report, ops, pipelineId: parsed.pipelineId };
}

/**
 * Batch import: parse → render (frozen v0.9) → namespace rewrite → structural
 * diff → single governed transaction. Per-entry failures (bad tag, parse error,
 * unknown face, duplicate (tag, pipelineId), node-id type clash) land in the
 * report and never block the rest of the batch; a write-stage rejection is an
 * environment fault and rolls the whole batch back (single-tx atomicity,
 * ruling #5). dryRun runs the plan only: no tx, no gate call, no writes.
 */
export function importRunLedger(
  store: GraphStore,
  gate: GovernedWriteGate,
  entries: readonly LedgerEntry[],
  opts?: ImportRunLedgerOptions
): LedgerImportReport {
  const dryRun = opts?.dryRun === true;
  const time = opts?.time ?? new Date().toISOString();
  const sourcePrefix = opts?.sourcePrefix ?? DEFAULT_SOURCE_PREFIX;
  const tagSequence = opts?.tagSequence ?? [];

  const acc: PlanAccumulator = {
    store,
    batchNodes: new Map(),
    batchEdgeKeys: new Set(),
    namespaceBuckets: scanNamespaces(store),
  };
  const seenPairs = new Set<string>();
  const plans: EntryPlan[] = entries.map((entry) => planEntry(entry, time, sourcePrefix, acc, seenPairs));

  // cross-run edges: nearest importable predecessor on the caller's tagSequence
  const rootIdByTag = new Map<string, string>();
  for (const plan of plans) {
    if (plan.report.status === "error" || plan.report.status === "unsupported") continue;
    rootIdByTag.set(plan.report.tag, `${LEDGER_NAMESPACE_PREFIX}:${plan.report.tag}:pipeline:${plan.pipelineId}`);
  }
  const crossRunEdges: LedgerImportReport["crossRunEdges"] = [];
  const crossRunOps: Array<{ edge: Edge; newTag: string }> = [];
  for (let i = 1; i < tagSequence.length; i++) {
    const newTag = tagSequence[i];
    if (!rootIdByTag.has(newTag)) continue;
    let j = i - 1;
    while (j >= 0 && !rootIdByTag.has(tagSequence[j])) j--;
    if (j < 0) continue;
    const oldTag = tagSequence[j];
    const from = rootIdByTag.get(newTag)!;
    const to = rootIdByTag.get(oldTag)!;
    const key = edgeKey(from, to, "depends-on");
    const provenance: Provenance = {
      actor: RUN_IMPORT_PRINCIPAL,
      action: "import",
      time,
      source: `${sourcePrefix}:${newTag}`,
    };
    const edge: Edge = { from, to, predicate: "depends-on", status: "active", provenance };
    const exists = store.getEdge(from, to, "depends-on") !== undefined || acc.batchEdgeKeys.has(key);
    const skippedBridged = i - j - 1;
    crossRunEdges.push({
      from,
      to,
      predicate: "depends-on",
      added: !exists,
      ...(skippedBridged > 0
        ? { note: `bridged ${skippedBridged} missing tag(s): ${tagSequence.slice(j + 1, i).join(", ")}` }
        : {}),
    });
    if (!exists) {
      crossRunOps.push({ edge, newTag });
      acc.batchEdgeKeys.add(key);
    }
  }

  // cross-run edges ride the newer (from-end) entry's counts
  const edgesAddedByTag = new Map<string, number>();
  for (const { newTag } of crossRunOps) {
    edgesAddedByTag.set(newTag, (edgesAddedByTag.get(newTag) ?? 0) + 1);
  }
  for (const plan of plans) {
    const extra = edgesAddedByTag.get(plan.report.tag) ?? 0;
    if (extra === 0) continue;
    plan.report.counts.edgesAdded += extra;
    if (plan.report.status === "unchanged") plan.report.status = "imported";
  }

  // WRITE stage: single governed transaction, only when there is something to write
  let opsIssued = 0;
  if (!dryRun) {
    const totalOps = plans.reduce((n, p) => n + p.ops.length, 0) + crossRunOps.length;
    if (totalOps > 0) {
      try {
        const guard = gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
        for (const plan of plans) {
          for (const op of plan.ops) {
            if (op.kind === "add-node") guard.addNode(op.node);
            else if (op.kind === "update-node") guard.updateNode(op.node.id, { attrs: op.node.attrs });
            else if (op.kind === "add-edge") guard.addEdge(op.edge);
          }
        }
        for (const { edge } of crossRunOps) guard.addEdge(edge);
        guard.commit();
        opsIssued = totalOps;
      } catch (e) {
        // gate violations already rolled the tx back; surface a pointing error for
        // the one failure mode callers can fix in config (missing v0.13 update-node rule)
        if (e instanceof GraphWriteError && e.violations.some((v) => v.stage === "permission")) {
          throw new Error(
            `ledger import rejected at the permission stage — the gate's checker must include ` +
              `runImportPermissionRules() (v0.13 adds the update-node allow rule). Original: ${e.message}`,
            { cause: e }
          );
        }
        throw e;
      }
    }
  }

  // report statuses (dryRun marks would-write entries "planned")
  const reportEntries = plans.map((p) => {
    const r = p.report;
    if (dryRun && (r.status === "imported" || r.status === "unchanged")) {
      r.status = p.ops.length > 0 ? "planned" : "unchanged";
    }
    return r;
  });

  const sum = (pick: (r: EntryReport) => number): number =>
    reportEntries.reduce((n, r) => n + pick(r), 0);
  const statusCount = (s: EntryStatus): number => reportEntries.filter((r) => r.status === s).length;
  const gateEdgesAdded = sum((r) => r.counts.gateEdgesAdded ?? 0);
  const hadGate = reportEntries.some(
    (r) => r.counts.gateEdgesAdded !== undefined || r.counts.gateEdgesSkipped !== undefined
  );

  return {
    dryRun,
    time,
    entries: reportEntries,
    crossRunEdges,
    totals: {
      entries: reportEntries.length,
      imported: statusCount("imported"),
      unchanged: statusCount("unchanged"),
      unsupported: statusCount("unsupported"),
      errors: statusCount("error"),
      nodesAdded: sum((r) => r.counts.nodesAdded),
      nodesUpdated: sum((r) => r.counts.nodesUpdated),
      edgesAdded: sum((r) => r.counts.edgesAdded),
      docsAdded: sum((r) => r.counts.docsAdded),
      ...(hadGate ? { gateEdgesAdded } : {}),
      opsIssued,
    },
  };
}

// ── Directory convenience entry ──────────────────────────────────────────

export function importRunLedgerFromDir(
  store: GraphStore,
  gate: GovernedWriteGate,
  dir: string,
  opts?: ImportRunLedgerOptions
): LedgerImportReport & { skipped: Array<{ file: string; reason: string }> } {
  const { entries, skipped } = scanLedgerDir(dir);
  const report = importRunLedger(
    store,
    gate,
    entries.map((e) => ({ tag: e.tag, pipelineState: e.pipelineState })),
    opts
  );
  return { ...report, skipped };
}

// ── Namespace directory (read-only convenience) ──────────────────────────

export interface LedgerNamespaceInfo {
  namespace: string;
  tag: string;
  nodeCount: number;
  rootIds: NodeId[];
}

/** Prefix scan over the store: per-`run:<tag>:` node count and run roots. */
export function listLedgerNamespaces(store: GraphStore): LedgerNamespaceInfo[] {
  const buckets = scanNamespaces(store);
  const out: LedgerNamespaceInfo[] = [];
  for (const [tag, ids] of buckets) {
    const rootRe = new RegExp(`^${LEDGER_NAMESPACE_PREFIX}:${tag}:pipeline:[^:]+$`);
    out.push({
      namespace: `${LEDGER_NAMESPACE_PREFIX}:${tag}`,
      tag,
      nodeCount: ids.length,
      rootIds: ids.filter((id) => rootRe.test(id)).sort(),
    });
  }
  return out.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
}

// ── Permission rules ─────────────────────────────────────────────────────
// The v0.13 update-node allow rule lives in runImportPermissionRules()
// (run_import.ts, additive per design §4.1) so single-run and batch imports
// share one allow-list. This module adds no rules of its own.
