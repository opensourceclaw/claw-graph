// claw-graph v0.1.0 — query.test.ts: serialized subgraph query (center ± hops → triples)
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { GovernedWriteGate, DefaultPermissionChecker } from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import { serializeSubgraph } from "../src/query";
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
  // tasks: A --depends-on--> B --depends-on--> C ; D --parallel-to--> A
  // coord: B --assigned-to--> E(agent) ; E --supervises--> F(agent)
  // state: E --produces--> R(artifact) ; R --derived-from--> S(artifact)
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
  const g = gate.guarded(gateCtx);
  g.addNode(task("task-A"))
    .addNode(task("task-B"))
    .addNode(task("task-C"))
    .addNode(task("task-D"))
    .addNode(agent("agent-E"))
    .addNode(agent("agent-F"))
    .addNode(artifact("art-R"))
    .addNode(artifact("art-S"));
  g.addEdge(e("task-A", "task-B", "depends-on"))
    .addEdge(e("task-B", "task-C", "depends-on"))
    .addEdge(e("task-D", "task-A", "parallel-to"))
    .addEdge(e("task-B", "agent-E", "assigned-to"))
    .addEdge(e("agent-E", "agent-F", "supervises"))
    .addEdge(e("agent-E", "art-R", "produces"))
    .addEdge(e("art-R", "art-S", "derived-from"));
  g.commit();
  return store;
}

function text(g: InMemoryGraphStore, q: Parameters<typeof serializeSubgraph>[1]): string {
  return serializeSubgraph(g, q).text;
}

describe("serializeSubgraph — hop expansion", () => {
  it("center ± 1 hop includes neighbors' edges both ways (undirected)", () => {
    const store = buildGraph();
    expect(text(store, { center: "task-B" })).toBe(
      ["(task-A, depends-on, task-B)", "(task-B, assigned-to, agent-E)", "(task-B, depends-on, task-C)"].join("\n")
    );
  });

  it("hops=2 reaches further layers, hops=1 truncates at the radius", () => {
    const store = buildGraph();
    expect(text(store, { center: "task-A", hops: 1 })).toBe(
      ["(task-A, depends-on, task-B)", "(task-D, parallel-to, task-A)"].join("\n")
    );
    const r2 = serializeSubgraph(store, { center: "task-A", hops: 2 });
    expect(r2.text).toContain("(task-B, depends-on, task-C)");
    expect(r2.text).toContain("(task-B, assigned-to, agent-E)");
  });
});

describe("serializeSubgraph — filters", () => {
  it("filters by predicate list", () => {
    const store = buildGraph();
    const r = serializeSubgraph(store, { center: "task-B", predicates: ["assigned-to"] });
    expect(r.text).toBe("(task-B, assigned-to, agent-E)");
  });

  it("filters by view family", () => {
    const store = buildGraph();
    const r = serializeSubgraph(store, { center: "agent-E", view: "coordination" });
    // in-edge (task-B assigned-to agent-E) + out-edge (supervises) both in the family
    expect(r.text).toBe("(agent-E, supervises, agent-F)\n(task-B, assigned-to, agent-E)");
    const state = serializeSubgraph(store, { center: "agent-E", view: "state" });
    expect(state.text).toBe("(agent-E, produces, art-R)");
  });

  it("predicates take precedence over view when both are given", () => {
    const store = buildGraph();
    const r = serializeSubgraph(store, { center: "agent-E", view: "state", predicates: ["supervises"] });
    expect(r.text).toBe("(agent-E, supervises, agent-F)");
  });

  it("excludes archived edges by default, includes them on request", () => {
    const store = buildGraph();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(gateCtx).updateEdge("task-A", "task-B", "depends-on", { status: "archived" }).commit();
    expect(text(store, { center: "task-A" })).not.toContain("depends-on");
    expect(text(store, { center: "task-A", includeArchived: true })).toContain("(task-A, depends-on, task-B)");
  });
});

describe("serializeSubgraph — token budget", () => {
  it("truncates when the budget is too small and marks truncated", () => {
    const store = buildGraph();
    const full = serializeSubgraph(store, { center: "task-B" });
    expect(full.truncated).toBe(false);
    const tight = serializeSubgraph(store, { center: "task-B", maxTokens: 5 });
    expect(tight.truncated).toBe(true);
    expect(tight.text.length).toBeLessThan(full.text.length);
  });

  it("keeps nearer-hop lines when truncated", () => {
    const store = buildGraph();
    const r = serializeSubgraph(store, { center: "task-B", maxTokens: 12 });
    expect(r.truncated).toBe(true);
    // budget fits exactly the first hop-0 line, then cuts
    expect(r.text.split("\n")).toHaveLength(1);
    expect(r.text).toBe("(task-A, depends-on, task-B)");
  });

  it("fits the whole output when the budget suffices", () => {
    const store = buildGraph();
    const r = serializeSubgraph(store, { center: "task-B", maxTokens: 1000 });
    expect(r.truncated).toBe(false);
    expect(r.text.split("\n")).toHaveLength(3);
  });
});

describe("serializeSubgraph — determinism", () => {
  it("produces byte-identical output across calls", () => {
    const store = buildGraph();
    const a = serializeSubgraph(store, { center: "task-B", hops: 2 });
    const b = serializeSubgraph(store, { center: "task-B", hops: 2 });
    expect(a.text).toBe(b.text);
    expect(a.triples).toEqual(b.triples);
  });

  it("sorts by (hop, subject, predicate, object)", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(task("task-A")).addNode(task("task-B")).addNode(task("task-C"));
    // insert out of lexical order on purpose
    g.addEdge(e("task-C", "task-B", "depends-on")).addEdge(e("task-A", "task-C", "depends-on")).addEdge(e("task-A", "task-B", "depends-on")).commit();
    const r = serializeSubgraph(store, { center: "task-A", hops: 2 });
    expect(r.text.split("\n")).toEqual([
      "(task-A, depends-on, task-B)",
      "(task-A, depends-on, task-C)",
      "(task-C, depends-on, task-B)",
    ]);
  });
});

describe("serializeSubgraph — edge cases", () => {
  it("returns an empty result for an isolated center", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(gateCtx).addNode(task("lonely")).commit();
    const r = serializeSubgraph(store, { center: "lonely" });
    expect(r.triples).toEqual([]);
    expect(r.text).toBe("");
    expect(r.edgesTraversed).toBe(0);
  });

  it("unknown center yields an empty result", () => {
    const store = buildGraph();
    const r = serializeSubgraph(store, { center: "ghost" });
    expect(r.triples).toEqual([]);
  });

  it("counts edgesTraversed as candidates before predicate filtering", () => {
    const store = buildGraph();
    // radius-1 from agent-E reaches B/F/R; distinct candidates: assigned-to(B→E),
    // supervises(E→F), produces(E→R), derived-from(R→S), depends-on(A→B, B→C)
    const r = serializeSubgraph(store, { center: "agent-E", predicates: ["supervises"] });
    expect(r.edgesTraversed).toBe(6);
    expect(r.text).toBe("(agent-E, supervises, agent-F)");
  });
});

describe("serializeSubgraph — provenance gating (v0.8 T3)", () => {
  function provOf(actor: string): Provenance {
    return { actor, action: "add", time: "2026-09-03T00:00:00Z", source: `src:${actor}` };
  }
  function buildProvGraph() {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(task("task-A")).addNode(task("task-B")).addNode(task("task-C"));
    g.addEdge({ from: "task-A", to: "task-B", predicate: "depends-on", status: "active", provenance: provOf("agent:alpha") })
      .addEdge({ from: "task-B", to: "task-C", predicate: "depends-on", status: "active", provenance: provOf("agent:beta") });
    g.commit();
    return store;
  }

  it("includeProvenance: every triple carries the source edge's provenance (deep-equal)", () => {
    const store = buildProvGraph();
    const r = serializeSubgraph(store, { center: "task-B", includeProvenance: true });
    expect(r.triples).toEqual([
      { subject: "task-A", predicate: "depends-on", object: "task-B", hop: 0, provenance: store.getEdge("task-A", "task-B", "depends-on")!.provenance },
      { subject: "task-B", predicate: "depends-on", object: "task-C", hop: 0, provenance: store.getEdge("task-B", "task-C", "depends-on")!.provenance },
    ]);
  });

  it("default off (v0.7 shape): triples keep exactly the four original keys", () => {
    const store = buildProvGraph();
    const r = serializeSubgraph(store, { center: "task-B" });
    for (const t of r.triples) {
      expect(Object.keys(t).sort()).toEqual(["hop", "object", "predicate", "subject"]);
    }
    expect(r.triples[0]).toEqual({ subject: "task-A", predicate: "depends-on", object: "task-B", hop: 0 });
  });

  it("provenance stays out of the narrative and the token budget (text byte-identical on/off)", () => {
    const store = buildProvGraph();
    const off = serializeSubgraph(store, { center: "task-B", maxTokens: 1000 });
    const on = serializeSubgraph(store, { center: "task-B", maxTokens: 1000, includeProvenance: true });
    expect(on.text).toBe(off.text);
    expect(on.truncated).toBe(false);
    // same budget cuts identically whether provenance is on or off
    const tight = serializeSubgraph(store, { center: "task-B", maxTokens: 5, includeProvenance: true });
    const tightOff = serializeSubgraph(store, { center: "task-B", maxTokens: 5 });
    expect(tight.truncated).toBe(true);
    expect(tight.text).toBe(tightOff.text);
  });
});
