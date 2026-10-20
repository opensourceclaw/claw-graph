// claw-graph v0.1.0 — Graph core model: Node/Edge ADT, typed predicate registry, TypeBox schema validation
//
// Single underlying graph shared by all three views (task / coordination / state):
// a view is a predicate-family query facet, not a storage partition (charter §3.1).
//
// Licensed under the Apache License, Version 2.0

import { Type } from "@sinclair/typebox";
import { Check } from "@sinclair/typebox/value";
import type { TObject } from "@sinclair/typebox";

// ── Core ADT ─────────────────────────────────────────────────────────────

export type NodeId = string;

/** Who/when/why an element was written — edge-level citation base. */
export interface Provenance {
  actor: string; // writing principal, e.g. "agent:jarvis" / "role:ArchitectAgent"
  action: string; // writing action, e.g. "add" / "derive" / "import"
  time: string; // ISO-8601
  source?: string; // reference: commit hash / doc id / tool call id
}

export const NODE_TYPES = ["task", "agent", "artifact"] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export interface Node<T extends NodeType = NodeType> {
  id: NodeId;
  type: T;
  attrs: Record<string, unknown>; // validated against the per-type TypeBox schema
  provenance: Provenance;
}

export type EdgeStatus = "active" | "archived";

/**
 * Typed predicates for all three views. Extending the graph = adding a
 * literal here plus an entry in PREDICATE_DEFS (source-level registry).
 */
export const EDGE_PREDICATES = [
  // task-view
  "depends-on",
  "parents",
  "parallel-to",
  // coordination-view
  "assigned-to",
  "delegates",
  "supervises",
  "verifies",
  "reports-to",
  "has-capability",
  "can-access",
  // state/lineage-view
  "produces",
  "derived-from",
  "evidenced-by",
  "recovery-frontier",
  // v0.15 (ADR-004): run root → gate artifact; subject-first like assigned-to.
  "gated-by",
] as const;
export type EdgePredicate = (typeof EDGE_PREDICATES)[number];

export interface Edge {
  from: NodeId;
  to: NodeId;
  predicate: EdgePredicate;
  status: EdgeStatus; // "archived" = soft retraction, evidence chain preserved
  provenance: Provenance;
  confidence?: number; // 0..1, evidence strength
}

/** Unique edge key within one graph: (from, to, predicate). */
export function edgeKey(from: NodeId, to: NodeId, predicate: EdgePredicate): string {
  return `${from}\u0001${to}\u0001${predicate}`;
}

// ── Node type schemas (TypeBox, schema-driven — no typeless graphs) ─────

/**
 * Host-writeback slot shapes (v0.14, ADR-003): host-owned data — graph stores
 * it, never interprets it. Mirrors the producer contracts verbatim: devclaw
 * rc.3 ledger face (cost fields nullable — null = no real source, never 0)
 * and claw-mem 7.8.0 CardLifecycleStats (counts + attribution, no null). The
 * rc.1 design §5 literals were corrected to these measured shapes at
 * design-review (2026-09-19): the shape source means "must not mismatch the
 * producers", not "copy a falsified field type".
 */
export interface TaskLifecycleStats {
  stableRuns?: number;
  backwardRetention?: number;
  pathAttribution?: string;
}

export interface TaskAcceptanceCost {
  tokens?: number | null;
  wallClockMs?: number | null;
}

/** v0.15 (ADR-004): closed gate verdict set. */
export const GATE_VERDICTS = ["passed", "failed", "blocked", "pending"] as const;
export type GateVerdict = (typeof GATE_VERDICTS)[number];

/** v0.15 (ADR-004): where the verdict came from. */
export type GateVerdictSource = "structured" | "markdown-normalized";

const nonNegative = Type.Number({ minimum: 0 });
const GateVerdictSchema = Type.Union([
  Type.Literal("passed"),
  Type.Literal("failed"),
  Type.Literal("blocked"),
  Type.Literal("pending"),
]);
const GateVerdictSourceSchema = Type.Union([
  Type.Literal("structured"),
  Type.Literal("markdown-normalized"),
]);
const TaskLifecycleStatsSchema = Type.Object(
  {
    stableRuns: Type.Optional(nonNegative),
    backwardRetention: Type.Optional(nonNegative),
    pathAttribution: Type.Optional(Type.String()),
  },
  { additionalProperties: false }
);
const TaskAcceptanceCostSchema = Type.Object(
  {
    tokens: Type.Optional(Type.Union([nonNegative, Type.Null()])),
    wallClockMs: Type.Optional(Type.Union([nonNegative, Type.Null()])),
  },
  { additionalProperties: false }
);

/**
 * Per-type attrs schema. Strict (additionalProperties: false) so stray
 * fields are rejected: a node's shape is fully determined by its type.
 * v0.14: `lifecycle` / `acceptanceCost` are registered optional slots
 * (closure maintained — unknown keys, nested included, are still rejected).
 */
export const NodeTypeSchemas = {
  task: Type.Object(
    {
      name: Type.String(),
      status: Type.Optional(Type.String()),
      lifecycle: Type.Optional(TaskLifecycleStatsSchema),
      acceptanceCost: Type.Optional(TaskAcceptanceCostSchema),
    },
    { additionalProperties: false }
  ),
  agent: Type.Object(
    {
      name: Type.String(),
      role: Type.Optional(Type.String()),
    },
    { additionalProperties: false }
  ),
  artifact: Type.Object(
    {
      name: Type.String(),
      kind: Type.Optional(Type.String()),
      // v0.15 (ADR-004): gate verdict slots. Absent = no reliable verdict
      // (never fabricated); see adr-004 for the source hierarchy.
      gate: Type.Optional(Type.String()),
      verdict: Type.Optional(GateVerdictSchema),
      verdictSource: Type.Optional(GateVerdictSourceSchema),
      checkedAt: Type.Optional(Type.String()),
    },
    { additionalProperties: false }
  ),
} as const satisfies Record<NodeType, TObject>;

// ── Predicate registry ───────────────────────────────────────────────────

export type ViewName = "task" | "coordination" | "state";

export interface PredicateDef {
  /** Allowed from-node types; empty = any. */
  domainTypes: NodeType[];
  /** Allowed to-node types; empty = any. */
  rangeTypes: NodeType[];
  /** Inverse predicate (e.g. reports-to ⇄ supervises). Never materialized; queries traverse inEdges/outEdges. */
  inverse?: EdgePredicate;
  /** Symmetric predicate: query both directions as one edge. */
  symmetric?: boolean;
  view: ViewName;
}

export const PREDICATE_DEFS: Record<EdgePredicate, PredicateDef> = {
  // task-view
  "depends-on": { domainTypes: ["task"], rangeTypes: ["task"], view: "task" },
  parents: { domainTypes: ["task"], rangeTypes: ["task"], view: "task" }, // from parent → to child
  "parallel-to": { domainTypes: ["task"], rangeTypes: ["task"], symmetric: true, view: "task" },
  // coordination-view
  "assigned-to": { domainTypes: ["task"], rangeTypes: ["agent"], view: "coordination" },
  delegates: { domainTypes: ["agent"], rangeTypes: ["agent"], view: "coordination" },
  supervises: { domainTypes: ["agent"], rangeTypes: ["agent"], inverse: "reports-to", view: "coordination" },
  verifies: { domainTypes: ["agent"], rangeTypes: ["artifact"], view: "coordination" },
  "reports-to": { domainTypes: ["agent"], rangeTypes: ["agent"], inverse: "supervises", view: "coordination" },
  "has-capability": { domainTypes: ["agent"], rangeTypes: [], view: "coordination" }, // range left open; modeled later
  "can-access": { domainTypes: ["agent"], rangeTypes: ["artifact"], view: "coordination" },
  // state/lineage-view
  produces: { domainTypes: ["agent"], rangeTypes: ["artifact"], view: "state" },
  "derived-from": { domainTypes: ["artifact"], rangeTypes: ["artifact"], view: "state" },
  "evidenced-by": { domainTypes: ["artifact"], rangeTypes: ["artifact"], view: "state" },
  "recovery-frontier": { domainTypes: ["artifact"], rangeTypes: ["artifact"], view: "state" }, // reserved
  // v0.15 (ADR-004): a run root is gated by a gate artifact. Direction is
  // subject-first (run → gate); queries traverse inEdges for gate → runs.
  "gated-by": { domainTypes: ["task"], rangeTypes: ["artifact"], view: "state" },
};

/** Per-view predicate families, derived from PREDICATE_DEFS (single source of truth). */
export const VIEWS: Record<ViewName, EdgePredicate[]> = {
  task: EDGE_PREDICATES.filter((p) => PREDICATE_DEFS[p].view === "task"),
  coordination: EDGE_PREDICATES.filter((p) => PREDICATE_DEFS[p].view === "coordination"),
  state: EDGE_PREDICATES.filter((p) => PREDICATE_DEFS[p].view === "state"),
};

export function viewOf(predicate: EdgePredicate): ViewName {
  return PREDICATE_DEFS[predicate].view;
}

// ── Validation ───────────────────────────────────────────────────────────

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

function isNodeType(t: unknown): t is NodeType {
  return typeof t === "string" && (NODE_TYPES as readonly string[]).includes(t);
}

function isEdgePredicate(p: unknown): p is EdgePredicate {
  return typeof p === "string" && (EDGE_PREDICATES as readonly string[]).includes(p);
}

export function validateNode(node: Node): ValidationResult {
  const errors: string[] = [];
  if (!node || typeof node !== "object") {
    return { valid: false, errors: ["node must be an object"] };
  }
  if (typeof node.id !== "string" || node.id.length === 0) {
    errors.push("node.id must be a non-empty string");
  }
  if (!isNodeType(node.type)) {
    errors.push(`unregistered node type "${String(node.type)}" (registered: ${NODE_TYPES.join(", ")})`);
  } else if (!Check(NodeTypeSchemas[node.type], node.attrs ?? {})) {
    errors.push(`node attrs do not match schema for type "${node.type}"`);
  }
  if (!node.provenance || typeof node.provenance.actor !== "string" || node.provenance.actor.length === 0) {
    errors.push("provenance.actor must be a non-empty string");
  }
  if (typeof node.provenance?.time !== "string" || node.provenance.time.length === 0) {
    errors.push("provenance.time must be a non-empty ISO-8601 string");
  }
  return { valid: errors.length === 0, errors };
}

export interface EdgeValidationContext {
  /** Resolve a node id to its type; used to check domain/range + dangling references. */
  resolveNodeType?: (id: NodeId) => NodeType | undefined;
}

export function validateEdge(edge: Edge, ctx?: EdgeValidationContext): ValidationResult {
  const errors: string[] = [];
  if (!edge || typeof edge !== "object") {
    return { valid: false, errors: ["edge must be an object"] };
  }
  if (typeof edge.from !== "string" || edge.from.length === 0) {
    errors.push("edge.from must be a non-empty string");
  }
  if (typeof edge.to !== "string" || edge.to.length === 0) {
    errors.push("edge.to must be a non-empty string");
  }
  if (!isEdgePredicate(edge.predicate)) {
    errors.push(`unregistered predicate "${String(edge.predicate)}" (registered: ${EDGE_PREDICATES.join(", ")})`);
  }
  if (edge.status !== "active" && edge.status !== "archived") {
    errors.push(`edge.status must be "active" | "archived", got "${String(edge.status)}"`);
  }
  if (typeof edge.provenance?.actor !== "string" || edge.provenance.actor.length === 0) {
    errors.push("provenance.actor must be a non-empty string");
  }
  if (typeof edge.provenance?.time !== "string" || edge.provenance.time.length === 0) {
    errors.push("provenance.time must be a non-empty ISO-8601 string");
  }
  if (typeof edge.confidence === "number" && (edge.confidence < 0 || edge.confidence > 1)) {
    errors.push("edge.confidence must be within [0, 1]");
  }

  if (isEdgePredicate(edge.predicate) && ctx?.resolveNodeType) {
    const def = PREDICATE_DEFS[edge.predicate];
    const fromType = ctx.resolveNodeType(edge.from);
    const toType = ctx.resolveNodeType(edge.to);
    if (!fromType) {
      errors.push(`edge.from "${edge.from}" does not exist in graph (dangling reference)`);
    } else if (def.domainTypes.length > 0 && !def.domainTypes.includes(fromType)) {
      errors.push(`edge.from "${edge.from}" is type "${fromType}", not allowed for predicate "${edge.predicate}" (domain: ${def.domainTypes.join(", ")})`);
    }
    if (!toType) {
      errors.push(`edge.to "${edge.to}" does not exist in graph (dangling reference)`);
    } else if (def.rangeTypes.length > 0 && !def.rangeTypes.includes(toType)) {
      errors.push(`edge.to "${edge.to}" is type "${toType}", not allowed for predicate "${edge.predicate}" (range: ${def.rangeTypes.join(", ")})`);
    }
  }

  return { valid: errors.length === 0, errors };
}
