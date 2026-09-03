// claw-graph v0.7.0 — gov adapter tests (T3)
//
// D1 mapping: role: prefix strip, type-level resource reduction (node:* →
// graph:node, edge:* → graph:edge), action passthrough, {allowed, reason}
// passthrough; unknown principal (role:AgentUser / non-AgentRole) → deny;
// boolean-matrix equivalence vs DefaultPermissionChecker under the same
// authorization intent; governed-gate injection as the host-side backend
// (role-map import principal is NOT in gov matrix space — two paths separate).
//
// Fake matrix is a local implementation of the claw-gov checkPermission shape
// (exact ∥ resource "*" ∥ deny) — claw-gov is deliberately NOT a devDependency.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { govPermissionChecker } from "../src/gov_adapter";
import type { GovMatrixLike } from "../src/gov_adapter";
import { DefaultPermissionChecker, GovernedWriteGate, GraphWriteError, DEFAULT_INVARIANTS } from "../src/gate";
import type { GraphAction } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import type { Edge, Node } from "../src/model";
import { ROLE_MAP_PRINCIPAL, generateRoleMapWrites, roleMapPermissionRules } from "../src/role_map/role-map";
import { DEVCLAW_ROLE_MAP_SNAPSHOT } from "../src/role_map/devclaw-snapshot";

// ── Fake claw-gov matrix (same checkPermission shape as claw-gov v7.5.0 E3) ──

interface FakeMatrixRule {
  id: string;
  role: string;
  resource: string; // "graph:node" / "graph:edge" / "*"
  action: string;
  allowed: boolean;
}

class FakeGovMatrix implements GovMatrixLike {
  constructor(private readonly rules: FakeMatrixRule[] = []) {}
  addRule(r: FakeMatrixRule): this {
    this.rules.push(r);
    return this;
  }
  // claw-gov semantics: exact (role, resource, action) ∥ resource "*" ∥ deny
  checkPermission(role: string, resource: string, action: string): { allowed: boolean; reason?: string } {
    const exact = this.rules.find((r) => r.role === role && r.resource === resource && r.action === action);
    if (exact) return exact.allowed ? { allowed: true } : { allowed: false, reason: `denied by rule "${exact.id}"` };
    const star = this.rules.find((r) => r.role === role && r.resource === "*" && r.action === action);
    if (star) return star.allowed ? { allowed: true } : { allowed: false, reason: `denied by rule "${star.id}"` };
    return { allowed: false, reason: `no matrix rule for ${role} ${resource} ${action}` };
  }
}

/** Recording matrix: forwards to a backing matrix but captures what it received. */
class RecordingMatrix implements GovMatrixLike {
  calls: Array<{ role: string; resource: string; action: string }> = [];
  constructor(private readonly back: GovMatrixLike) {}
  checkPermission(role: string, resource: string, action: string): { allowed: boolean; reason?: string } {
    this.calls.push({ role, resource, action });
    return this.back.checkPermission(role, resource, action);
  }
}

const GRAPH_ACTIONS: GraphAction[] = ["add-node", "add-edge", "update-node", "update-edge"];
const AGENT_ROLES = ["ArchitectAgent", "CodeAgent", "TestAgent", "ProductOwner", "Releaser"];

function node(id: string, type: Node["type"], attrs: Record<string, unknown> = {}): Node {
  return { id, type, attrs: { name: id, ...attrs }, provenance: { actor: "role:ArchitectAgent", action: "add", time: "2026-09-04T00:00:00.000Z" } };
}

describe("govPermissionChecker mapping (D1)", () => {
  it("strips the role: prefix before calling the matrix (role:ArchitectAgent → ArchitectAgent)", () => {
    const back = new FakeGovMatrix().addRule({ id: "r1", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true });
    const rec = new RecordingMatrix(back);
    const checker = govPermissionChecker(rec);
    const r = checker.check("role:ArchitectAgent", "add-node", "node:task-1");
    expect(r.allowed).toBe(true);
    expect(rec.calls[0]).toEqual({ role: "ArchitectAgent", resource: "graph:node", action: "add-node" });
  });

  it("reduces node:/edge: subjects to type-level resources graph:node / graph:edge", () => {
    const back = new FakeGovMatrix().addRule({ id: "r1", role: "CodeAgent", resource: "graph:edge", action: "add-edge", allowed: true });
    const rec = new RecordingMatrix(back);
    const checker = govPermissionChecker(rec);
    expect(checker.check("role:CodeAgent", "add-edge", "edge:task-1:agent-1:assigned-to").allowed).toBe(true);
    expect(rec.calls[0]).toEqual({ role: "CodeAgent", resource: "graph:edge", action: "add-edge" });
    // matrix holds type-level rules only; any specific id works under the reduction
    expect(rec.calls[0].resource).toBe("graph:edge");
  });

  it("passes all 4 GraphAction values through verbatim", () => {
    const rec = new RecordingMatrix(new FakeGovMatrix());
    const checker = govPermissionChecker(rec);
    const subjects: Array<[GraphAction, string]> = [
      ["add-node", "node:task-1"],
      ["add-edge", "edge:a:b:depends-on"],
      ["update-node", "node:task-1"],
      ["update-edge", "edge:a:b:depends-on"],
    ];
    for (const [a, s] of subjects) checker.check("role:ArchitectAgent", a, s);
    expect(rec.calls.map((c) => c.action)).toEqual(GRAPH_ACTIONS);
  });

  it("passes matrix allow and deny (with reason) through verbatim", () => {
    const back = new FakeGovMatrix()
      .addRule({ id: "ok", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true })
      .addRule({ id: "no-writes", role: "TestAgent", resource: "graph:node", action: "add-node", allowed: false });
    const checker = govPermissionChecker(back);
    expect(checker.check("role:ArchitectAgent", "add-node", "node:task-1")).toEqual({ allowed: true });
    expect(checker.check("role:TestAgent", "add-node", "node:task-1")).toEqual({ allowed: false, reason: 'denied by rule "no-writes"' });
    expect(checker.check("role:Releaser", "add-node", "node:task-1")).toEqual({
      allowed: false,
      reason: "no matrix rule for Releaser graph:node add-node",
    });
  });

  it("denies unknown principals under the default roleFor: role:AgentUser is not an AgentRole (E9)", () => {
    const back = new FakeGovMatrix().addRule({ id: "ok", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true });
    const checker = govPermissionChecker(back);
    // AgentUser strips to "AgentUser" — outside the AgentRole namespace → no exact match → deny
    expect(checker.check("role:AgentUser", "add-node", "node:task-1").allowed).toBe(false);
    // bare principal without role: prefix is passed through unmapped → no match → deny
    expect(checker.check("agent:jarvis", "add-node", "node:task-1").allowed).toBe(false);
    // graph-gov-adapter is likewise not in AgentRole space → deny
    expect(checker.check(ROLE_MAP_PRINCIPAL, "add-node", "node:task-1").allowed).toBe(false);
    // a non-AgentRole bare string never sneaks through
    expect(checker.check("Someone", "add-node", "node:task-1").allowed).toBe(false);
  });

  it("supports a host opts.roleFor translator (e.g. devclaw canonical family)", () => {
    const back = new FakeGovMatrix().addRule({ id: "ok", role: "Architect", resource: "graph:node", action: "add-node", allowed: true });
    // host-side translation: role:ArchitectAgent → canonical "Architect"
    const checker = govPermissionChecker(back, {
      roleFor: (p) => (p === "role:ArchitectAgent" ? "Architect" : p.startsWith("role:") ? p.slice(5) : p),
    });
    expect(checker.check("role:ArchitectAgent", "add-node", "node:task-1").allowed).toBe(true);
    expect(checker.check("role:AgentUser", "add-node", "node:task-1").allowed).toBe(false);
  });

  it("supports a host opts.resourceFor override", () => {
    // override collapses every subject to "graph"; the matrix rule on "graph" then
    // grants regardless of node/edge type — the default reduction would not
    const back = new FakeGovMatrix().addRule({ id: "ok", role: "ArchitectAgent", resource: "graph", action: "add-node", allowed: true });
    const checker = govPermissionChecker(back, { resourceFor: (_a, _s) => "graph" });
    expect(checker.check("role:ArchitectAgent", "add-node", "node:task-1").allowed).toBe(true);
    // default resourceFor would reduce this to graph:edge (no rule) → false; override keeps it true
    expect(checker.check("role:ArchitectAgent", "add-node", "edge:a:b:depends-on").allowed).toBe(true);
  });
});

describe("equivalence with DefaultPermissionChecker under the same authorization intent (D1 independence)", () => {
  // One intent table → both checker worlds. Default side: type-level globs
  // (subject "node:*" / "edge:*"); gov side: exact type-level resources.
  const intent = [
    { principal: "role:ArchitectAgent", subject: "node:*", action: "add-node" },
    { principal: "role:ArchitectAgent", subject: "node:*", action: "update-node" },
    { principal: "role:CodeAgent", subject: "node:*", action: "add-node" },
    { principal: "role:CodeAgent", subject: "edge:*", action: "add-edge" },
    { principal: "role:Releaser", subject: "edge:*", action: "update-edge" },
    // TestAgent / ProductOwner intentionally have no rules → default-deny both sides
  ];
  const rules = intent.map((r, i) => ({ id: `intent-${i}`, ...r, allowed: true }));
  const def = new DefaultPermissionChecker(rules);
  const matrix = new FakeGovMatrix();
  for (const r of rules) {
    const resource = r.subject === "node:*" ? "graph:node" : r.subject === "edge:*" ? "graph:edge" : r.subject;
    matrix.addRule({ id: r.id, role: r.principal.replace("role:", ""), resource, action: r.action, allowed: true });
  }
  const gov = govPermissionChecker(matrix);

  const subjects = ["node:task-1", "edge:task-1:agent-1:assigned-to"];

  it.each(AGENT_ROLES)("role %s: identical booleans over 4 actions × 2 subjects", (role) => {
    for (const action of GRAPH_ACTIONS) {
      for (const subject of subjects) {
        const expected = def.check(`role:${role}`, action, subject).allowed;
        expect(gov.check(`role:${role}`, action, subject).allowed).toBe(expected);
      }
    }
  });
});

describe("gov checker as a governed-gate backend (host injection; two write paths stay separate)", () => {
  const prov = { actor: "role:ArchitectAgent", action: "add", time: "2026-09-04T00:00:00.000Z" };

  it("commits what the gov matrix grants (add-node on graph:node + add-edge on graph:edge)", () => {
    const matrix = new FakeGovMatrix()
      .addRule({ id: "gov-add-node", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true })
      .addRule({ id: "gov-add-edge", role: "ArchitectAgent", resource: "graph:edge", action: "add-edge", allowed: true });
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, govPermissionChecker(matrix), DEFAULT_INVARIANTS);
    const g = gate.guarded({ principal: "role:ArchitectAgent" });
    // matrix grants type-level; concrete node ids (role:Architect anchor, stage artifact) all pass reduction
    const edge: Edge = { from: "persona:friday", to: "role:Architect", predicate: "has-capability", status: "active", provenance: prov };
    let threw: unknown;
    try {
      g.addNode(node("persona:friday", "agent", { role: "Architect" }));
      g.addNode(node("role:Architect", "agent"));
      g.addEdge(edge);
      g.commit();
    } catch (e) {
      threw = e;
    }
    expect(threw).toBeUndefined();
    expect([...store.nodes()]).toHaveLength(2);
    expect([...store.edges()]).toHaveLength(1);
  });

  it("denies update-node / add-edge under a gov matrix that only grants add-node", () => {
    const matrix = new FakeGovMatrix().addRule({ id: "gov-add-node", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true });
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, govPermissionChecker(matrix), DEFAULT_INVARIANTS);
    const g1 = gate.guarded({ principal: "role:ArchitectAgent" });
    g1.addNode(node("task-1", "task"));
    g1.commit();
    const g2 = gate.guarded({ principal: "role:ArchitectAgent" });
    let threw: unknown;
    try {
      g2.updateNode("task-1", { attrs: { name: "task-1", status: "done" } });
      g2.commit();
    } catch (e) {
      threw = e;
    }
    expect(threw).toBeInstanceOf(GraphWriteError);
    expect((threw as GraphWriteError).violations[0].stage).toBe("permission");
  });

  it("role-map import principal is denied by a gov backend (paths separate; role-map needs DefaultPermissionChecker)", () => {
    // GovMatrixLike interface is minimal: back end has no role:graph-gov-adapter rule → default deny
    const matrix = new FakeGovMatrix().addRule({ id: "gov-add-node", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true });
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, govPermissionChecker(matrix), DEFAULT_INVARIANTS);
    const { nodes } = generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT, { time: "2026-09-04T00:00:00.000Z" });
    const g = gate.guarded({ principal: ROLE_MAP_PRINCIPAL });
    let threw: unknown;
    try {
      g.addNode(nodes[0]);
    } catch (e) {
      threw = e;
    }
    expect(threw).toBeInstanceOf(GraphWriteError);
    expect((threw as GraphWriteError).violations[0].stage).toBe("permission");
    // …and the reverse holds: role-map rules never open the gov matrix space to AgentRole principals
    const defGate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS);
    const g2 = defGate.guarded({ principal: "role:ArchitectAgent" });
    let threw2: unknown;
    try {
      g2.addNode(nodes[0]);
    } catch (e) {
      threw2 = e;
    }
    expect(threw2).toBeInstanceOf(GraphWriteError);
    expect((threw2 as GraphWriteError).violations[0].stage).toBe("permission");
  });

  it("edge writes reduce to graph:edge so one matrix grant covers every specific edge", () => {
    const matrix = new FakeGovMatrix()
      .addRule({ id: "gov-node", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true })
      .addRule({ id: "gov-edge", role: "ArchitectAgent", resource: "graph:edge", action: "add-edge", allowed: true });
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, govPermissionChecker(matrix), DEFAULT_INVARIANTS);
    const g1 = gate.guarded({ principal: "role:ArchitectAgent" });
    const e1: Edge = { from: "persona:friday", to: "role:Architect", predicate: "has-capability", status: "active", provenance: prov };
    const e2: Edge = { from: "role:Architect", to: "stage:PLAN", predicate: "has-capability", status: "active", provenance: prov };
    g1.addNode(node("persona:friday", "agent", { role: "Architect" }));
    g1.addNode(node("role:Architect", "agent"));
    g1.addNode(node("stage:PLAN", "artifact", { kind: "stage" }));
    g1.addEdge(e1);
    g1.addEdge(e2);
    g1.commit();
    expect(store.getEdge("persona:friday", "role:Architect", "has-capability")).toBeDefined();
    expect(store.getEdge("role:Architect", "stage:PLAN", "has-capability")).toBeDefined();
  });
});
