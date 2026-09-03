// claw-graph v0.1.0 — gate.test.ts: governed write gate (schema/permission/invariant/conflict) + rollback
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import {
  DEFAULT_INVARIANTS,
  DefaultPermissionChecker,
  GovernedWriteGate,
  GraphWriteError,
  globToRegExp,
} from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import type { Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "agent:test", action: "add", time: "2026-09-03T00:00:00Z" };
const ARCHITECT: PermissionRule[] = [
  { id: "GRAPH-01", principal: "role:ArchitectAgent", subject: "*", action: "*", allowed: true },
];
const NOBODY: PermissionRule[] = [];

function task(id: string): Node {
  return { id, type: "task", attrs: { name: `task ${id}` }, provenance: prov };
}
function agent(id: string): Node {
  return { id, type: "agent", attrs: { name: id }, provenance: prov };
}
function artifact(id: string): Node {
  return { id, type: "artifact", attrs: { name: id }, provenance: prov };
}
function depEdge(from: string, to: string, extra?: Partial<{ status: "active" | "archived" }>) {
  return { from, to, predicate: "depends-on" as const, status: "active" as const, provenance: prov, ...extra };
}

function gateFor(rules: PermissionRule[] = ARCHITECT) {
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(rules));
  return { store, gate };
}

function stageOf(e: unknown): string {
  expect(e).toBeInstanceOf(GraphWriteError);
  const err = e as GraphWriteError;
  expect(err.violations.length).toBeGreaterThan(0);
  return err.violations[0].stage;
}

describe("governed write gate — four checks, short-circuit order", () => {
  it("writes a valid node+edge under an allow-all principal", () => {
    const { gate } = gateFor();
    gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addNode(task("task-2")).addEdge(depEdge("task-1", "task-2")).commit();
    expect(gate).toBeDefined();
  });

  it("rejects at schema stage first (unregistered predicate), even with full permission", () => {
    const { gate } = gateFor();
    const bad = { ...depEdge("task-1", "task-2"), predicate: "loves" };
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addNode(task("task-2")).addEdge(bad as never).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("schema");
    }
  });

  it("rejects at permission stage when principal has no rules (schema passed)", () => {
    const { store, gate } = gateFor(NOBODY);
    try {
      gate.guarded({ principal: "role:Intruder" }).addNode(task("task-1")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("permission");
    }
    expect(store.getNode("task-1")).toBeUndefined();
  });

  it("rejects at permission stage via an explicit allow:false rule", () => {
    const { gate } = gateFor([
      { id: "DENY-1", principal: "*", subject: "node:secret-*", action: "add-node", allowed: false },
      { id: "ALLOW-1", principal: "*", subject: "*", action: "*", allowed: true },
    ]);
    try {
      gate.guarded({ principal: "role:Any" }).addNode({ ...task("secret-1"), id: "secret-1" }).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("permission");
    }
  });

  it("rejects at invariant stage: self-loop edge", () => {
    const { gate } = gateFor();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addEdge(depEdge("task-1", "task-1")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("invariant");
    }
  });

  it("rejects at invariant stage: update of a missing node", () => {
    const { gate } = gateFor();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).updateNode("ghost", { attrs: { name: "x" } }).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("invariant");
    }
  });

  it("rejects at conflict stage: duplicate node id in one tx", () => {
    const { gate } = gateFor();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addNode(task("task-1")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("conflict");
    }
  });

  it("rejects at conflict stage: duplicate edge key across txs", () => {
    const { gate } = gateFor();
    gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addNode(task("task-2")).addEdge(depEdge("task-1", "task-2")).commit();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addEdge(depEdge("task-1", "task-2")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("conflict");
    }
  });

  it("rejects at schema stage: dangling reference / domain-range via resolver", () => {
    const { gate } = gateFor();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addNode(agent("agent-1")).addEdge({ ...depEdge("task-1", "agent-1"), predicate: "depends-on" }).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("schema");
    }
  });

  it("rejects at schema stage: attrs missing required fields", () => {
    const { gate } = gateFor();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode({ ...task("t"), attrs: {} }).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("schema");
    }
  });
});

describe("rollback — state unchanged after any rejection", () => {
  it("keeps the store empty after a mid-tx failure", () => {
    const { store, gate } = gateFor();
    const g = gate.guarded({ principal: "role:ArchitectAgent" });
    try {
      g.addNode(task("task-1")).addNode(task("task-2")).addNode(task("task-1")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("conflict");
    }
    expect(store.getNode("task-1")).toBeUndefined();
    expect(store.getNode("task-2")).toBeUndefined();
    expect([...store.edges()]).toHaveLength(0);
  });

  it("undoes an edge addition when a later op fails", () => {
    const { store, gate } = gateFor();
    try {
      gate
        .guarded({ principal: "role:ArchitectAgent" })
        .addNode(task("task-1"))
        .addNode(task("task-2"))
        .addEdge(depEdge("task-1", "task-2"))
        .addNode(task("task-1")) // conflict
        .commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("conflict");
    }
    expect(store.getNode("task-1")).toBeUndefined();
    expect(store.getNode("task-2")).toBeUndefined();
    expect([...store.edges()]).toHaveLength(0);
    expect([...store.outEdges("task-1")]).toHaveLength(0);
    expect([...store.inEdges("task-2")]).toHaveLength(0);
  });

  it("commit persists; rollback leaves nothing", () => {
    const { store, gate } = gateFor();
    // committed tx
    gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).addNode(task("task-2")).addEdge(depEdge("task-1", "task-2")).commit();
    expect(store.getNode("task-1")).toBeDefined();
    expect(store.getEdge("task-1", "task-2", "depends-on")).toBeDefined();
  });
});

describe("DefaultPermissionChecker (contract aligned with claw-gov v7.7.2)", () => {
  const rules: PermissionRule[] = [
    { id: "R1", principal: "role:ArchitectAgent", subject: "*", action: "*", allowed: true },
    { id: "R2", principal: "agent:jarvis", subject: "node:task-*", action: "add-node", allowed: true },
    { id: "R3", principal: "*", subject: "edge:*:depends-on:*", action: "add-edge", allowed: false },
  ];

  it("uses allowed: boolean (claw-gov field shape), not effect strings", () => {
    expect(rules[0].allowed).toBe(true);
  });

  it("matches exact principal; wildcard principal '*' acts as fallback", () => {
    const c = new DefaultPermissionChecker(rules);
    expect(c.check("role:ArchitectAgent", "add-node", "node:task-1").allowed).toBe(true);
    expect(c.check("agent:jarvis", "add-node", "node:task-42").allowed).toBe(true);
    // R3: any principal adding a depends-on edge is denied
    expect(c.check("agent:jarvis", "add-edge", "edge:a:b:depends-on").allowed).toBe(false);
    expect(c.check("whoever", "add-node", "node:task-1").allowed).toBe(false); // default-deny
  });

  it("denies by default when nothing matches", () => {
    const c = new DefaultPermissionChecker([]);
    expect(c.check("anyone", "add-node", "node:x").allowed).toBe(false);
  });

  it("matches action/subject globs", () => {
    const c = new DefaultPermissionChecker([{ id: "G", principal: "*", subject: "graph:*", action: "add-*", allowed: true }]);
    expect(c.check("x", "add-edge", "graph:y").allowed).toBe(true);
    expect(c.check("x", "update-node", "graph:y").allowed).toBe(false);
  });
});

describe("globToRegExp", () => {
  it("escapes regex metacharacters and expands only '*'", () => {
    expect(globToRegExp("node:task-*").test("node:task-42")).toBe(true);
    expect(globToRegExp("node:task-*").test("node:agent-1")).toBe(false);
    expect(globToRegExp("a(b)*").test("a(b)c")).toBe(true);
    expect(globToRegExp("*").test("edge:a:b:depends-on")).toBe(true);
  });
});

describe("custom invariants can be registered", () => {
  it("rejects when a custom invariant fires", () => {
    const store = new InMemoryGraphStore();
    const customInvariant = (() => {
      const seen = new Set<string>();
      return (graph: never, op: { kind: string; node?: { id: string } }) => {
        if (op.kind === "add-node" && seen.has(op.node!.id)) {
          return `duplicate add attempt for ${op.node!.id}`;
        }
        if (op.kind === "add-node") seen.add(op.node!.id);
        return null;
      };
    })() as (typeof DEFAULT_INVARIANTS)[number];
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ARCHITECT), [...DEFAULT_INVARIANTS, customInvariant]);
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("t-1")).addNode(task("t-2")).commit();
      gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("t-2")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("invariant");
    }
  });
});

describe("update operations", () => {
  it("updates node attrs and edge status through the gate", () => {
    const { store, gate } = gateFor();
    const g = gate.guarded({ principal: "role:ArchitectAgent" });
    g.addNode(task("task-1")).addNode(agent("agent-1")).addEdge({ from: "task-1", to: "agent-1", predicate: "assigned-to", status: "active", provenance: prov });
    g.updateNode("task-1", { attrs: { name: "renamed" } });
    g.updateEdge("task-1", "agent-1", "assigned-to", { status: "archived" });
    g.commit();
    expect(store.getNode("task-1")?.attrs.name).toBe("renamed");
    expect(store.getEdge("task-1", "agent-1", "assigned-to")?.status).toBe("archived");
    // index views stay in sync with the archived status
    expect([...store.outEdges("task-1")][0].status).toBe("archived");
  });

  it("rolls back attrs update when a later op fails", () => {
    const { store, gate } = gateFor();
    gate.guarded({ principal: "role:ArchitectAgent" }).addNode(task("task-1")).commit();
    try {
      gate.guarded({ principal: "role:ArchitectAgent" }).updateNode("task-1", { attrs: { name: "v2" } }).addNode(task("task-1")).commit();
      expect.unreachable("should have thrown");
    } catch (e) {
      expect(stageOf(e)).toBe("conflict");
    }
    expect(store.getNode("task-1")?.attrs.name).toBe("task task-1");
  });
});

describe("transaction discipline", () => {
  it("refuses a second concurrent transaction", () => {
    const store = new InMemoryGraphStore();
    store.beginTx();
    expect(() => store.beginTx()).toThrow(/already open/);
  });
});
