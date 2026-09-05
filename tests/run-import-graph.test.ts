// claw-graph v0.9 — render + governed-write tests (run-import T3): canonical
// task graph shape, pipeline-scoped naming, zero-edge stage-snapshot, gate
// import under RUN_IMPORT_PRINCIPAL, re-import conflict, default-deny.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import type { AuditStore } from "../src/audit";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { GraphStore } from "../src/store";
import { InMemoryGraphStore } from "../src/store";
import type { Edge, Node } from "../src/model";
import { traceEvidence } from "../src/evidence";
import { querySubgraphs } from "../src/query";
import {
  DEVCLAW_RUN_FIXTURES,
  RUN_IMPORT_PRINCIPAL,
  generateRunWrites,
  parseDevclawRun,
  runImportPermissionRules,
} from "../src/run_import";
import { DEVCLAW_ROLE_MAP_SNAPSHOT } from "../src/role_map/devclaw-snapshot";
import { ROLE_MAP_PRINCIPAL, generateRoleMapWrites, roleMapPermissionRules } from "../src/role_map/role-map";

const FIXED_TIME = "2026-09-04T12:00:00.000Z";

interface RunHarness {
  store: GraphStore;
  audit: AuditStore;
  gate: GovernedWriteGate;
}

function harness(): RunHarness {
  const audit = new InMemoryAuditStore();
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(
    store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
    audit
  );
  return { store, audit, gate };
}

function importRaw(h: RunHarness, raw: Record<string, unknown>, source: string): void {
  const parsed = parseDevclawRun(raw);
  expect(parsed.ok).toBe(true);
  const { nodes, edges } = generateRunWrites(parsed, { time: FIXED_TIME, source });
  const guard = h.gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
  for (const n of nodes) guard.addNode(n);
  for (const e of edges) guard.addEdge(e);
  guard.commit();
}

describe("canonical graph shape (D2)", () => {
  it("substage-chain: run root + 13 event nodes, 13 depends-on edges (head→root + 12)", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const ids = Array.from(h.store.nodes()).map((n) => n.id).sort();
    expect(ids).toHaveLength(14);
    expect(ids[0]).toBe("pipeline:e2e-full");
    expect(ids).toContain("pipeline:e2e-full:requirements");
    expect(ids).toContain("pipeline:e2e-full:git-commit");
    expect(ids).not.toContain("stage:PLAN"); // no role-map namespace pollution
    const edges = Array.from(h.store.edges());
    expect(edges).toHaveLength(13);
    // chain head depends-on the run root
    expect(edges.some((e) => e.from === "pipeline:e2e-full:requirements" && e.to === "pipeline:e2e-full")).toBe(true);
    // progression: to depends-on from
    expect(
      edges.some((e) => e.from === "pipeline:e2e-full:architecture" && e.to === "pipeline:e2e-full:requirements")
    ).toBe(true);
    expect(
      edges.some((e) => e.from === "pipeline:e2e-full:git-commit" && e.to === "pipeline:e2e-full:acceptance")
    ).toBe(true);
  });

  it("stage-history: run root + PLAN + CODE, PLAN head depends-on root, CODE depends-on PLAN", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.stageHistory, "fixture:stageHistory");
    const ids = Array.from(h.store.nodes()).map((n) => n.id).sort();
    expect(ids).toEqual(["pipeline:pipeline-20260810-rc20", "pipeline:pipeline-20260810-rc20:CODE", "pipeline:pipeline-20260810-rc20:PLAN"]);
    const edges = Array.from(h.store.edges());
    expect(edges).toHaveLength(2);
    expect(edges.some((e) => e.from === "pipeline:pipeline-20260810-rc20:PLAN" && e.to === "pipeline:pipeline-20260810-rc20")).toBe(true);
    expect(edges.some((e) => e.from === "pipeline:pipeline-20260810-rc20:CODE" && e.to === "pipeline:pipeline-20260810-rc20:PLAN")).toBe(true);
  });

  it("stage-snapshot: nodes only, ZERO edges (explicit noise guard)", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.stageSnapshot, "fixture:stageSnapshot");
    const nodes = Array.from(h.store.nodes());
    expect(nodes).toHaveLength(10); // run root + 9 stages
    expect(Array.from(h.store.edges())).toHaveLength(0);
    const plan = nodes.find((n) => n.id === "pipeline:pipeline-clawgraph-v090:PLAN");
    expect(plan?.attrs).toEqual({ name: "PLAN", status: "in_progress" });
    const root = nodes.find((n) => n.id === "pipeline:pipeline-clawgraph-v090");
    expect(root?.attrs).toEqual({ name: "pipeline-clawgraph-v090", status: "in_progress" });
  });

  it("single-event chain (empty history + current substage) still attaches to the run root", () => {
    const h = harness();
    importRaw(h, { pipelineId: "p-now", subStageHistory: [], currentSubStage: "detailed-design" }, "fixture:single");
    const edges = Array.from(h.store.edges());
    expect(edges).toHaveLength(1);
    expect(edges[0]).toMatchObject({
      from: "pipeline:p-now:detailed-design",
      to: "pipeline:p-now",
      predicate: "depends-on",
    });
  });

  it("unknown face / ok:false parse → generateRunWrites yields empty writes", () => {
    const parsed = parseDevclawRun({ pipelineId: "mystery" });
    expect(generateRunWrites(parsed)).toEqual({ nodes: [], edges: [] });
    const bad = parseDevclawRun({ subStageHistory: [] });
    expect(generateRunWrites(bad)).toEqual({ nodes: [], edges: [] });
  });
});

describe("provenance + determinism", () => {
  it("every node/edge carries import provenance under RUN_IMPORT_PRINCIPAL", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const expected = {
      actor: RUN_IMPORT_PRINCIPAL,
      action: "import",
      time: FIXED_TIME,
      source: "fixture:substageChain",
    };
    for (const n of Array.from(h.store.nodes())) expect(n.provenance).toEqual(expected);
    for (const e of Array.from(h.store.edges())) expect(e.provenance).toEqual(expected);
  });

  it("deterministic: same raw re-parsed + re-generated deep-equals (injected time)", () => {
    const a = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain), { time: FIXED_TIME, source: "x" });
    const b = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain), { time: FIXED_TIME, source: "x" });
    expect(a).toEqual(b);
    const sa = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.stageSnapshot), { time: FIXED_TIME, source: "x" });
    const sb = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.stageSnapshot), { time: FIXED_TIME, source: "x" });
    expect(sa).toEqual(sb);
    // stage-snapshot writes are pure nodes in declared key order
    expect(sa.nodes.map((n) => n.id).slice(0, 3)).toEqual([
      "pipeline:pipeline-clawgraph-v090",
      "pipeline:pipeline-clawgraph-v090:PLAN",
      "pipeline:pipeline-clawgraph-v090:CODE",
    ]);
  });
});

describe("governed import (D4)", () => {
  it("audit records every write with principal = RUN_IMPORT_PRINCIPAL", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const entries = h.audit.readAudit({});
    // 14 add-node + 13 add-edge = 27 governed writes, one tx
    expect(entries).toHaveLength(27);
    expect(entries.every((e) => e.principal === RUN_IMPORT_PRINCIPAL)).toBe(true);
    expect(entries.filter((e) => e.action === "add-edge")).toHaveLength(13);
    expect(entries.every((e) => e.action === "add-node" || e.action === "add-edge")).toBe(true);
  });

  it("re-import of the same run is rejected (conflict, not upsert) — first import intact", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    expect(() => importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain")).toThrow(/conflict|exists|Duplicate/);
    expect(Array.from(h.store.nodes())).toHaveLength(14);
    expect(Array.from(h.store.edges())).toHaveLength(13);
  });

  it("default-deny: every other principal is rejected for the same ops", () => {
    const h = harness();
    const writes = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain), { time: FIXED_TIME, source: "x" });
    const guard = h.gate.guarded({ principal: "role:AgentUser" });
    expect(() => guard.addNode(writes.nodes[0])).toThrow(/denied|permission|not allowed/);
    // nothing was written
    expect(Array.from(h.store.nodes())).toHaveLength(0);
  });
});

describe("queryability (D5 prove face)", () => {
  it("querySubgraphs view:task from the run root sees the whole progression chain", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const result = querySubgraphs(h.store, { centers: ["pipeline:e2e-full"], hops: 20, view: "task" });
    const triples = result.subgraphs[0].triples;
    expect(triples.some((t) => t.subject === "pipeline:e2e-full:architecture" && t.predicate === "depends-on" && t.object === "pipeline:e2e-full:requirements")).toBe(true);
    expect(triples.some((t) => t.subject === "pipeline:e2e-full:git-commit" && t.object === "pipeline:e2e-full:acceptance")).toBe(true);
    expect(triples.some((t) => t.subject === "pipeline:e2e-full:requirements" && t.object === "pipeline:e2e-full")).toBe(true);
  });

  it("traceEvidence on one event node answers provenance (who imported, from where)", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const ev = traceEvidence(h.store, { node: "pipeline:e2e-full:git-commit" });
    expect(ev.found).toBe(true);
    expect(ev.kind).toBe("node");
    expect(ev.provenance).toEqual({
      actor: RUN_IMPORT_PRINCIPAL,
      action: "import",
      time: FIXED_TIME,
      source: "fixture:substageChain",
    });
    if (ev.kind === "node" && ev.entity) {
      expect(ev.entity).toMatchObject({ attrs: { name: "git-commit" } });
    }
    const missing = traceEvidence(h.store, { node: "pipeline:e2e-full:deploy" });
    expect(missing.found).toBe(false);
  });
});

describe("narrative demo shape (T4, D5 fixed form)", () => {
  it("e2e-full: 13 event tasks + run root; exact head edge + 12 chain edges enumerated", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const nodes = Array.from(h.store.nodes());
    const events = nodes.filter((n) => n.id !== "pipeline:e2e-full");
    expect(events).toHaveLength(13);
    expect(events.every((n) => n.type === "task" && typeof n.attrs.name === "string")).toBe(true);
    expect(events.map((n) => n.attrs.name)).toEqual([
      "requirements", "architecture", "iteration-planning", "detailed-design", "design-review",
      "implementation", "code-review", "unit-test", "testing", "e2e-scenarios",
      "performance-test", "acceptance", "git-commit",
    ]);
    const chain: string[] = [];
    for (const e of Array.from(h.store.edges())) {
      if (e.to === "pipeline:e2e-full") continue; // the single head edge
      chain.push(`${e.from} depends-on ${e.to}`);
    }
    expect(chain).toEqual([
      "pipeline:e2e-full:architecture depends-on pipeline:e2e-full:requirements",
      "pipeline:e2e-full:iteration-planning depends-on pipeline:e2e-full:architecture",
      "pipeline:e2e-full:detailed-design depends-on pipeline:e2e-full:iteration-planning",
      "pipeline:e2e-full:design-review depends-on pipeline:e2e-full:detailed-design",
      "pipeline:e2e-full:implementation depends-on pipeline:e2e-full:design-review",
      "pipeline:e2e-full:code-review depends-on pipeline:e2e-full:implementation",
      "pipeline:e2e-full:unit-test depends-on pipeline:e2e-full:code-review",
      "pipeline:e2e-full:testing depends-on pipeline:e2e-full:unit-test",
      "pipeline:e2e-full:e2e-scenarios depends-on pipeline:e2e-full:testing",
      "pipeline:e2e-full:performance-test depends-on pipeline:e2e-full:e2e-scenarios",
      "pipeline:e2e-full:acceptance depends-on pipeline:e2e-full:performance-test",
      "pipeline:e2e-full:git-commit depends-on pipeline:e2e-full:acceptance",
    ]);
  });

  it("hops grow outward from the run root: hops:1 head edge only, hops:20 the full 13-edge chain", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const at = (hops: number) =>
      querySubgraphs(h.store, { centers: ["pipeline:e2e-full"], hops, view: "task" }).subgraphs[0].triples;
    expect(at(1)).toHaveLength(1);
    expect(at(1)[0]).toMatchObject({ subject: "pipeline:e2e-full:requirements", object: "pipeline:e2e-full" });
    expect(at(2)).toHaveLength(2); // + architecture depends-on requirements
    expect(at(3)).toHaveLength(3); // + iteration-planning depends-on architecture
    expect(at(20)).toHaveLength(13);
  });

  it("traceEvidence narrative text locks the D5 demo line", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.substageChain, "fixture:substageChain");
    const ev = traceEvidence(h.store, { node: "pipeline:e2e-full:git-commit" });
    expect(ev.found).toBe(true);
    expect(ev.text).toEqual(
      "node pipeline:e2e-full:git-commit (task) created by role:run-import-adapter [import] at " +
        "2026-09-04T12:00:00.000Z (source: fixture:substageChain)"
    );
  });
});

// ── v0.10: executor-ledger coordination render (D3) ─────────────────────

describe("executor-ledger coordination render (D3)", () => {
  const ledger = DEVCLAW_RUN_FIXTURES.executorLedger;

  it("single import (default): persona nodes self-produced, one assigned-to edge per executor event", () => {
    const h = harness();
    importRaw(h, ledger, "fixture:executorLedger");
    const nodes = Array.from(h.store.nodes());
    expect(nodes).toHaveLength(11); // run root + 8 events + persona:friday/jarvis
    const jarvis = nodes.find((n) => n.id === "persona:jarvis");
    expect(jarvis).toBeDefined();
    expect(jarvis?.type).toBe("agent");
    expect(jarvis?.attrs).toEqual({ name: "Jarvis" }); // no role: no canonical source (D3)
    expect(nodes.find((n) => n.id === "persona:friday")?.attrs).toEqual({ name: "Friday" });
    const edges = Array.from(h.store.edges());
    expect(edges).toHaveLength(8);
    expect(edges.every((e) => e.predicate === "assigned-to")).toBe(true);
    expect(
      edges.some((e) => e.from === "pipeline:pipeline-clawgraph-v0100:detailed-design" && e.to === "persona:jarvis")
    ).toBe(true);
    expect(
      edges.some((e) => e.from === "pipeline:pipeline-clawgraph-v0100:requirements" && e.to === "persona:friday")
    ).toBe(true);
    expect(
      edges.some((e) => e.from === "pipeline:pipeline-clawgraph-v0100:unit-test" && e.to === "persona:jarvis")
    ).toBe(true);
  });

  it("test executor resolves to persona:edith (role-map namespace bridge, E5)", () => {
    const raw = {
      pipelineId: "p-test-exec",
      currentSubStage: "testing",
      subStages: { TEST: { testing: { status: "completed", executor: "test", completedAt: 5 } } },
    };
    const h = harness();
    importRaw(h, raw, "inline:test-exec");
    const ids = Array.from(h.store.nodes()).map((n) => n.id);
    expect(ids).toContain("persona:edith");
    expect(ids).not.toContain("persona:test");
    const edith = h.store.getNode("persona:edith");
    expect(edith?.attrs).toEqual({ name: "Edith" });
    expect(
      Array.from(h.store.edges()).some((e) => e.from === "pipeline:p-test-exec:testing" && e.to === "persona:edith")
    ).toBe(true);
  });

  it("personaNodes:false → edges only, no persona nodes (combined-graph opt-out)", () => {
    const parsed = parseDevclawRun(ledger);
    const { nodes, edges } = generateRunWrites(parsed, {
      time: FIXED_TIME,
      source: "x",
      personaNodes: false,
    });
    expect(nodes).toHaveLength(9); // run root + 8 events, no personas
    expect(nodes.some((n) => n.id.startsWith("persona:"))).toBe(false);
    expect(edges).toHaveLength(8);
    expect(edges.every((e) => e.predicate === "assigned-to")).toBe(true);
  });

  it("unknown executor → parse warns, render emits neither persona nor edge (fail-closed)", () => {
    const raw = {
      pipelineId: "p-bad",
      subStages: { PLAN: { requirements: { status: "completed", executor: "bob", completedAt: 5 } } },
    };
    const parsed = parseDevclawRun(raw);
    expect(parsed.warnings).toEqual(["unsupported executor bob; coordination edge omitted"]);
    const { nodes, edges } = generateRunWrites(parsed, { time: FIXED_TIME, source: "x" });
    expect(nodes).toHaveLength(2); // run root + event, no persona
    expect(edges).toHaveLength(0);
  });

  it("degraded fixture (no executors) → events import, zero assigned-to edges", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.executorLedgerDegraded, "fixture:executorLedgerDegraded");
    expect(Array.from(h.store.nodes())).toHaveLength(9); // run root + 8 events
    expect(Array.from(h.store.edges())).toHaveLength(0);
  });

  it("re-import of the same ledger is rejected (conflict, not upsert)", () => {
    const h = harness();
    importRaw(h, ledger, "fixture:executorLedger");
    expect(() => importRaw(h, ledger, "fixture:executorLedger")).toThrow(/conflict|exists|Duplicate/);
    expect(Array.from(h.store.nodes())).toHaveLength(11);
    expect(Array.from(h.store.edges())).toHaveLength(8);
  });

  it("deterministic: same raw re-parsed + re-generated deep-equals (injected time)", () => {
    const a = generateRunWrites(parseDevclawRun(ledger), { time: FIXED_TIME, source: "x" });
    const b = generateRunWrites(parseDevclawRun(ledger), { time: FIXED_TIME, source: "x" });
    expect(a).toEqual(b);
    const c = generateRunWrites(parseDevclawRun(ledger), {
      time: FIXED_TIME,
      source: "x",
      personaNodes: false,
    });
    expect(c).toEqual(generateRunWrites(parseDevclawRun(ledger), { time: FIXED_TIME, source: "x", personaNodes: false }));
  });

  it("audit: one tx records every node + edge write under RUN_IMPORT_PRINCIPAL", () => {
    const h = harness();
    importRaw(h, ledger, "fixture:executorLedger");
    const entries = h.audit.readAudit({});
    expect(entries).toHaveLength(19); // 11 add-node + 8 add-edge
    expect(entries.every((e) => e.principal === RUN_IMPORT_PRINCIPAL)).toBe(true);
    expect(entries.filter((e) => e.action === "add-edge")).toHaveLength(8);
  });
});

// ── v0.10: executor-ledger prove narrative (T4, D4 fixed form) ───────────

describe("executor-ledger prove narrative (T4, D4 fixed form)", () => {
  it("traceEvidence on a ledger event node + its assigned-to edge answers the same import principal", () => {
    const h = harness();
    importRaw(h, DEVCLAW_RUN_FIXTURES.executorLedger, "fixture:executorLedger");
    const node = traceEvidence(h.store, { node: "pipeline:pipeline-clawgraph-v0100:detailed-design" });
    expect(node.found).toBe(true);
    expect(node.kind).toBe("node");
    expect(node.provenance).toEqual({
      actor: RUN_IMPORT_PRINCIPAL,
      action: "import",
      time: FIXED_TIME,
      source: "fixture:executorLedger",
    });
    // D4 fixed narrative line — created by role:run-import-adapter [import]
    expect(node.text).toEqual(
      "node pipeline:pipeline-clawgraph-v0100:detailed-design (task) created by role:run-import-adapter [import] " +
        "at 2026-09-04T12:00:00.000Z (source: fixture:executorLedger)"
    );
    const edge = traceEvidence(h.store, {
      edge: { from: "pipeline:pipeline-clawgraph-v0100:detailed-design", to: "persona:jarvis", predicate: "assigned-to" },
    });
    expect(edge.found).toBe(true);
    expect(edge.kind).toBe("edge");
    expect(edge.text).toEqual(
      "edge pipeline:pipeline-clawgraph-v0100:detailed-design -assigned-to-> persona:jarvis created by " +
        "role:run-import-adapter [import] at 2026-09-04T12:00:00.000Z (source: fixture:executorLedger)"
    );
  });
});

describe("combined repo: role-map + run-import (D3 two orders)", () => {
  interface Combined {
    store: GraphStore;
    audit: AuditStore;
    roleGate: GovernedWriteGate;
    runGate: GovernedWriteGate;
  }

  function combinedHarness(): Combined {
    const audit = new InMemoryAuditStore();
    const store = new InMemoryGraphStore();
    const roleGate = new GovernedWriteGate(
      store,
      new DefaultPermissionChecker(roleMapPermissionRules()),
      DEFAULT_INVARIANTS,
      audit
    );
    const runGate = new GovernedWriteGate(
      store,
      new DefaultPermissionChecker(runImportPermissionRules()),
      DEFAULT_INVARIANTS,
      audit
    );
    return { store, audit, roleGate, runGate };
  }

  function roleMapImport(c: Combined): void {
    const { nodes, edges } = generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT, { time: FIXED_TIME });
    const guard = c.roleGate.guarded({ principal: ROLE_MAP_PRINCIPAL });
    for (const n of nodes) guard.addNode(n);
    for (const e of edges) guard.addEdge(e);
    guard.commit();
  }

  function runLedgerImport(c: Combined, opts?: { personaNodes?: boolean }): void {
    const { nodes, edges } = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.executorLedger), {
      time: FIXED_TIME,
      source: "fixture:executorLedger",
      ...opts,
    });
    const guard = c.runGate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
    for (const n of nodes) guard.addNode(n);
    for (const e of edges) guard.addEdge(e);
    guard.commit();
  }

  it("role-map first → run-import personaNodes:false: coordination hops reach the role-map chain", () => {
    const c = combinedHarness();
    roleMapImport(c);
    runLedgerImport(c, { personaNodes: false });
    // center = the event node (D4 execution note: the ledger face has no
    // depends-on edges, so the run root is isolated; coordination centers sit
    // on event nodes — hops 1 reaches the persona, hops 2 the role-map chain)
    const res = querySubgraphs(c.store, {
      centers: ["pipeline:pipeline-clawgraph-v0100:detailed-design"],
      view: "coordination",
      hops: 2,
    });
    const ts = res.subgraphs[0].triples;
    expect(
      ts.some(
        (t) =>
          t.subject === "pipeline:pipeline-clawgraph-v0100:detailed-design" &&
          t.predicate === "assigned-to" &&
          t.object === "persona:jarvis"
      )
    ).toBe(true);
    // role-map delegation chain visible in the same hop radius
    expect(
      ts.some((t) => t.subject === "persona:jarvis" && t.predicate === "has-capability" && t.object === "role:Coder")
    ).toBe(true);
    // role-map owns every persona (all 5 in the snapshot): canonical attrs, no
    // run-import duplicates — personaNodes:false produced edges only
    expect(c.store.getNode("persona:jarvis")?.attrs).toEqual({ name: "Jarvis", role: "Coder" });
    expect(c.store.getNode("persona:edith")?.attrs).toEqual({ name: "Edith", role: "Tester" });
    // and no assigned-to edge for a persona this run never touched
    expect(
      ts.some((t) => t.subject.startsWith("pipeline:pipeline-clawgraph-v0100:") && t.object === "persona:edith")
    ).toBe(false);
  });

  it("run-import first (self-produced personas) → role-map second conflicts, whole tx rejected", () => {
    const c = combinedHarness();
    runLedgerImport(c);
    expect(() => roleMapImport(c)).toThrow(/conflict|exists|Duplicate/);
    // role-map's tx rolled back — run-import graph intact, no role-map nodes
    expect(c.store.getNode("persona:friday")).toBeDefined(); // run-import's own (attrs {name})
    expect(c.store.getNode("role:Coder")).toBeUndefined(); // role-map never landed
  });

  it("same-store re-import via the run gate conflicts (per-gate isolation)", () => {
    const c = combinedHarness();
    roleMapImport(c);
    runLedgerImport(c, { personaNodes: false });
    expect(() => runLedgerImport(c, { personaNodes: false })).toThrow(/conflict|exists|Duplicate/);
  });

  it("D4 demo: coordination hops2 sees task→persona and the role-map chain in one view", () => {
    // Fixed demo shape (design D4, center on the event node — D4 execution
    // note: the ledger face has no depends-on edges, so coordination centers
    // sit on events, not the isolated run root). The BFS is undirected: hops2
    // also reaches jarvis's other CODE events via the persona hub — honest,
    // the demo center answers "what is this task's executor doing here".
    // stage:CODE (hop 3) stays out — both endpoints must sit in radius:
    // querySubgraphs view:coordination hops:2 center:pipeline:pipeline-clawgraph-v0100:detailed-design
    // → (pipeline:pipeline-clawgraph-v0100:detailed-design, assigned-to, persona:jarvis)
    //   (persona:jarvis, has-capability, role:Coder)      # role-map first, same repo
    //   (pipeline:pipeline-clawgraph-v0100:implementation, assigned-to, persona:jarvis)
    //   (pipeline:pipeline-clawgraph-v0100:unit-test, assigned-to, persona:jarvis)
    const c = combinedHarness();
    roleMapImport(c);
    runLedgerImport(c, { personaNodes: false });
    const res = querySubgraphs(c.store, {
      centers: ["pipeline:pipeline-clawgraph-v0100:detailed-design"],
      view: "coordination",
      hops: 2,
    });
    expect(res.subgraphs[0].text).toEqual(
      "(pipeline:pipeline-clawgraph-v0100:detailed-design, assigned-to, persona:jarvis)\n" +
        "(persona:jarvis, has-capability, role:Coder)\n" +
        "(pipeline:pipeline-clawgraph-v0100:implementation, assigned-to, persona:jarvis)\n" +
        "(pipeline:pipeline-clawgraph-v0100:unit-test, assigned-to, persona:jarvis)"
    );
  });
});
