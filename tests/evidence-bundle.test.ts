// claw-graph v0.11 — evidence package T2: registry snapshot + graph-side
// aggregation. F1 devclawRun980 (v9.8.0 five-role closed loop, 19 events)
// through the governed gate, then gatherRunEvidence: registry definition
// order (never insertion order), persona→executor inversion (test→edith),
// importedAt = provenance.time, auditSeq = first add-node (absent without
// audit injection). E2/E3 honesty: no completedAt is ever synthesized from
// the graph.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import type { AuditStore } from "../src/audit";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { GraphStore } from "../src/store";
import { InMemoryGraphStore } from "../src/store";
import {
  DEVCLAW_RUN_FIXTURES,
  RUN_IMPORT_PRINCIPAL,
  generateRunWrites,
  parseDevclawRun,
  runImportPermissionRules,
} from "../src/run_import";
import { SUBSTAGE_REGISTRY, gatherRunEvidence } from "../src/evidence_bundle";

const FIXED_TIME = "2026-09-05T02:00:00.000Z";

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

/** Import a raw run at FIXED_TIME. Returns the run root node id. */
function importRun(h: RunHarness, raw: Record<string, unknown>, source: string): string {
  const parsed = parseDevclawRun(raw);
  expect(parsed.ok).toBe(true);
  const { nodes, edges } = generateRunWrites(parsed, { time: FIXED_TIME, source });
  const guard = h.gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
  for (const n of nodes) guard.addNode(n);
  for (const e of edges) guard.addEdge(e);
  guard.commit();
  return `pipeline:${parsed.pipelineId}`;
}

// Registry order expectations shared by several tests. F1 closes the run at
// RELEASE (registry prefix): PLAN 3+CODE 5+BUILD 3+TEST 4+RELEASE 4 = the
// first 19 registry entries in definition order.
const F1_REGISTRY_ORDER = SUBSTAGE_REGISTRY.slice(0, 19).map((s) => s.id);

describe("SUBSTAGE_REGISTRY snapshot (T2, erratum-ruled 27)", () => {
  it("holds all 27 devclaw v9.8.0 substages — e2e-scenarios included (TEST 4)", () => {
    expect(SUBSTAGE_REGISTRY).toHaveLength(27);
    const ids = SUBSTAGE_REGISTRY.map((s) => s.id);
    // first + last per machine parse of devclaw tag 90b0b38c
    expect(ids[0]).toBe("requirements");
    expect(ids[ids.length - 1]).toBe("rsi-trigger");
    expect(ids).toContain("e2e-scenarios");
    expect(ids).toContain("acceptance");
  });

  it("stage buckets: PLAN 3 / CODE 5 / BUILD 3 / TEST 4 / RELEASE 4 / DEPLOY 2 / OPERATE 2 / OBSERVE 2 / GOVERN 2", () => {
    const counts = new Map<string, number>();
    for (const s of SUBSTAGE_REGISTRY) counts.set(s.stage, (counts.get(s.stage) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({
      PLAN: 3,
      CODE: 5,
      BUILD: 3,
      TEST: 4,
      RELEASE: 4,
      DEPLOY: 2,
      OPERATE: 2,
      OBSERVE: 2,
      GOVERN: 2,
    });
    const testIds = SUBSTAGE_REGISTRY.filter((s) => s.stage === "TEST").map((s) => s.id);
    expect(testIds).toEqual(["testing", "e2e-scenarios", "performance-test", "acceptance"]);
  });

  it("evidence-question coverage: exactly 7 of 27, one question per covered id", () => {
    const asked = SUBSTAGE_REGISTRY.filter((s) => s.question !== undefined);
    expect(asked).toHaveLength(7);
    expect(new Set(asked.map((s) => s.question))).toEqual(new Set(["design", "implement", "accept", "approve", "release"]));
    const byId = Object.fromEntries(asked.map((s) => [s.id, s.question]));
    expect(byId).toEqual({
      "detailed-design": "design",
      implementation: "implement",
      testing: "accept",
      acceptance: "accept",
      "release-approval": "approve",
      "github-release": "release",
      "npm-publish": "release",
    });
  });

  it("registry covers devclaw's full chain from requirements to rsi-trigger, no duplicate ids", () => {
    const ids = SUBSTAGE_REGISTRY.map((s) => s.id);
    expect(new Set(ids).size).toBe(27);
    // nextSubStage links the machine parse confirmed inside devclaw v9.8.0
    expect(ids).toContain("security-scan");
    expect(ids.indexOf("security-scan")).toBeLessThan(ids.indexOf("testing"));
    expect(ids.indexOf("testing")).toBeLessThan(ids.indexOf("e2e-scenarios"));
    expect(ids.indexOf("e2e-scenarios")).toBeLessThan(ids.indexOf("performance-test"));
    expect(ids.indexOf("acceptance")).toBeLessThan(ids.indexOf("git-commit"));
  });
});

describe("gatherRunEvidence on F1 devclawRun980 (T2)", () => {
  it("returns the full 19-event closed loop in registry definition order", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });

    expect(ev.events).toHaveLength(19);
    expect(ev.unknownSubstages).toEqual([]);
    // registry definition order — the whole event sequence is a registry prefix
    expect(ev.events.map((e) => e.substage)).toEqual(F1_REGISTRY_ORDER);
    // stage sequence: PLAN 3 + CODE 5 + BUILD 3 + TEST 4 + RELEASE 4
    expect(ev.events.map((e) => e.stage)).toEqual([
      ...Array(3).fill("PLAN"),
      ...Array(5).fill("CODE"),
      ...Array(3).fill("BUILD"),
      ...Array(4).fill("TEST"),
      ...Array(4).fill("RELEASE"),
    ]);
  });

  it("status comes from node attrs; completedAt is NEVER synthesized (E2/E3 honesty)", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    for (const e of ev.events) {
      expect(e.status).toBe("completed");
      expect(e).not.toHaveProperty("completedAt");
      expect(e.graph).not.toHaveProperty("completedAt");
    }
  });

  it("persona→executor inversion: all five roles resolve (test→edith bijection locked)", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    const bySub = Object.fromEntries(ev.events.map((e) => [e.substage, e]));
    // PLAN → friday, TEST → test via persona:edith, RELEASE → karen/peter
    expect(bySub.requirements).toMatchObject({ executor: "friday", persona: "friday" });
    expect(bySub["detailed-design"]).toMatchObject({ executor: "jarvis", persona: "jarvis" });
    expect(bySub["design-review"]).toMatchObject({ executor: "friday", persona: "friday" });
    expect(bySub.testing).toMatchObject({ executor: "test", persona: "edith" });
    expect(bySub.acceptance).toMatchObject({ executor: "test", persona: "edith" });
    expect(bySub["git-commit"]).toMatchObject({ executor: "friday", persona: "friday" });
    expect(bySub["release-approval"]).toMatchObject({ executor: "peter", persona: "peter" });
    expect(bySub["github-release"]).toMatchObject({ executor: "karen", persona: "karen" });
    expect(bySub["npm-publish"]).toMatchObject({ executor: "karen", persona: "karen" });
    // full set check: all 19 events carry an executor (ledger wrote them all)
    expect(ev.events.every((e) => e.executor !== undefined && e.persona !== undefined)).toBe(true);
  });

  it("importedAt = node provenance.time (FIXED_TIME batch); run root carries the same", () => {
    const h = harness();
    const rootId = importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.importedAt).toBe(FIXED_TIME);
    expect(h.store.getNode(rootId)?.provenance.time).toBe(FIXED_TIME);
    for (const e of ev.events) expect(e.graph.importedAt).toBe(FIXED_TIME);
  });

  it("auditSeq = seq of the entity's first add-node; degraded to absent when audit is not injected", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const withAudit = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    for (const e of withAudit.events) {
      const records = h.audit.readAudit({ entity: `node:${e.graph.nodeId}`, action: "add-node" });
      expect(records).toHaveLength(1);
      expect(e.graph.auditSeq).toBe(records[0].seq);
      expect(Number.isInteger(e.graph.auditSeq)).toBe(true);
    }
    const withoutAudit = gatherRunEvidence(h.store, "devclawRun980");
    for (const e of withoutAudit.events) expect(e.graph).not.toHaveProperty("auditSeq");
  });
});

describe("aggregation order + degradation (T2)", () => {
  it("order follows the registry, never insertion order (shuffled buckets + reversed entries)", () => {
    const h = harness();
    const raw = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.devclawRun980)) as Record<string, unknown>;
    // rebuild subStages with deliberately scrambled key order
    const buckets = Object.entries(raw.subStages as Record<string, Record<string, unknown>>);
    const reversed = buckets.reverse().map(([stage, entries]) => {
      const revEntries: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(entries).reverse()) {
        revEntries[name] = value;
      }
      return [stage, revEntries] as const;
    });
    raw.subStages = Object.fromEntries(reversed);
    importRun(h, raw, "fixture:devclawRun980-shuffled");

    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.events.map((e) => e.substage)).toEqual(F1_REGISTRY_ORDER);
    expect(ev.events.map((e) => e.stage)).toEqual([
      ...Array(3).fill("PLAN"),
      ...Array(5).fill("CODE"),
      ...Array(3).fill("BUILD"),
      ...Array(4).fill("TEST"),
      ...Array(4).fill("RELEASE"),
    ]);
  });

  it("a run imported with no coordination edges yields events with executor omitted (never guessed)", () => {
    const h = harness();
    // executorLedgerDegraded: same face, entries carry no executor
    importRun(h, DEVCLAW_RUN_FIXTURES.executorLedgerDegraded, "fixture:degraded");
    const ev = gatherRunEvidence(h.store, "pipeline-clawgraph-v0100-degraded", { audit: h.audit });
    expect(ev.events.length).toBeGreaterThan(0);
    for (const e of ev.events) {
      expect(e.executor).toBeUndefined();
      expect(e.persona).toBeUndefined();
    }
    // stage/order still answered from the registry (that is the graph-side authority)
    expect(ev.events[0]).toMatchObject({ substage: "requirements", stage: "PLAN" });
  });

  it("unregistered substage names: stage 'unknown', question absent, listed in unknownSubstages, trail the registry", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    // a foreign node inside the run's namespace (not produced by run-import)
    const guard = h.gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
    guard.addNode({
      id: "pipeline:devclawRun980:custom-sub",
      type: "task",
      attrs: { name: "custom-sub", status: "in_progress" },
      provenance: { actor: RUN_IMPORT_PRINCIPAL, action: "add", time: FIXED_TIME, source: "fixture:extras" },
    });
    guard.commit();

    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.events).toHaveLength(20);
    expect(ev.unknownSubstages).toEqual(["custom-sub"]);
    const custom = ev.events[ev.events.length - 1]; // trails in store iteration order
    expect(custom).toMatchObject({ substage: "custom-sub", stage: "unknown", status: "in_progress" });
    expect(custom).not.toHaveProperty("question");
    expect(custom.graph.importedAt).toBe(FIXED_TIME);
  });

  it("absent run in the graph → empty evidence, not an error", () => {
    const h = harness();
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.events).toEqual([]);
    expect(ev.unknownSubstages).toEqual([]);
    expect(ev.importedAt).toBe("");
  });
});
