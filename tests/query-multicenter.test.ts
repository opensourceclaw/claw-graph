// claw-graph v0.5.0 — query-multicenter.test.ts: querySubgraphs (multi-center
// subgraph set): per-center attribution, dedup semantics, global budget.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { GovernedWriteGate, DefaultPermissionChecker } from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import { querySubgraphs } from "../src/query";
import type { Edge, EdgePredicate, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "agent:test", action: "add", time: "2026-09-03T00:00:00Z" };
const gateCtx = { principal: "role:Test" };
const ALLOW_ALL: PermissionRule[] = [
  { id: "T-ALL", principal: "*", subject: "*", action: "*", allowed: true },
];

function task(id: string): Node {
  return { id, type: "task", attrs: { name: `task ${id}` }, provenance: prov };
}
function agent(id: string): Node {
  return { id, type: "agent", attrs: { name: id }, provenance: prov };
}
function e(from: string, to: string, predicate: EdgePredicate, status: Edge["status"] = "active"): Edge {
  return { from, to, predicate, status, provenance: prov };
}

/** Triangle of tasks (all pairwise depends-on) + a branching chain for hop checks. */
function buildGraph() {
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
  const g = gate.guarded(gateCtx);
  g.addNode(task("t1"))
    .addNode(task("t2"))
    .addNode(task("t3"))
    .addNode(task("t4"))
    .addNode(task("t5"))
    .addNode(agent("a1"))
    .addNode(agent("a2"))
    .addNode(agent("a3"));
  g.addEdge(e("t1", "t2", "depends-on"))
    .addEdge(e("t2", "t3", "depends-on"))
    .addEdge(e("t1", "t3", "depends-on"))
    .addEdge(e("t3", "t4", "depends-on"))
    .addEdge(e("t4", "t5", "depends-on"))
    .addEdge(e("t3", "a1", "assigned-to"))
    .addEdge(e("a2", "a3", "delegates")); // disconnected agent pair (no-overlap fixture)
  g.commit();
  return store;
}

describe("querySubgraphs (multi-center)", () => {
  it("returns one per-center subgraph per unique center, in query order", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t2", "t1"] });
    expect(r.subgraphs.map((s) => s.center)).toEqual(["t2", "t1"]);
    expect(r.subgraphs.every((s) => !s.truncated)).toBe(true);
  });

  it("per-center hops stay independent (each block uses its own BFS radius)", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "t4"], hops: 1 });
    // Induced-subgraph radius: t1's radius {t1,t2,t3} keeps all edges among
    // them (t1-t2, t1-t3, t2-t3); t4's radius {t4,t3,t5} keeps t3-t4, t4-t5.
    expect(r.subgraphs[0].triples.map((t) => t.subject).sort()).toEqual(["t1", "t1", "t2"]);
    expect(r.subgraphs[0].triples.length).toBe(3);
    // t4 must NOT see t1's edges (its own radius only): triples are (t3→t4, t4→t5)
    expect(r.subgraphs[1].triples.map((t) => t.subject).sort()).toEqual(["t3", "t4"]);
    expect(r.subgraphs[1].triples.map((t) => t.object).sort()).toEqual(["t4", "t5"]);

    const r2 = querySubgraphs(g, { centers: ["t1", "t4"], hops: 2 });
    expect(r2.subgraphs[0].triples.length).toBeGreaterThan(3); // t1 hops 2 reaches t4/a1
    expect(r2.subgraphs[1].triples.length).toBeGreaterThan(2);
  });

  it("shared edges appear in both blocks; unique < total when overlap exists", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "t2"], hops: 1 });
    // Both radii are {t1,t2,t3}; candidate edges around each (incl. edges whose
    // far endpoint leaves the radius) are the same 5 → total 10, unique 5.
    expect(r.subgraphs[0].triples.length).toBe(3); // induced subgraph: t1-t2, t1-t3, t2-t3
    expect(r.subgraphs[1].triples.length).toBe(3);
    expect(r.totalEdgesTraversed).toBe(10);
    expect(r.uniqueEdgesTraversed).toBeLessThan(r.totalEdgesTraversed);
    expect(r.uniqueEdgesTraversed).toBe(5); // t1-t2, t2-t3, t1-t3, t3-t4, t3-a1
    // the shared edge renders in both per-center blocks (context preserved, stored direction)
    expect(r.subgraphs[0].text).toContain("t1, depends-on, t2");
    expect(r.subgraphs[1].text).toContain("t1, depends-on, t2");
  });

  it("no overlap → unique equals total", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "a2"], hops: 1 });
    // t1 radius touches the task cluster (5 candidate edges); a2's disconnected
    // pair contributes 1 — nothing is shared, so unique = total = 6.
    expect(r.uniqueEdgesTraversed).toBe(r.totalEdgesTraversed);
    expect(r.uniqueEdgesTraversed).toBe(6);
    expect(r.subgraphs[1].triples.map((t) => t.predicate)).toEqual(["delegates"]);
  });

  it("global maxTokens truncates across blocks in query order", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "t4"], hops: 1, maxTokens: 8 });
    // t1 block renders first; a full line ~ "(t1, depends-on, t2)" is ~23 chars → 6 tokens;
    // budget 8 fits ~1 line, so the set is truncated and t4 has no text left.
    expect(r.truncated).toBe(true);
    expect(r.subgraphs[0].truncated).toBe(true);
    expect(r.subgraphs[0].text.length).toBeGreaterThan(0);
    expect(r.subgraphs[1].truncated).toBe(true);
    expect(r.subgraphs[1].text).toBe("");
    // triples stay full (truncation is a text-layer concern)
    expect(r.subgraphs[1].triples.length).toBe(2);
  });

  it("a center with nothing left to render under budget is marked truncated only when it has content", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "t3"], hops: 1, maxTokens: 5 });
    expect(r.truncated).toBe(true);
    expect(r.subgraphs[1].truncated).toBe(true);
    expect(r.subgraphs[1].text).toBe("");
  });

  it("duplicate centers in input are deduped keeping first position", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "t1", "t2", "t1"] });
    expect(r.subgraphs.map((s) => s.center)).toEqual(["t1", "t2"]);
  });

  it("empty centers → empty set, zero counts, no throw", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: [] });
    expect(r.subgraphs).toEqual([]);
    expect(r.truncated).toBe(false);
    expect(r.uniqueEdgesTraversed).toBe(0);
    expect(r.totalEdgesTraversed).toBe(0);
  });

  it("predicates/view filter applies per center uniformly", () => {
    const g = buildGraph();
    const r = querySubgraphs(g, { centers: ["t1", "t3"], hops: 1, view: "coordination" });
    // Only t3 -assigned-> a1 is a coordination edge; in t1's radius
    // {t1,t2,t3} the a1 endpoint is out of reach, so its block is empty.
    expect(r.subgraphs[0].triples).toEqual([]);
    expect(r.subgraphs[1].triples.length).toBe(1);
    expect(r.subgraphs[1].triples[0].object).toBe("a1");
  });

  it("v0.8 includeProvenance: multi-center blocks carry source provenance; default keeps keys identical", () => {
    const g = buildGraph();
    const on = querySubgraphs(g, { centers: ["t1", "a2"], hops: 1, includeProvenance: true });
    for (const block of on.subgraphs) {
      for (const t of block.triples) {
        expect(t.provenance).toEqual(g.getEdge(t.subject, t.object, t.predicate)!.provenance);
      }
    }
    const off = querySubgraphs(g, { centers: ["t1", "a2"], hops: 1 });
    for (const block of off.subgraphs) {
      for (const t of block.triples) {
        expect(Object.keys(t).sort()).toEqual(["hop", "object", "predicate", "subject"]);
      }
    }
    // counts are provenance-blind (gating never affects traversal accounting)
    expect(on.totalEdgesTraversed).toBe(off.totalEdgesTraversed);
    expect(on.uniqueEdgesTraversed).toBe(off.uniqueEdgesTraversed);
  });
});
