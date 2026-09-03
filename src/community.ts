// claw-graph v0.5.0 — findCommunities: active-edge undirected connected components
//
// Coarse cluster read for "which parts of this graph hang together" — an
// explicit connected-components computation over active typed edges, NOT
// graph-DB-grade community detection (no LPA/spectral clustering). Archived
// edges are skipped (soft retraction disconnects). Directionality does not
// matter: one stored directed edge connects its two endpoints (inverse and
// symmetric predicates are never materialized as reverse edges).
// Isolated nodes (no active edge) form size-1 components — the coarse read
// shows the full picture; callers filter with minimumSize.
//
// Licensed under the Apache License, Version 2.0

import type { GraphStore } from "./store";
import type { NodeId } from "./model";

export interface CommunityQuery {
  /** Drop components smaller than this (default 1: isolated nodes included). */
  minimumSize?: number;
}

export interface GraphCommunity {
  /** Smallest node id (lexicographic) — derived, not persistent; recomputable. */
  id: NodeId;
  /** Component member ids, lexicographically sorted. */
  nodes: NodeId[];
  /** Active edges inside the component. */
  edgeCount: number;
  size: number;
}

/** Union-find with path compression over node ids (parent map is lazy). */
class UnionFind {
  private readonly parent = new Map<NodeId, NodeId>();

  private rootOf(x: NodeId): NodeId {
    let r = x;
    while (this.parent.get(r) !== undefined && this.parent.get(r) !== r) {
      r = this.parent.get(r)!;
    }
    // path compression
    let cur = x;
    while (this.parent.get(cur) !== undefined && this.parent.get(cur) !== r) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, r);
      cur = next;
    }
    return r;
  }

  find(x: NodeId): NodeId {
    if (!this.parent.has(x)) this.parent.set(x, x);
    return this.rootOf(x);
  }

  union(a: NodeId, b: NodeId): void {
    const ra = this.rootOf(a);
    const rb = this.rootOf(b);
    if (ra !== rb) this.parent.set(ra, rb); // id order irrelevant: roots collapse after find
  }
}

export function findCommunities(g: GraphStore, q: CommunityQuery = {}): GraphCommunity[] {
  const minimumSize = Math.max(1, q.minimumSize ?? 1);

  const uf = new UnionFind();
  for (const node of g.nodes()) uf.find(node.id); // every node is a member (isolated = size-1)
  for (const e of g.edges()) {
    if (e.status !== "active") continue; // archived edges disconnect
    uf.union(e.from, e.to);
  }

  // Aggregate members + count active edges per root.
  const members = new Map<NodeId, NodeId[]>();
  for (const node of g.nodes()) {
    const root = uf.find(node.id);
    const list = members.get(root);
    if (list) list.push(node.id);
    else members.set(root, [node.id]);
  }
  const edgeCounts = new Map<NodeId, number>();
  for (const e of g.edges()) {
    if (e.status !== "active") continue;
    const root = uf.find(e.from);
    edgeCounts.set(root, (edgeCounts.get(root) ?? 0) + 1);
  }

  const communities: GraphCommunity[] = [];
  for (const [root, nodeIds] of members) {
    nodeIds.sort(); // deterministic member order
    communities.push({
      id: nodeIds[0], // deterministic component id (smallest node)
      nodes: nodeIds,
      edgeCount: edgeCounts.get(root) ?? 0,
      size: nodeIds.length,
    });
  }
  communities.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return minimumSize > 1 ? communities.filter((c) => c.size >= minimumSize) : communities;
}
