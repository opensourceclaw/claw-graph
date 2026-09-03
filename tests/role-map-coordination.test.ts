// claw-graph v0.7.0 — role-map coordination queries + read-only regression (T4)
//
// Library face: the imported role-map sample graph is reachable through the
// coordination view at hops 2 (friday → Architect → stage anchors — D3 goal 3),
// via both serializeSubgraph and querySubgraphs. Persona / role / stage id
// prefixes are self-describing in query output. Read-only regression: any
// number of queries leaves dumpGraph identical and the audit trail untouched.
// (Tool face: graph_query_subgraph over the same snapshot is asserted in
// tests/plugin-smoke.test.ts.)
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { serializeSubgraph, querySubgraphs } from "../src/query";
import type { Triple } from "../src/query";
import { dumpGraph } from "../src/dump";
import { DefaultPermissionChecker, GovernedWriteGate, DEFAULT_INVARIANTS } from "../src/gate";
import { InMemoryAuditStore } from "../src/audit";
import { InMemoryGraphStore } from "../src/store";
import { generateRoleMapWrites, roleMapPermissionRules, ROLE_MAP_PRINCIPAL } from "../src/role_map/role-map";
import { DEVCLAW_ROLE_MAP_SNAPSHOT } from "../src/role_map/devclaw-snapshot";

const FIXED_TIME = "2026-09-04T00:00:00.000Z";

function seedRoleMapGraph() {
  const store = new InMemoryGraphStore();
  const audit = new InMemoryAuditStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS, audit);
  const { nodes, edges } = generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT, { time: FIXED_TIME });
  const g = gate.guarded({ principal: ROLE_MAP_PRINCIPAL });
  for (const n of nodes) g.addNode(n);
  for (const e of edges) g.addEdge(e);
  g.commit();
  return { store, audit };
}

function tripleIds(ts: Triple[]): string[] {
  return ts.map((t) => `(${t.subject}, ${t.predicate}, ${t.object})`);
}

describe("coordination view over the role-map sample graph (T4, goal 3)", () => {
  it("reaches friday → Architect → stage anchors at hops 2 from persona:friday", () => {
    const { store } = seedRoleMapGraph();
    const res = serializeSubgraph(store, { center: "persona:friday", view: "coordination", hops: 2 });
    expect(res.truncated).toBe(false);
    expect(tripleIds(res.triples)).toEqual([
      "(persona:friday, has-capability, role:Architect)",
      "(role:Architect, has-capability, stage:GOVERN)",
      "(role:Architect, has-capability, stage:OBSERVE)",
      "(role:Architect, has-capability, stage:PLAN)",
    ]);
    // id prefixes are self-describing: persona → role → stage chain text
    expect(res.text).toContain("(persona:friday, has-capability, role:Architect)");
    expect(res.text).toContain("(role:Architect, has-capability, stage:PLAN)");
  });

  it("querySubgraphs (coordination view, hops 2) yields the same chain per center", () => {
    const { store } = seedRoleMapGraph();
    const res = querySubgraphs(store, { centers: ["persona:friday"], view: "coordination", hops: 2 });
    expect(res.subgraphs).toHaveLength(1);
    expect(tripleIds(res.subgraphs[0].triples)).toEqual(tripleIds(serializeSubgraph(store, { center: "persona:friday", view: "coordination", hops: 2 }).triples));
    expect(tripleIds(res.subgraphs[0].triples)).toContain("(role:Architect, has-capability, stage:PLAN)");
  });

  it("walks back from a stage anchor: stage:PLAN → role:Architect → persona:friday (edges read in both directions)", () => {
    const { store } = seedRoleMapGraph();
    const res = serializeSubgraph(store, { center: "stage:PLAN", view: "coordination", hops: 2 });
    const ids = tripleIds(res.triples);
    expect(ids).toContain("(persona:friday, has-capability, role:Architect)");
    expect(ids).toContain("(role:Architect, has-capability, stage:PLAN)");
    // Architect's other stages sit at the same radius (2) — full role group visible
    expect(ids).toContain("(role:Architect, has-capability, stage:OBSERVE)");
    expect(ids).toContain("(role:Architect, has-capability, stage:GOVERN)");
    // other personas/roles/stages stay outside the radius — no cross-chain leakage
    for (const id of ids) {
      expect(id).not.toContain("persona:jarvis");
      expect(id).not.toContain("stage:CODE");
      expect(id).not.toContain("stage:TEST");
    }
  });

  it("hops beyond the chain length do not change the subgraph (chain is bounded)", () => {
    const { store } = seedRoleMapGraph();
    const h2 = serializeSubgraph(store, { center: "persona:friday", view: "coordination", hops: 2 });
    const h5 = serializeSubgraph(store, { center: "persona:friday", view: "coordination", hops: 5 });
    expect(h5.triples).toEqual(h2.triples);
  });
});

describe("read-only regression over the role-map sample graph (T4)", () => {
  it("leaves dumpGraph identical and the audit trail untouched after any number of queries", () => {
    const { store, audit } = seedRoleMapGraph();
    const dumpBefore = dumpGraph(store);
    const auditBefore = audit.readAudit();
    expect([...store.nodes()]).toHaveLength(19); // seed sanity
    expect(auditBefore.length).toBe(33);

    serializeSubgraph(store, { center: "persona:friday", view: "coordination", hops: 2 });
    querySubgraphs(store, { centers: ["persona:friday", "stage:PLAN", "role:Releaser"], view: "coordination", hops: 3 });
    serializeSubgraph(store, { center: "role:Coder", view: "coordination", hops: 1 });
    querySubgraphs(store, { centers: ["persona:peter"], hops: 1 }); // no view → all predicates

    expect(dumpGraph(store)).toEqual(dumpBefore);
    expect(audit.readAudit()).toEqual(auditBefore);
  });
});
