// claw-graph v0.1.0 — lineage.test.ts: state/lineage primitives (produces/derived-from/evidenced-by)
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { GovernedWriteGate, DefaultPermissionChecker } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import { DEFAULT_LINEAGE_PREDICATES, queryLineage } from "../src/lineage";
import type { Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "agent:test", action: "add", time: "2026-09-03T00:00:00Z" };
const ALLOW_ALL = [{ id: "T-ALL", principal: "*", subject: "*", action: "*", allowed: true }];
const gateCtx = { principal: "role:Test" };

function agent(id: string): Node {
  return { id, type: "agent", attrs: { name: id }, provenance: prov };
}
function artifact(id: string): Node {
  return { id, type: "artifact", attrs: { name: id }, provenance: prov };
}

function provGraph() {
  // acceptance graph: agent-edith produces report-1; report-1 derived-from
  // report-0; report-1 evidenced-by doc-spec
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
  const g = gate.guarded(gateCtx);
  g.addNode(agent("agent-edith"))
    .addNode(artifact("report-1"))
    .addNode(artifact("report-0"))
    .addNode(artifact("doc-spec"));
  g.addEdge({ from: "agent-edith", to: "report-1", predicate: "produces", status: "active", provenance: prov })
    .addEdge({ from: "report-1", to: "report-0", predicate: "derived-from", status: "active", provenance: prov })
    .addEdge({ from: "report-1", to: "doc-spec", predicate: "evidenced-by", status: "active", provenance: prov });
  g.commit();
  return store;
}

describe("queryLineage — default predicate sets", () => {
  it("records and walks forward: produces then derived-from", () => {
    const store = provGraph();
    const r = queryLineage(store, { start: "agent-edith", direction: "forward" });
    expect(r.nodes).toEqual(["report-1", "report-0"]);
    expect(r.edges.map((e) => e.predicate)).toEqual(["produces", "derived-from"]);
  });

  it("walks backward: derived-from then evidenced-by (provenance chain)", () => {
    const store = provGraph();
    const r = queryLineage(store, { start: "report-1", direction: "backward" });
    expect(r.nodes).toEqual(["report-0", "doc-spec"]);
    expect(r.edges.map((e) => e.depth)).toEqual([1, 1]);
  });

  it("forward and backward default sets are derived-from-overlapping per design", () => {
    expect(DEFAULT_LINEAGE_PREDICATES.forward).toEqual(["produces", "derived-from"]);
    expect(DEFAULT_LINEAGE_PREDICATES.backward).toEqual(["derived-from", "evidenced-by"]);
  });
});

describe("queryLineage — custom predicates and depth", () => {
  it("supports an explicit predicate override", () => {
    const store = provGraph();
    const r = queryLineage(store, { start: "report-1", direction: "forward", predicates: ["evidenced-by"] });
    expect(r.nodes).toEqual(["doc-spec"]);
  });

  it("maxDepth limits the walk", () => {
    const store = provGraph();
    const r = queryLineage(store, { start: "agent-edith", direction: "forward", maxDepth: 1 });
    expect(r.nodes).toEqual(["report-1"]);
  });
});

describe("queryLineage — multi-branch and safety", () => {
  function multiGraph() {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(agent("agent-a"))
      .addNode(artifact("x-1"))
      .addNode(artifact("x-2"))
      .addNode(artifact("y-1"));
    g.addEdge({ from: "agent-a", to: "x-1", predicate: "produces", status: "active", provenance: prov })
      .addEdge({ from: "agent-a", to: "y-1", predicate: "produces", status: "active", provenance: prov })
      .addEdge({ from: "x-1", to: "x-2", predicate: "derived-from", status: "active", provenance: prov });
    g.commit();
    return store;
  }

  it("visits every branch, each node once", () => {
    const store = multiGraph();
    const r = queryLineage(store, { start: "agent-a", direction: "forward" });
    expect(r.nodes).toEqual(["x-1", "y-1", "x-2"]);
  });

  it("terminates on lineage cycles (visited set)", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(gateCtx)
      .addNode(artifact("c-a"))
      .addNode(artifact("c-b"))
      .addEdge({ from: "c-a", to: "c-b", predicate: "derived-from", status: "active", provenance: prov })
      .addEdge({ from: "c-b", to: "c-a", predicate: "derived-from", status: "active", provenance: prov })
      .commit();
    const r = queryLineage(store, { start: "c-a", direction: "forward" });
    expect(r.nodes).toEqual(["c-b"]);
  });

  it("ignores archived edges in the walk", () => {
    const store = provGraph();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(gateCtx).updateEdge("report-1", "report-0", "derived-from", { status: "archived" }).commit();
    const r = queryLineage(store, { start: "report-1", direction: "backward" });
    expect(r.nodes).toEqual(["doc-spec"]);
  });

  it("no backward inverse edges are ever materialized (in-index free walk)", () => {
    const store = provGraph();
    // the graph only holds from→to edges as recorded; a backward walk from
    // report-1 reaches sources without needing any edge pointing back at it
    expect([...store.inEdges("report-1")]).toHaveLength(1); // only produces (agent → report-1)
    expect([...store.inEdges("agent-edith")]).toHaveLength(0);
    const r = queryLineage(store, { start: "report-1", direction: "backward" });
    expect(r.nodes).toContain("report-0");
  });
});

describe("queryLineage — determinism and edge cases", () => {
  it("is deterministic across calls", () => {
    const store = provGraph();
    const a = queryLineage(store, { start: "report-1", direction: "backward" });
    const b = queryLineage(store, { start: "report-1", direction: "backward" });
    expect(a).toEqual(b);
  });

  it("returns empty results for an unknown or isolated start", () => {
    const store = provGraph();
    expect(queryLineage(store, { start: "ghost", direction: "forward" }).nodes).toEqual([]);
    expect(queryLineage(store, { start: "doc-spec", direction: "forward" }).nodes).toEqual([]);
  });
});

describe("queryLineage — provenance gating (v0.8 T3)", () => {
  it("includeProvenance: each lineage edge carries its source edge's provenance (deep-equal)", () => {
    const store = provGraph();
    const r = queryLineage(store, { start: "agent-edith", direction: "forward", includeProvenance: true });
    expect(r.edges).toHaveLength(2);
    for (const le of r.edges) {
      expect(le.provenance).toEqual(store.getEdge(le.subject, le.object, le.predicate)!.provenance);
    }
  });

  it("default off (v0.7 shape): lineage edges keep exactly the four original keys", () => {
    const store = provGraph();
    const r = queryLineage(store, { start: "report-1", direction: "backward" });
    expect(r.edges.length).toBeGreaterThan(0);
    for (const le of r.edges) {
      expect(Object.keys(le).sort()).toEqual(["depth", "object", "predicate", "subject"]);
    }
  });
});
