// claw-graph v0.1.0 — Serialized subgraph query: center ± hops → triple text (Anthropic serialize_subgraph-style)
//
// v0.5: querySubgraphs (multi-center) added on top of the same pipeline —
// each center runs its own undirected BFS (hop attribution stays per-center);
// shared edges across centers are kept (context for multi-entity queries) and
// reported via uniqueEdgesTraversed (union) vs totalEdgesTraversed (sum).
// The export subgraph keeps only edges whose both endpoints sit within the
// BFS radius. Output ordering is deterministic (hop, subject, predicate,
// object) so LLM/downstream consumers can rely on stable text.
//
// Licensed under the Apache License, Version 2.0

import { VIEWS } from "./model";
import type { Edge, EdgePredicate, NodeId, Provenance, ViewName } from "./model";
import type { GraphStore } from "./store";

export interface Triple {
  subject: NodeId;
  predicate: EdgePredicate;
  object: NodeId;
  /** BFS layer at which the edge first appears (min of both endpoints). */
  hop: number;
  /** v0.8 (gated): the source edge's provenance when includeProvenance is on. */
  provenance?: Provenance;
}

export interface SubgraphQuery {
  center: NodeId;
  /** BFS radius (undirected). Default 1; hops of 0 or below are treated as 1. */
  hops?: number;
  /** Edge-type filter. Takes precedence over `view` when both are given. */
  predicates?: EdgePredicate[];
  /** Convenience filter: all predicates of one view family. */
  view?: ViewName;
  /** Token budget; rough estimate chars/4 per line. Truncation keeps nearer hops. */
  maxTokens?: number;
  includeArchived?: boolean; // default false
  /** v0.8 (default false): attach each triple's source-edge provenance. */
  includeProvenance?: boolean;
}

export interface SubgraphResult {
  triples: Triple[];
  text: string; // "(subject, predicate, object)" per line
  truncated: boolean;
  edgesTraversed: number;
}

// ── v0.5: multi-center subgraph set ──────────────────────────────────────

export interface SubgraphSetQuery {
  /** Query order = output order; duplicates are deduped keeping first position. */
  centers: NodeId[];
  hops?: number;
  predicates?: EdgePredicate[];
  view?: ViewName;
  /** Global budget across the concatenated per-center text (chars/4 estimate). */
  maxTokens?: number;
  includeArchived?: boolean; // default false
  /** v0.8 (default false): attach each triple's source-edge provenance. */
  includeProvenance?: boolean;
}

export interface PerCenterSubgraph {
  center: NodeId;
  triples: Triple[]; // full (untruncated); text is the budgeted render
  text: string;
  truncated: boolean;
  edgesTraversed: number; // candidate edges (incl. archived) around this center
}

export interface SubgraphSetResult {
  subgraphs: PerCenterSubgraph[];
  truncated: boolean;
  /** Union of per-center candidate edge keys — shared edges counted once. */
  uniqueEdgesTraversed: number;
  /** Sum over centers (shared edges counted per center) — diff = overlap. */
  totalEdgesTraversed: number;
}

// ── Shared pipeline internals (single-center render + multi-center set) ──

function adjacentEdges(g: GraphStore, id: NodeId): Edge[] {
  return [...g.outEdges(id), ...g.inEdges(id)];
}

function edgeKeyOf(e: Edge): string {
  return `${e.from}\u0001${e.to}\u0001${e.predicate}`;
}

/** Stage 1: undirected BFS from center, node → hop layer. */
function bfsHopMap(g: GraphStore, center: NodeId, hops: number): Map<NodeId, number> {
  const hopByNode = new Map<NodeId, number>([[center, 0]]);
  let frontier: NodeId[] = [center];
  for (let h = 1; h <= hops; h++) {
    const next: NodeId[] = [];
    for (const n of frontier) {
      for (const e of adjacentEdges(g, n)) {
        const other = e.from === n ? e.to : e.from;
        if (!hopByNode.has(other)) {
          hopByNode.set(other, h);
          next.push(other);
        }
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return hopByNode;
}

/** Stage 2: candidate edges with dedup keys (keys.size = edges traversed). */
function collectCandidates(
  g: GraphStore,
  hopByNode: Map<NodeId, number>
): { edges: Edge[]; keys: Set<string> } {
  const seen = new Set<string>();
  const candidates: Edge[] = [];
  for (const n of hopByNode.keys()) {
    for (const e of adjacentEdges(g, n)) {
      const key = edgeKeyOf(e);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push(e);
    }
  }
  return { edges: candidates, keys: seen };
}

/** Filter to the export-subgraph rule (both endpoints in radius) and sort. */
function filterTriples(
  edges: Edge[],
  hopByNode: Map<NodeId, number>,
  includeArchived: boolean,
  allowedPredicates?: EdgePredicate[],
  includeProvenance?: boolean
): Triple[] {
  return edges
    .filter((e) => includeArchived || e.status === "active")
    .filter((e) => (allowedPredicates ? allowedPredicates.includes(e.predicate) : true))
    .filter((e) => hopByNode.has(e.from) && hopByNode.has(e.to))
    .map((e) => {
      const hop = Math.min(hopByNode.get(e.from)!, hopByNode.get(e.to)!);
      return {
        subject: e.from,
        predicate: e.predicate,
        object: e.to,
        hop,
        ...(includeProvenance ? { provenance: e.provenance } : {}),
      };
    })
    .sort(compareTriples);
}

/** Stage 3: render lines under a token budget (approx: chars / 4), continuing the given char count. */
function renderLines(
  triples: Triple[],
  maxTokens: number | undefined,
  chars: number
): { lines: string[]; truncated: boolean; chars: number } {
  const lines: string[] = [];
  let truncated = false;
  for (const t of triples) {
    const line = `(${t.subject}, ${t.predicate}, ${t.object})`;
    const projected = Math.ceil((chars + line.length + 1) / 4);
    if (maxTokens !== undefined && projected > maxTokens) {
      truncated = true;
      break;
    }
    lines.push(line);
    chars += line.length + 1;
  }
  return { lines, truncated, chars };
}

function compareTriples(a: Triple, b: Triple): number {
  if (a.hop !== b.hop) return a.hop - b.hop;
  if (a.subject !== b.subject) return a.subject < b.subject ? -1 : 1;
  if (a.predicate !== b.predicate) return a.predicate < b.predicate ? -1 : 1;
  if (a.object !== b.object) return a.object < b.object ? -1 : 1;
  return 0;
}

// ── Single center (v0.1 surface, unchanged) ─────────────────────────────

export function serializeSubgraph(g: GraphStore, q: SubgraphQuery): SubgraphResult {
  const hops = Math.max(1, q.hops ?? 1);
  const includeArchived = q.includeArchived ?? false;
  const allowedPredicates = q.predicates ?? (q.view ? VIEWS[q.view] : undefined); // undefined = all

  const hopByNode = bfsHopMap(g, q.center, hops);
  const { edges, keys } = collectCandidates(g, hopByNode);
  const edgesTraversed = keys.size;

  const triples = filterTriples(edges, hopByNode, includeArchived, allowedPredicates, q.includeProvenance ?? false);
  const { lines, truncated } = renderLines(triples, q.maxTokens, 0);

  return { triples, text: lines.join("\n"), truncated, edgesTraversed };
}

// ── v0.5: multi-center set (per-center attribution; global budget) ───────

export function querySubgraphs(g: GraphStore, q: SubgraphSetQuery): SubgraphSetResult {
  const hops = Math.max(1, q.hops ?? 1);
  const includeArchived = q.includeArchived ?? false;
  const allowedPredicates = q.predicates ?? (q.view ? VIEWS[q.view] : undefined);

  // Dedup centers keeping first occurrence: order is query order (significance).
  const seen = new Set<NodeId>();
  const centers: NodeId[] = [];
  for (const c of q.centers) {
    if (!seen.has(c)) {
      seen.add(c);
      centers.push(c);
    }
  }

  const uniqueKeys = new Set<string>();
  const subgraphs: PerCenterSubgraph[] = [];
  let totalEdgesTraversed = 0;
  let chars = 0;
  let truncated = false;

  for (const center of centers) {
    const hopByNode = bfsHopMap(g, center, hops);
    const { edges, keys } = collectCandidates(g, hopByNode);
    for (const k of keys) uniqueKeys.add(k);
    totalEdgesTraversed += keys.size;
    const triples = filterTriples(edges, hopByNode, includeArchived, allowedPredicates, q.includeProvenance ?? false);
    // Global budget: rendered lines consume the shared char count in order.
    const r = renderLines(triples, q.maxTokens, chars);
    chars = r.chars;
    truncated = truncated || r.truncated;
    subgraphs.push({
      center,
      triples,
      text: r.lines.join("\n"),
      truncated: r.truncated,
      edgesTraversed: keys.size,
    });
  }

  return { subgraphs, truncated, uniqueEdgesTraversed: uniqueKeys.size, totalEdgesTraversed };
}
