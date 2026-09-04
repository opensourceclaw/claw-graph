// claw-graph v0.8.0 — evidence trace: single-entity who/when/what with provenance + audit
//
// Division of labor (design D3): provenance = birth certificate (resident
// creation/import identity — updates never rewrite it, E5); audit = full
// write history (incl. update before/after pre/post images). traceEvidence
// answers both for one structured target; pure read, found:false never
// throws. A GraphStore carries no audit channel, so the audit read source is
// injected via TraceOptions.audit (the plugin layer injects its runtime
// store; without it includeAudit degrades to absent audit).
//
// Licensed under the Apache License, Version 2.0

import { EDGE_PREDICATES } from "./model";
import type { Edge, EdgePredicate, Node, NodeId, Provenance } from "./model";
import type { AuditEntry, AuditStore } from "./audit";
import type { GraphStore } from "./store";

// ── Target + options ─────────────────────────────────────────────────────

/** Structured evidence target (design D1): no colon-joined string parsing — ids embed colons. */
export type EvidenceTarget = { node: NodeId } | { edge: { from: NodeId; to: NodeId; predicate: EdgePredicate } };

export interface TraceOptions {
  /** Include the entity's full audit history (readAudit({entity}) — seq ascending, before/after kept). Default false. */
  includeAudit?: boolean;
  /** Audit read limit. Default passes through to the AuditStore default (1000). */
  auditLimit?: number;
  /** Token budget; rough estimate chars/4 per line (same as subgraph rendering). Default unbounded. */
  maxTokens?: number;
  /** Audit read source — a GraphStore carries no audit channel; inject the gate's AuditStore. */
  audit?: AuditStore;
}

/** Render input for serializeEvidenceText — the evidence minus its derived text/truncated. */
export interface EvidenceRenderInput {
  /** subjectOf display form: "node:x" / "edge:a:b:pred" — same shape as audit.entity. */
  target: string;
  kind: "node" | "edge";
  found: boolean;
  /** found:false — why (no such node / no such edge / dangling endpoint / unregistered predicate). */
  reason?: string;
  /** Birth certificate: resident creation/import identity (updates never rewrite it). */
  provenance?: Provenance;
  /** Current entity (attrs/status/confidence + identity). */
  entity?: Node | Edge;
  /** includeAudit: full write history from readAudit({entity}), seq ascending. */
  audit?: AuditEntry[];
}

export interface EntityEvidence extends EvidenceRenderInput {
  /** D5 narrative: entity line, then audit lines in seq order (maxTokens-truncated). */
  text: string;
  truncated: boolean;
}

// ── Pure text renderer (deterministic line order; maxTokens chars/4 budget) ──

/**
 * Deterministic narrative render (design D5): entity line first (created-by),
 * then audit lines in seq ascending order. Token budget mirrors subgraph
 * renderLines: chars/4 per line, truncation keeps earlier lines, `truncated`
 * flags the cutoff. English — the LLM/downstream face, family convention.
 */
export function serializeEvidenceText(
  input: EvidenceRenderInput,
  opts?: { maxTokens?: number }
): { text: string; truncated: boolean } {
  const lines: string[] = [];
  let chars = 0;
  let truncated = false;

  const push = (line: string): void => {
    const projected = Math.ceil((chars + line.length + 1) / 4);
    if (opts?.maxTokens !== undefined && projected > opts.maxTokens) {
      truncated = true;
      return;
    }
    lines.push(line);
    chars += line.length + 1;
  };

  if (!input.found) {
    push(`target ${input.target} not found (${input.reason ?? "unknown reason"})`);
    return { text: lines.join("\n"), truncated };
  }
  const entity = input.entity;
  if (entity) {
    const p = entity.provenance;
    const source = p.source !== undefined ? ` (source: ${p.source})` : "";
    if (input.kind === "node") {
      const n = entity as Node;
      push(`node ${n.id} (${n.type}) created by ${p.actor} [${p.action}] at ${p.time}${source}`);
    } else {
      const e = entity as Edge;
      push(`edge ${e.from} -${e.predicate}-> ${e.to} created by ${p.actor} [${p.action}] at ${p.time}${source}`);
    }
  }
  for (const entry of input.audit ?? []) {
    const before = entry.before !== undefined ? ` before ${JSON.stringify(entry.before)}` : "";
    const after = entry.after !== undefined ? ` after ${JSON.stringify(entry.after)}` : "";
    push(`#${entry.seq} ${entry.time} ${entry.principal} ${entry.action} ${entry.entity}${before}${after}`);
  }
  return { text: lines.join("\n"), truncated };
}

// ── traceEvidence (pure read; found:false never throws) ─────────────────

export function traceEvidence(g: GraphStore, target: EvidenceTarget, opts?: TraceOptions): EntityEvidence {
  const subject = subjectOfTarget(target);
  if ("node" in target) {
    const node = g.getNode(target.node);
    if (!node) {
      return done({ target: subject, kind: "node", found: false, reason: "no such node in graph" }, opts);
    }
    return done({ target: subject, kind: "node", found: true, provenance: node.provenance, entity: node }, opts, subject);
  }

  const { from, to, predicate } = target.edge;
  if (!isEdgePredicateValue(predicate)) {
    return done({ target: subject, kind: "edge", found: false, reason: `unregistered predicate "${predicate}"` }, opts);
  }
  const edge = g.getEdge(from, to, predicate);
  if (!edge) {
    return done({ target: subject, kind: "edge", found: false, reason: "no such edge in graph" }, opts);
  }
  // Edge exists but an endpoint node is missing (store-level corruption —
  // the gate prevents it, raw store writes can leave it): untrustworthy entity.
  const missing = [from, to].filter((id) => g.getNode(id) === undefined);
  if (missing.length > 0) {
    const who = missing.map((id) => `node "${id}" missing`).join(", ");
    return done({ target: subject, kind: "edge", found: false, reason: `dangling endpoint(s): ${who}` }, opts);
  }
  return done({ target: subject, kind: "edge", found: true, provenance: edge.provenance, entity: edge }, opts, subject);
}

function done(input: EvidenceRenderInput, opts?: TraceOptions, entity?: string): EntityEvidence {
  // Audit query first: the narrative render consumes the resolved history.
  const withAudit =
    entity !== undefined && opts?.includeAudit === true && opts.audit
      ? { ...input, audit: opts.audit.readAudit({ entity, ...(opts.auditLimit !== undefined ? { limit: opts.auditLimit } : {}) }) }
      : input;
  const render = serializeEvidenceText(withAudit, opts?.maxTokens !== undefined ? { maxTokens: opts.maxTokens } : undefined);
  return { ...withAudit, ...render };
}

/** Display form matching audit.entity (subjectOf shape) — never parsed back. */
function subjectOfTarget(target: EvidenceTarget): string {
  return "node" in target ? `node:${target.node}` : `edge:${target.edge.from}:${target.edge.to}:${target.edge.predicate}`;
}

function isEdgePredicateValue(p: unknown): p is EdgePredicate {
  return typeof p === "string" && (EDGE_PREDICATES as readonly string[]).includes(p);
}
