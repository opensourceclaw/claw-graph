// claw-graph v0.1.0 — integration.test.ts: one graph, three views (task/coordination/state)
//
// Builds the acceptance sample graph from the task spec and proves the
// "one graph, many views" property plus the three entry-point imports.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import {
  DefaultPermissionChecker,
  GovernedWriteGate,
  InMemoryGraphStore,
  serializeSubgraph,
  queryLineage,
  validateNode,
} from "../src/index";
import pluginEntry from "../openclaw_plugin/index";
import { graphTools } from "../pi_plugin/index";
import type { Edge, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "role:ArchitectAgent", action: "import", time: "2026-09-03T10:00:00Z" };
const ALLOW_ALL = [{ id: "INT-ALL", principal: "*", subject: "*", action: "*", allowed: true }];
const ctx = { principal: "role:ArchitectAgent" };

function task(id: string, name: string): Node {
  return { id, type: "task", attrs: { name }, provenance: prov };
}
function agent(id: string, name: string, role?: string): Node {
  return { id, type: "agent", attrs: role ? { name, role } : { name }, provenance: prov };
}
function artifact(id: string, name: string): Node {
  return { id, type: "artifact", attrs: { name }, provenance: prov };
}
function e(from: string, to: string, predicate: Edge["predicate"]) {
  return { from, to, predicate, status: "active" as const, provenance: prov };
}

/** devclaw-flavored sample: a release task with agents, artifacts, and lineage. */
function buildSampleGraph() {
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
  const g = gate.guarded(ctx);

  // task-view: release decomposition + dependency + parallel work
  g.addNode(task("task-release", "claw-mem v7.5.1 release"))
    .addNode(task("task-package", "package & publish"))
    .addNode(task("task-regression", "regression suite"))
    .addNode(task("task-docs", "changelog & docs"));
  g.addEdge(e("task-release", "task-package", "parents"))
    .addEdge(e("task-release", "task-regression", "parents"))
    .addEdge(e("task-release", "task-docs", "parents"))
    .addEdge(e("task-regression", "task-package", "depends-on"))
    .addEdge(e("task-docs", "task-package", "depends-on"))
    .addEdge(e("task-regression", "task-docs", "parallel-to"));

  // coordination-view: supervision, delegation, assignment, verification
  g.addNode(agent("agent-architect", "Friday", "ArchitectAgent"))
    .addNode(agent("agent-code", "Jarvis", "CodeAgent"))
    .addNode(agent("agent-test", "Edith", "TestAgent"))
    .addNode(artifact("art-report", "test report"));
  g.addEdge(e("agent-architect", "agent-code", "supervises"))
    .addEdge(e("agent-architect", "agent-test", "supervises"))
    .addEdge(e("agent-architect", "agent-code", "delegates"))
    .addEdge(e("task-package", "agent-code", "assigned-to"))
    .addEdge(e("task-regression", "agent-test", "assigned-to"))
    .addEdge(e("agent-test", "art-report", "verifies"));

  // state-view: production lineage + evidence
  g.addNode(artifact("art-package", "tarball"))
    .addNode(artifact("art-commit", "main commit"))
    .addNode(artifact("art-spec", "release checklist"));
  g.addEdge(e("agent-code", "art-package", "produces"))
    .addEdge(e("art-package", "art-commit", "derived-from"))
    .addEdge(e("art-report", "art-spec", "evidenced-by"));
  g.commit();
  return store;
}

describe("one graph, three views — sample acceptance graph", () => {
  it("task-view: parents decomposition + depends-on chain", () => {
    const store = buildSampleGraph();
    const text = serializeSubgraph(store, { center: "task-release", view: "task" }).text;
    expect(text).toContain("(task-release, parents, task-package)");
    expect(text).toContain("(task-release, parents, task-regression)");
    expect(text).toContain("(task-regression, depends-on, task-package)");
  });

  it("coordination-view: assigned-to / delegates / supervises / verifies", () => {
    const store = buildSampleGraph();
    const text = serializeSubgraph(store, { center: "agent-architect", view: "coordination" }).text;
    expect(text).toContain("(agent-architect, supervises, agent-code)");
    expect(text).toContain("(agent-architect, delegates, agent-code)");
    const byTask = serializeSubgraph(store, { center: "task-package", view: "coordination" }).text;
    expect(byTask).toContain("(task-package, assigned-to, agent-code)");
    const verified = serializeSubgraph(store, { center: "agent-test", view: "coordination" }).text;
    expect(verified).toContain("(agent-test, verifies, art-report)");
  });

  it("state-view: produces / derived-from / evidenced-by lineage queries", () => {
    const store = buildSampleGraph();
    const fwd = queryLineage(store, { start: "agent-code", direction: "forward" });
    expect(fwd.nodes).toEqual(["art-package", "art-commit"]);
    const bwd = queryLineage(store, { start: "art-report", direction: "backward" });
    expect(bwd.nodes).toEqual(["art-spec"]);
    const state = serializeSubgraph(store, { center: "art-package", view: "state" }).text;
    expect(state).toContain("(art-package, derived-from, art-commit)");
  });

  it("the same store serves every view (no partition)", () => {
    const store = buildSampleGraph();
    const all = serializeSubgraph(store, { center: "agent-code" });
    // crosses view families in one undirected neighborhood
    expect(all.text).toContain("(agent-code, produces, art-package)");
    expect(all.text).toContain("(agent-architect, supervises, agent-code)");
    expect(all.text).toContain("(task-package, assigned-to, agent-code)");
  });
});

describe("entry points are importable", () => {
  it("library entry (src/index.ts) exports the core API", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(ctx).addNode(task("task-1", "t1")).commit();
    expect(validateNode(task("task-1", "t1")).valid).toBe(true);
    expect(store.getNode("task-1")).toBeDefined();
    expect(serializeSubgraph(store, { center: "task-1" }).text).toBe("");
  });

  it("plugin entry (openclaw_plugin/index.ts) is importable", () => {
    expect(pluginEntry.id).toBe("claw-graph");
  });

  it("pi entry (pi_plugin/index.ts) exports graphTools as AgentTool[]", () => {
    expect(graphTools.length).toBe(7);
    expect(graphTools[0].name).toBe("graph_write");
    expect(typeof graphTools[0].execute).toBe("function");
    expect(graphTools.map((t) => t.name)).toEqual([
      "graph_write",
      "graph_query_subgraph",
      "graph_lineage_walk",
      "graph_audit_read",
      "graph_query_multi",
      "graph_community",
      "graph_trace",
    ]);
  });
});
