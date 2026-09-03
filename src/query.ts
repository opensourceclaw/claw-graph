// claw-graph v0.1.0 — Serialized subgraph query: center ± hops → triple text (Anthropic serialize_subgraph-style)
//
// The export subgraph keeps only edges whose both endpoints sit within the
// BFS radius. Output ordering is deterministic (hop, subject, predicate,
// object) so LLM/downstream consumers can rely on stable text.
//
// Licensed under the Apache License, Version 2.0

import { VIEWS } from "./model";
import type { Edge, EdgePredicate, NodeId, ViewName } from "./model";
import type { GraphStore } from "./store";

export interface Triple {
  subject: NodeId;
  predicate: EdgePredicate;
  object: NodeId;
  /** BFS layer at which the edge first appears (min of both endpoints). */
  hop: number;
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
}

export interface SubgraphResult {
  triples: Triple[];
  text: string; // "(subject, predicate, object)" per line
  truncated: boolean;
  edgesTraversed: number;
}

function adjacentEdges(g: GraphStore, id: NodeId): Edge[] {
  return [...g.outEdges(id), ...g.inEdges(id)];
}

function edgeKeyOf(e: Edge): string {
  return `${e.from}\u0001${e.to}\u0001${e.predicate}`;
}

export function serializeSubgraph(g: GraphStore, q: SubgraphQuery): SubgraphResult {
  const hops = Math.max(1, q.hops ?? 1);
  const includeArchived = q.includeArchived ?? false;
  const allowedPredicates = q.predicates ?? (q.view ? VIEWS[q.view] : undefined); // undefined = all

  // Stage 1: undirected BFS from center, node → hop layer.
  const hopByNode = new Map<NodeId, number>([[q.center, 0]]);
  let frontier: NodeId[] = [q.center];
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

  // Stage 2: collect candidate edges (dedup), then apply the export-subgraph rule.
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
  const edgesTraversed = candidates.length;

  const triples = candidates
    .filter((e) => includeArchived || e.status === "active")
    .filter((e) => (allowedPredicates ? allowedPredicates.includes(e.predicate) : true))
    .filter((e) => hopByNode.has(e.from) && hopByNode.has(e.to))
    .map((e) => {
      const hop = Math.min(hopByNode.get(e.from)!, hopByNode.get(e.to)!);
      return { subject: e.from, predicate: e.predicate, object: e.to, hop };
    })
    .sort(compareTriples);

  // Stage 3: render lines under the token budget (approx: chars / 4).
  const lines: string[] = [];
  let chars = 0;
  let truncated = false;
  for (const t of triples) {
    const line = `(${t.subject}, ${t.predicate}, ${t.object})`;
    const projected = Math.ceil((chars + line.length + 1) / 4);
    if (q.maxTokens !== undefined && projected > q.maxTokens) {
      truncated = true;
      break;
    }
    lines.push(line);
    chars += line.length + 1;
  }

  return { triples, text: lines.join("\n"), truncated, edgesTraversed };
}

function compareTriples(a: Triple, b: Triple): number {
  if (a.hop !== b.hop) return a.hop - b.hop;
  if (a.subject !== b.subject) return a.subject < b.subject ? -1 : 1;
  if (a.predicate !== b.predicate) return a.predicate < b.predicate ? -1 : 1;
  if (a.object !== b.object) return a.object < b.object ? -1 : 1;
  return 0;
}
