// claw-graph v0.7.0 — role-map adapter tests (T2)
//
// Fixture key assertions (5 persona / 9 stage + value spot-checks), generator
// structure (19 nodes / 14 has-capability edges, attrs, provenance), determinism,
// full import through the governed gate, other-principal default-deny, re-import
// conflict rejection (DuplicateWriteError → conflict stage), audit principal.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { DEVCLAW_ROLE_MAP_SNAPSHOT } from "../src/role_map/devclaw-snapshot";
import {
  generateRoleMapWrites,
  roleMapPermissionRules,
  ROLE_MAP_PRINCIPAL,
} from "../src/role_map/role-map";
import { DefaultPermissionChecker, GovernedWriteGate, GraphWriteError, DEFAULT_INVARIANTS } from "../src/gate";
import { InMemoryAuditStore } from "../src/audit";
import { InMemoryGraphStore } from "../src/store";
import type { Node } from "../src/model";

const FIXED_TIME = "2026-09-04T00:00:00.000Z";

function importWrites() {
  return generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT, { time: FIXED_TIME });
}

/** Full import through the governed gate: roleMapPermissionRules under ROLE_MAP_PRINCIPAL. */
function importThroughGate(principal = ROLE_MAP_PRINCIPAL) {
  const store = new InMemoryGraphStore();
  const audit = new InMemoryAuditStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS, audit);
  const { nodes, edges } = importWrites();
  const g = gate.guarded({ principal });
  for (const n of nodes) g.addNode(n);
  for (const e of edges) g.addEdge(e);
  g.commit();
  return { store, audit };
}

function firstNode(store: InMemoryGraphStore, id: string): Node {
  const n = store.getNode(id);
  if (!n) throw new Error(`node ${id} missing`);
  return n;
}

describe("DEVCLAW_ROLE_MAP_SNAPSHOT fixture (key assertions, D2 drift guard)", () => {
  it("mirrors devclaw PERSONA_TO_ROLE: exactly 5 personas, single-element roles", () => {
    expect(DEVCLAW_ROLE_MAP_SNAPSHOT.personas).toHaveLength(5);
    for (const p of DEVCLAW_ROLE_MAP_SNAPSHOT.personas) {
      expect(p.roles).toHaveLength(1);
    }
  });

  it("spot-checks persona→canonical-role values (friday→Architect, …)", () => {
    const byId = Object.fromEntries(DEVCLAW_ROLE_MAP_SNAPSHOT.personas.map((p) => [p.id, p]));
    expect(byId["friday"].roles).toEqual(["Architect"]);
    expect(byId["jarvis"].roles).toEqual(["Coder"]);
    expect(byId["edith"].roles).toEqual(["Tester"]);
    expect(byId["karen"].roles).toEqual(["Releaser"]);
    expect(byId["peter"].roles).toEqual(["Owner"]);
  });

  it("mirrors devclaw STAGE_TO_ROLE: exactly 9 stages + value spot-checks", () => {
    expect(DEVCLAW_ROLE_MAP_SNAPSHOT.stageRoles).toHaveLength(9);
    const byStage = Object.fromEntries(DEVCLAW_ROLE_MAP_SNAPSHOT.stageRoles.map((s) => [s.stage, s]));
    expect(byStage["PLAN"].role).toBe("Architect");
    expect(byStage["OBSERVE"].role).toBe("Architect");
    expect(byStage["GOVERN"].role).toBe("Architect");
    expect(byStage["CODE"].role).toBe("Coder");
    expect(byStage["BUILD"].role).toBe("Coder");
    expect(byStage["TEST"].role).toBe("Tester");
    expect(byStage["RELEASE"].role).toBe("Releaser");
    expect(byStage["DEPLOY"].role).toBe("Releaser");
    expect(byStage["OPERATE"].role).toBe("Releaser");
  });

  it("carries the devclaw source version reference", () => {
    expect(DEVCLAW_ROLE_MAP_SNAPSHOT.version).toBe("v9.0.0-rc.25");
  });
});

describe("generateRoleMapWrites (D3 C2 anchor structure)", () => {
  it("produces 19 nodes: 5 persona agents + 5 role anchors + 9 stage anchors", () => {
    const { nodes } = importWrites();
    expect(nodes).toHaveLength(19);
    expect(nodes.filter((n) => n.id.startsWith("persona:") && n.type === "agent")).toHaveLength(5);
    expect(nodes.filter((n) => n.id.startsWith("role:") && n.type === "agent")).toHaveLength(5);
    expect(nodes.filter((n) => n.id.startsWith("stage:") && n.type === "artifact")).toHaveLength(9);
  });

  it("sets anchor attrs: persona {name, role}, role {name}, stage {name, kind:stage}", () => {
    const { nodes } = importWrites();
    const byId = new Map(nodes.map((n) => [n.id, n]));
    expect((byId.get("persona:friday") as Node).attrs).toEqual({ name: "Friday", role: "Architect" });
    expect((byId.get("persona:peter") as Node).attrs).toEqual({ name: "Peter", role: "Owner" });
    expect((byId.get("role:Architect") as Node).attrs).toEqual({ name: "Architect" });
    expect((byId.get("role:Owner") as Node).attrs).toEqual({ name: "Owner" });
    expect((byId.get("stage:PLAN") as Node).attrs).toEqual({ name: "PLAN", kind: "stage" });
    // no role field on non-persona anchors (schema allows it but the anchor contract forbids role semantics)
    expect((byId.get("role:Architect") as Node).attrs).not.toHaveProperty("role");
  });

  it("chains has-capability: 5 persona→role + 9 role→stage, all active, no self-loops", () => {
    const { edges } = importWrites();
    expect(edges).toHaveLength(14);
    const personaToRole = edges.filter((e) => e.from.startsWith("persona:"));
    const roleToStage = edges.filter((e) => e.from.startsWith("role:"));
    expect(personaToRole).toHaveLength(5);
    expect(roleToStage).toHaveLength(9);
    for (const e of edges) {
      expect(e.predicate).toBe("has-capability");
      expect(e.status).toBe("active");
      expect(e.to.startsWith("role:") || e.to.startsWith("stage:")).toBe(true);
      expect(e.from).not.toBe(e.to);
    }

    const p2r = new Map(personaToRole.map((e) => [e.from, e.to]));
    expect(p2r.get("persona:friday")).toBe("role:Architect");
    expect(p2r.get("persona:edith")).toBe("role:Tester");
    expect(p2r.get("persona:peter")).toBe("role:Owner");

    const r2s = new Map(roleToStage.map((e) => [e.from, e.to]));
    expect(r2s.get("role:Architect")).toBe("stage:PLAN");
    expect(r2s.get("role:Coder")).toBe("stage:CODE");
    expect(r2s.get("role:Releaser")).toBe("stage:RELEASE");
    expect(r2s.get("role:Tester")).toBe("stage:TEST");
  });

  it("writes import provenance: actor = ROLE_MAP_PRINCIPAL, action import, source = snapshot version", () => {
    const { nodes, edges } = importWrites();
    const prov = nodes[0].provenance;
    expect(prov.actor).toBe(ROLE_MAP_PRINCIPAL);
    expect(prov.action).toBe("import");
    expect(prov.time).toBe(FIXED_TIME);
    expect(prov.source).toBe(DEVCLAW_ROLE_MAP_SNAPSHOT.version);
    for (const n of nodes) {
      expect(n.provenance).toEqual({ actor: ROLE_MAP_PRINCIPAL, action: "import", time: FIXED_TIME, source: "v9.0.0-rc.25" });
    }
    for (const e of edges) {
      expect(e.provenance.actor).toBe(ROLE_MAP_PRINCIPAL);
      expect(e.provenance.source).toBe("v9.0.0-rc.25");
    }
  });

  it("is deterministic: repeated calls with the same snapshot are deep-equal", () => {
    expect(importWrites()).toEqual(importWrites());
  });

  it("sorts deterministically: nodes by id, edges by (from, to, predicate)", () => {
    const { nodes, edges } = importWrites();
    const ids = nodes.map((n) => n.id);
    expect(ids).toEqual([...ids].sort());
    const keys = edges.map((e) => `${e.from}\u0001${e.to}\u0001${e.predicate}`);
    expect(keys).toEqual([...keys].sort());
  });

  it("rejects a persona entry with no canonical role (fail-closed)", () => {
    expect(() =>
      generateRoleMapWrites(
        { version: "t", personas: [{ id: "x", name: "X", roles: [] }], stageRoles: [] },
        { time: FIXED_TIME }
      )
    ).toThrow(/no canonical role/);
  });
});

describe("role-map import through the governed gate (D4)", () => {
  it("commits all 19 nodes + 14 edges under roleMapPermissionRules / ROLE_MAP_PRINCIPAL", () => {
    const { store } = importThroughGate();
    expect([...store.nodes()]).toHaveLength(19);
    expect([...store.edges()]).toHaveLength(14);
    expect(firstNode(store, "persona:friday").attrs).toEqual({ name: "Friday", role: "Architect" });
    expect(firstNode(store, "stage:PLAN").type).toBe("artifact");
    expect(store.getEdge("persona:friday", "role:Architect", "has-capability")).toBeDefined();
    expect(store.getEdge("role:Architect", "stage:PLAN", "has-capability")).toBeDefined();
    expect(store.getEdge("persona:peter", "role:Owner", "has-capability")).toBeDefined();
  });

  it("rejects every op for another principal (role:AgentUser default-deny)", () => {
    const store = new InMemoryGraphStore();
    const audit = new InMemoryAuditStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS, audit);
    const { nodes } = importWrites();
    const g = gate.guarded({ principal: "role:AgentUser" });
    let threw: unknown;
    try {
      g.addNode(nodes[0]);
    } catch (e) {
      threw = e;
    }
    expect(threw).toBeInstanceOf(GraphWriteError);
    expect((threw as GraphWriteError).violations[0].stage).toBe("permission");
    expect([...store.nodes()]).toHaveLength(0); // rejected before the store write
    expect(audit.readAudit()).toHaveLength(0); // violations never reach the trail
  });

  it("rejects re-import of the same snapshot onto the same graph (conflict, not upsert)", () => {
    const { store } = importThroughGate();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS);
    const { nodes } = importWrites();
    const g = gate.guarded({ principal: ROLE_MAP_PRINCIPAL });
    let threw: unknown;
    try {
      for (const n of nodes) g.addNode(n);
      g.commit();
    } catch (e) {
      threw = e;
    }
    expect(threw).toBeInstanceOf(GraphWriteError);
    expect((threw as GraphWriteError).violations[0].stage).toBe("conflict");
    expect((threw as GraphWriteError).message).toContain("already exists");
    // rollback left the first import intact
    expect([...store.nodes()]).toHaveLength(19);
    expect([...store.edges()]).toHaveLength(14);
  });

  it("audits every write under principal = ROLE_MAP_PRINCIPAL", () => {
    const { audit } = importThroughGate();
    const entries = audit.readAudit();
    expect(entries).toHaveLength(33); // 19 add-node + 14 add-edge
    for (const e of entries) {
      expect(e.principal).toBe(ROLE_MAP_PRINCIPAL);
    }
    expect(entries.filter((e) => e.action === "add-node")).toHaveLength(19);
    expect(entries.filter((e) => e.action === "add-edge")).toHaveLength(14);
    expect(entries[0].entity).toBe(`node:persona:edith`); // deterministic sorted first write
  });
});
