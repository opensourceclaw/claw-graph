// claw-graph v0.1.0 — model.test.ts: Node/Edge ADT + TypeBox schema validation + predicate registry
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import {
  EDGE_PREDICATES,
  NodeTypeSchemas,
  PREDICATE_DEFS,
  VIEWS,
  edgeKey,
  validateEdge,
  validateNode,
  viewOf,
} from "../src/model";
import type { Edge, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "agent:test", action: "add", time: "2026-09-03T00:00:00Z" };

function task(id: string, attrs: Record<string, unknown> = { name: `task ${id}` }): Node {
  return { id, type: "task", attrs, provenance: prov };
}
function agent(id: string): Node {
  return { id, type: "agent", attrs: { name: id }, provenance: prov };
}
function artifact(id: string): Node {
  return { id, type: "artifact", attrs: { name: id }, provenance: prov };
}
function edge(from: string, to: string, predicate: Edge["predicate"]): Edge {
  return { from, to, predicate, status: "active", provenance: prov };
}

const resolver = (nodes: Map<string, Node>) => (id: string) => nodes.get(id)?.type;

describe("validateNode (typed Node ADT)", () => {
  it("accepts a valid typed task node", () => {
    expect(validateNode(task("task-1"))).toEqual({ valid: true, errors: [] });
  });

  it("accepts agent and artifact types", () => {
    expect(validateNode(agent("agent-1")).valid).toBe(true);
    expect(validateNode(artifact("a-1")).valid).toBe(true);
  });

  it("rejects an unregistered node type", () => {
    const bad = { id: "x", type: "weird", attrs: {}, provenance: prov } as unknown as Node;
    const r = validateNode(bad);
    expect(r.valid).toBe(false);
    expect(r.errors[0]).toContain('unregistered node type "weird"');
  });

  it("rejects attrs missing required fields (schema-driven)", () => {
    expect(validateNode(task("task-2", {})).valid).toBe(false);
  });

  it("rejects attrs with stray fields (additionalProperties: false)", () => {
    expect(validateNode(task("task-3", { name: "x", stray: 1 })).valid).toBe(false);
  });

  it("rejects missing provenance actor/time", () => {
    expect(validateNode({ ...task("t"), provenance: { actor: "", action: "add", time: "" } }).valid).toBe(false);
  });

  it("keeps provenance attached and readable", () => {
    const n = task("task-4");
    expect(n.provenance.actor).toBe("agent:test");
    expect(n.provenance.time).toBe("2026-09-03T00:00:00Z");
  });
});

describe("validateEdge (typed Edge ADT)", () => {
  const nodes = new Map<string, Node>();
  nodes.set("task-a", task("task-a"));
  nodes.set("task-b", task("task-b"));
  nodes.set("agent-e", agent("agent-e"));
  nodes.set("art-x", artifact("art-x"));

  it("accepts a valid depends-on edge between tasks", () => {
    expect(validateEdge(edge("task-a", "task-b", "depends-on"), { resolveNodeType: resolver(nodes) }).valid).toBe(true);
  });

  it("rejects an unregistered predicate", () => {
    const bad = edge("task-a", "task-b", "loves" as Edge["predicate"]);
    const r = validateEdge(bad, { resolveNodeType: resolver(nodes) });
    expect(r.valid).toBe(false);
    expect(r.errors[0]).toContain('unregistered predicate "loves"');
  });

  it("rejects domain/range violations (task → agent depends-on)", () => {
    const r = validateEdge(edge("task-a", "agent-e", "depends-on"), { resolveNodeType: resolver(nodes) });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("range"))).toBe(true);
  });

  it("rejects dangling references when a resolver is given", () => {
    const r = validateEdge(edge("task-a", "ghost", "depends-on"), { resolveNodeType: resolver(nodes) });
    expect(r.valid).toBe(false);
    expect(r.errors.some((e) => e.includes("does not exist"))).toBe(true);
  });

  it("accepts assigned-to (task → agent) per registry", () => {
    expect(validateEdge(edge("task-a", "agent-e", "assigned-to"), { resolveNodeType: resolver(nodes) }).valid).toBe(true);
  });

  it("validates structure only when no resolver is passed", () => {
    expect(validateEdge(edge("task-a", "ghost", "depends-on")).valid).toBe(true);
  });

  it("rejects invalid status and out-of-range confidence", () => {
    const bad = { ...edge("task-a", "task-b", "depends-on"), status: "gone" } as unknown as Edge;
    expect(validateEdge(bad).valid).toBe(false);
    expect(validateEdge({ ...edge("a", "b", "depends-on"), confidence: 1.5 }).valid).toBe(false);
  });
});

describe("predicate registry (single source of truth)", () => {
  it("registers all 15 MVP predicates (14 + v0.15 gated-by)", () => {
    expect(EDGE_PREDICATES).toHaveLength(15);
    expect(Object.keys(PREDICATE_DEFS)).toHaveLength(15);
  });

  it("derives VIEWS families from PREDICATE_DEFS without duplication or loss", () => {
    const flat = [...VIEWS.task, ...VIEWS.coordination, ...VIEWS.state].sort();
    expect(flat).toEqual([...EDGE_PREDICATES].sort());
    expect(new Set(flat).size).toBe(15);
    expect(VIEWS.task).toEqual(["depends-on", "parents", "parallel-to"]);
    expect(VIEWS.coordination).toEqual([
      "assigned-to", "delegates", "supervises", "verifies",
      "reports-to", "has-capability", "can-access",
    ]);
    expect(VIEWS.state).toEqual([
      "produces", "derived-from", "evidenced-by", "recovery-frontier", "gated-by",
    ]);
  });

  it("maps predicates to views via viewOf", () => {
    expect(viewOf("parallel-to")).toBe("task");
    expect(viewOf("verifies")).toBe("coordination");
    expect(viewOf("evidenced-by")).toBe("state");
  });

  it("declares symmetric and inverse metadata", () => {
    expect(PREDICATE_DEFS["parallel-to"].symmetric).toBe(true);
    expect(PREDICATE_DEFS.supervises.inverse).toBe("reports-to");
    expect(PREDICATE_DEFS["reports-to"].inverse).toBe("supervises");
    expect(PREDICATE_DEFS.verifies.domainTypes).toEqual(["agent"]);
    expect(PREDICATE_DEFS.verifies.rangeTypes).toEqual(["artifact"]);
  });

  it("node type schemas are strict records over registered types", () => {
    expect(Object.keys(NodeTypeSchemas)).toEqual(["task", "agent", "artifact"]);
  });
});

describe("edgeKey", () => {
  it("is deterministic and order-sensitive", () => {
    expect(edgeKey("a", "b", "depends-on")).toBe(edgeKey("a", "b", "depends-on"));
    expect(edgeKey("a", "b", "depends-on")).not.toBe(edgeKey("b", "a", "depends-on"));
    expect(edgeKey("a", "b", "depends-on")).not.toBe(edgeKey("a", "b", "parents"));
  });
});
