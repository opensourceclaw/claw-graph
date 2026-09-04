// claw-graph v0.1.0 — State/lineage primitives: forward/backward lineage walks
//
// MVP scope (charter Non-Goals): record + query primitives only — no
// fault-recovery engine. Recording is just governed edges (produces /
// derived-from / evidenced-by); queries walk along the reference direction
// (from = derivative/child, to = source/evidence, Karpathy-style commit→parent).
//
// Licensed under the Apache License, Version 2.0

import type { EdgePredicate, NodeId, Provenance } from "./model";
import type { GraphStore } from "./store";

export type LineageDirection = "forward" | "backward";

/**
 * Default predicate sets per direction (both walk from→to):
 * - forward:  downstream artifact flow — produces (agent → artifact),
 *   then derived-from (artifact → its predecessor)
 * - backward: provenance/evidence chain — derived-from (artifact → source),
 *   then evidenced-by (artifact → backing doc/commit)
 */
export const DEFAULT_LINEAGE_PREDICATES: Record<LineageDirection, readonly EdgePredicate[]> = {
  forward: ["produces", "derived-from"],
  backward: ["derived-from", "evidenced-by"],
};

export interface LineageEdge {
  subject: NodeId;
  predicate: EdgePredicate;
  object: NodeId;
  /** Walk depth: 1 = direct relation from the start node. */
  depth: number;
  /** v0.8 (gated): the source edge's provenance when includeProvenance is on. */
  provenance?: Provenance;
}

export interface LineageQuery {
  start: NodeId;
  direction: LineageDirection;
  /** Overrides the direction's default predicate set. */
  predicates?: EdgePredicate[];
  maxDepth?: number; // default 10
  /** v0.8 (default false): attach each lineage edge's source-edge provenance. */
  includeProvenance?: boolean;
}

export interface LineageResult {
  /** Nodes in breadth-first walk order (direct relations first). */
  nodes: NodeId[];
  /** Edges composing the lineage, in walk order. */
  edges: LineageEdge[];
}

export function queryLineage(g: GraphStore, q: LineageQuery): LineageResult {
  const maxDepth = Math.max(1, q.maxDepth ?? 10);
  const allowed = q.predicates ?? DEFAULT_LINEAGE_PREDICATES[q.direction];

  const nodes: NodeId[] = [];
  const edges: LineageEdge[] = [];
  const visited = new Set<NodeId>([q.start]);
  let frontier: NodeId[] = [q.start];

  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    const next: NodeId[] = [];
    for (const n of frontier) {
      for (const e of g.outEdges(n)) {
        if (e.status !== "active") continue;
        if (!allowed.includes(e.predicate)) continue;
        if (visited.has(e.to)) continue;
        visited.add(e.to);
        nodes.push(e.to);
        edges.push({
          subject: e.from,
          predicate: e.predicate,
          object: e.to,
          depth,
          ...(q.includeProvenance ? { provenance: e.provenance } : {}),
        });
        next.push(e.to);
      }
    }
    frontier = next;
  }

  return { nodes, edges };
}
