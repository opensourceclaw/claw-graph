// claw-graph v0.5.0 — community.test.ts: findCommunities (active-edge undirected
// connected components): separation, direction-insensitivity, archived disconnects,
// isolated size-1 components, deterministic ordering, minimumSize filter.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { GovernedWriteGate, DefaultPermissionChecker } from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import { findCommunities } from "../src/community";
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
function artifact(id: string): Node {
  return { id, type: "artifact", attrs: { name: id }, provenance: prov };
}
function e(from: string, to: string, predicate: EdgePredicate, status: Edge["status"] = "active"): Edge {
  return { from, to, predicate, status, provenance: prov };
}

function buildGraph() {
  // Cluster A: t1→t2, t2→t3, t3→a1 (task chain + one coordination edge)
  // Cluster B: a2→a3 (delegates), artifact pair art-b derived-from
  // Disconnected member: a4 (no edges)
  // Archived bridge: t1→t5 exists but archived (must NOT connect a4's side)
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
  const g = gate.guarded(gateCtx);
  g.addNode(task("t1")).addNode(task("t2")).addNode(task("t3")).addNode(agent("a1"));
  g.addNode(agent("a2")).addNode(agent("a3"));
  g.addNode(artifact("art-b"));
  g.addNode(agent("a4"));
  g.addEdge(e("t1", "t2", "depends-on"))
    .addEdge(e("t2", "t3", "depends-on"))
    .addEdge(e("t3", "a1", "assigned-to"))
    .addEdge(e("a2", "a3", "delegates"))
    .addEdge(e("a3", "art-b", "produces"))
    .addEdge(e("t1", "a4", "assigned-to", "archived"));
  g.commit();
  return store;
}

describe("findCommunities (connected components)", () => {
  it("splits the graph into its active-edge components with deterministic order", () => {
    const g = buildGraph();
    const cs = findCommunities(g);
    expect(cs.map((c) => c.id)).toEqual(["a1", "a2", "a4"]); // lexicographic by min node
    const clusterA = cs.find((c) => c.id === "a1")!;
    expect(clusterA.nodes).toEqual(["a1", "t1", "t2", "t3"]); // sorted members
    expect(clusterA.edgeCount).toBe(3);
    expect(clusterA.size).toBe(4);
    const clusterB = cs.find((c) => c.id === "a2")!;
    expect(clusterB.nodes).toEqual(["a2", "a3", "art-b"]);
    expect(clusterB.edgeCount).toBe(2);
  });

  it("directionality does not matter: a stored directed edge connects both endpoints", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(task("x1")).addNode(task("x2"));
    g.addEdge(e("x1", "x2", "depends-on"));
    g.commit();
    const cs = findCommunities(store);
    expect(cs).toEqual([{ id: "x1", nodes: ["x1", "x2"], edgeCount: 1, size: 2 }]);
  });

  it("archived edges do not connect (soft retraction disconnects)", () => {
    const g = buildGraph();
    const cs = findCommunities(g);
    // a4 has only an archived edge → isolated component of size 1
    const iso = cs.find((c) => c.id === "a4")!;
    expect(iso.size).toBe(1);
    expect(iso.edgeCount).toBe(0);
    // and the task/agent cluster does not contain a4
    expect(cs.find((c) => c.id === "a1")!.nodes).not.toContain("a4");
  });

  it("parallel-to (symmetric predicate) participates as a connection like any edge", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(task("p1")).addNode(task("p2")).addNode(task("p3"));
    g.addEdge(e("p1", "p2", "depends-on")).addEdge(e("p2", "p3", "parallel-to"));
    g.commit();
    const cs = findCommunities(store);
    expect(cs).toEqual([{ id: "p1", nodes: ["p1", "p2", "p3"], edgeCount: 2, size: 3 }]);
  });

  it("isolated nodes are size-1 components by default; minimumSize filters them out", () => {
    const g = buildGraph();
    const all = findCommunities(g);
    expect(all.some((c) => c.id === "a4" && c.size === 1)).toBe(true);
    const big = findCommunities(g, { minimumSize: 2 });
    expect(big.every((c) => c.size >= 2)).toBe(true);
    expect(big.map((c) => c.id)).toEqual(["a1", "a2"]);
  });

  it("empty graph → no communities", () => {
    const store = new InMemoryGraphStore();
    expect(findCommunities(store)).toEqual([]);
  });
});
