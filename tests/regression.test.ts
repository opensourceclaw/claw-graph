// claw-graph v0.12.0 — regression.test.ts: propagation walk (T1), first
// divergence (T2), evidence-bundle integration (T3), rl equivalence, R3 locks.
//
// Design authority: docs/design/v0.12-detailed-design.md (APPROVED, §9 rulings).
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { GovernedWriteGate, DefaultPermissionChecker } from "../src/gate";
import { InMemoryGraphStore } from "../src/store";
import { queryLineage } from "../src/lineage";
import {
  COMPLETED_STATUS,
  COMPLETED_UPSTREAM_DEPTH,
  DEFAULT_SUSPECT_CRITERIA,
  REGRESSION_MAX_DEPTH,
  SUSPICION_WEIGHTS,
  locateFirstDivergence,
  traceRegressionPropagation,
} from "../src/regression";
import type { Node, Provenance } from "../src/model";
import type { SuspectCriterion, SuspectContext, SuspectVerdict } from "../src/regression";

const prov: Provenance = { actor: "role:run-import-adapter", action: "import", time: "2026-09-08T00:00:00Z" };
const ALLOW_ALL = [{ id: "T-ALL", principal: "*", subject: "*", action: "*", allowed: true }];
const gateCtx = { principal: "role:Test" };

/** Chain-face shaped event node (run_import render: task, attrs {name, status?}). */
function event(id: string, name: string, status?: string): Node {
  return { id, type: "task", attrs: { name, ...(status ? { status } : {}) }, provenance: prov };
}

interface ChainFixtureSpec {
  name: string;
  status?: string;
  executor?: string;
  evidence?: boolean;
}

/**
 * Chain-face run fixture (substage-chain semantics: `to depends-on from`,
 * chain head depends-on run root, optional persona edges).
 */
function chainGraph(specs: ChainFixtureSpec[], pipelineId = "p1", into?: InMemoryGraphStore) {
  const store = into ?? new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
  const g = gate.guarded(gateCtx);
  const rootId = `pipeline:${pipelineId}`;
  const ids = specs.map((s) => ({ ...s, id: `${rootId}:${s.name}` }));
  // nodes first (gate rejects dangling references), then edges
  g.addNode({ id: rootId, type: "task", attrs: { name: pipelineId }, provenance: prov });
  for (const s of ids) g.addNode(event(s.id, s.name, s.status));
  const personasSeen = new Set<string>();
  for (const s of ids) {
    if (!s.executor || personasSeen.has(`persona:${s.executor}`)) continue;
    personasSeen.add(`persona:${s.executor}`);
    g.addNode({ id: `persona:${s.executor}`, type: "agent", attrs: { name: s.executor }, provenance: prov });
  }
  if (specs[0]) {
    g.addEdge({ from: ids[0].id, to: rootId, predicate: "depends-on", status: "active", provenance: prov });
  }
  for (let i = 1; i < ids.length; i++) {
    g.addEdge({ from: ids[i].id, to: ids[i - 1].id, predicate: "depends-on", status: "active", provenance: prov });
  }
  for (const s of ids) {
    if (!s.executor) continue;
    g.addEdge({ from: s.id, to: `persona:${s.executor}`, predicate: "assigned-to", status: "active", provenance: prov });
  }
  g.commit();
  return { store, ids, rootId };
}

describe("T1 walk — traceRegressionPropagation", () => {
  it("walks the upstream chain in BFS layer order with the failed root echoed", () => {
    const { store, ids, rootId } = chainGraph([
      { name: "requirements", status: "completed" },
      { name: "impl", status: "completed", executor: "jarvis" },
      { name: "test", status: "failed" },
    ]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[2].id });
    expect(r.root).toBe(ids[2].id);
    expect(r.mode).toBe("cluster-fallback");
    // depth1 impl → depth2 requirements → depth3 run root (chain head edge)
    expect(r.chain.map((l) => l.nodeId)).toEqual([ids[1].id, ids[0].id, rootId]);
    expect(r.chain[0].depth).toBe(1);
    expect(r.chain[1].depth).toBe(2);
    expect(r.chain[2].depth).toBe(3);
    expect(r.chainBroken).toBeUndefined();
  });

  it("collects provenance along the walked edges (downstream → upstream direction)", () => {
    const { store, ids, rootId } = chainGraph([
      { name: "a", status: "completed" },
      { name: "b", status: "failed" },
    ]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[1].id });
    expect(r.provenance).toHaveLength(2);
    expect(r.provenance[0]).toMatchObject({
      subject: ids[1].id,
      predicate: "depends-on",
      object: ids[0].id,
      depth: 1,
    });
    expect(r.provenance[0].provenance).toEqual(prov);
    expect(r.provenance[1]).toMatchObject({ subject: ids[0].id, object: rootId, depth: 2 });
  });

  it("skips archived edges", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(event("n-fail", "fail", "failed")).addNode(event("n-up", "up", "completed"));
    g.addEdge({ from: "n-fail", to: "n-up", predicate: "depends-on", status: "archived", provenance: prov });
    g.commit();
    const r = traceRegressionPropagation(store, { failedNodeId: "n-fail" });
    expect(r.chain).toHaveLength(0);
    expect(r.chainBroken?.reason).toBe("no-edges");
  });

  it("sorts inside a layer by suspicionScore desc, ties by nodeId asc", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(event("fail", "fail", "failed"));
    g.addNode(event("leaf-b", "leaf-b"));
    g.addNode(event("leaf-a", "leaf-a"));
    g.addNode(event("leaf-clean", "leaf-clean", "completed"));
    g.addEdge({ from: "fail", to: "leaf-b", predicate: "depends-on", status: "active", provenance: prov });
    g.addEdge({ from: "fail", to: "leaf-a", predicate: "depends-on", status: "active", provenance: prov });
    g.addEdge({ from: "fail", to: "leaf-clean", predicate: "depends-on", status: "active", provenance: prov });
    g.commit();
    const r = traceRegressionPropagation(store, { failedNodeId: "fail" });
    const layer = r.chain.filter((l) => l.depth === 1);
    expect(layer).toHaveLength(3);
    // identical-shape leaves tie at 0.7 → nodeId asc; clean leaf scores higher
    expect(layer.map((l) => l.nodeId)).toEqual(["leaf-clean", "leaf-a", "leaf-b"]);
  });

  it("respects maxDepth (rl's single-hop shape)", () => {
    const { store, ids } = chainGraph([
      { name: "a" },
      { name: "b" },
      { name: "c" },
      { name: "fail", status: "failed" },
    ]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[3].id, maxDepth: 1 });
    expect(r.chain).toHaveLength(1);
    expect(r.provenance).toHaveLength(1);
  });

  it("defaults to maxDepth 3 (design §7)", () => {
    expect(REGRESSION_MAX_DEPTH).toBe(3);
  });

  it("omits per-edge provenance when includeProvenance is false (default true)", () => {
    const { store, ids } = chainGraph([
      { name: "a", status: "completed" },
      { name: "f", status: "failed" },
    ]);
    const r = traceRegressionPropagation(store, {
      failedNodeId: ids[1].id,
      includeProvenance: false,
    });
    expect(r.provenance.length).toBeGreaterThan(0);
    expect(r.provenance.every((e) => e.provenance === undefined)).toBe(true);
  });
});

describe("T1 default criteria", () => {
  it("flags no_evidence_anchor (no produces/evidenced-by out-edge) at 0.35", () => {
    const { store, ids } = chainGraph([{ name: "a", status: "completed" }, { name: "f", status: "failed" }]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[1].id });
    const link = r.chain[0];
    expect(link.bases.map((b) => b.basis)).toContain("no_evidence_anchor");
    // default-set stacking on this node: anchor 0.35 + completed_upstream 0.3
    // + executor_unassigned 0.15 (status present → status_missing silent)
    expect(link.suspicionScore).toBeCloseTo(
      SUSPICION_WEIGHTS.no_evidence_anchor + SUSPICION_WEIGHTS.completed_upstream + SUSPICION_WEIGHTS.executor_unassigned,
      5
    );
  });

  it("flags completed_upstream within depth 2 only (vocabulary read from attrs.status)", () => {
    const { store, ids } = chainGraph([
      { name: "a", status: COMPLETED_STATUS },
      { name: "b", status: COMPLETED_STATUS },
      { name: "c", status: COMPLETED_STATUS },
      { name: "f", status: "failed" },
    ]);
    expect(COMPLETED_UPSTREAM_DEPTH).toBe(2);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[3].id });
    const byNode = new Map(r.chain.map((l) => [l.nodeId, l]));
    expect(byNode.get(ids[2].id)!.bases.some((b) => b.basis === "completed_upstream")).toBe(true);
    expect(byNode.get(ids[1].id)!.bases.some((b) => b.basis === "completed_upstream")).toBe(true);
    expect(byNode.get(ids[0].id)!.bases.some((b) => b.basis === "completed_upstream")).toBe(false);
  });

  it("flags status_missing when attrs.status is absent", () => {
    const { store, ids } = chainGraph([{ name: "a" }, { name: "f", status: "failed" }]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[1].id });
    expect(r.chain[0].bases.some((b) => b.basis === "status_missing")).toBe(true);
  });

  it("flags executor_unassigned and attaches executor evidence when assigned", () => {
    const { store, ids } = chainGraph([
      { name: "a", executor: "jarvis" },
      { name: "b" },
      { name: "f", status: "failed" },
    ]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[2].id });
    const byNode = new Map(r.chain.map((l) => [l.nodeId, l]));
    expect(byNode.get(ids[0].id)!.bases.some((b) => b.basis === "executor_unassigned")).toBe(false);
    expect(byNode.get(ids[0].id)!.executor).toEqual({ persona: "jarvis" });
    expect(byNode.get(ids[1].id)!.bases.some((b) => b.basis === "executor_unassigned")).toBe(true);
  });

  it("caps suspicionScore at 1 when criteria stack beyond it", () => {
    const greedy = (n: string): SuspectCriterion => ({
      basis: "custom",
      evaluate: (): SuspectVerdict => ({ hit: true, weight: 0.9, reason: n }),
    });
    const { store, ids } = chainGraph([{ name: "a" }, { name: "f", status: "failed" }]);
    const r = traceRegressionPropagation(store, {
      failedNodeId: ids[1].id,
      suspectCriteria: [greedy("x"), greedy("y")],
    });
    expect(r.chain[0].suspicionScore).toBe(1);
  });

  it("replaces the whole default set when suspectCriteria is injected", () => {
    const only: SuspectCriterion = {
      basis: "custom",
      evaluate: (): SuspectVerdict => ({ hit: true, weight: 0.5, reason: "only mine" }),
    };
    const { store, ids } = chainGraph([{ name: "a", status: "completed" }, { name: "f", status: "failed" }]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[1].id, suspectCriteria: [only] });
    expect(r.chain[0].bases).toEqual([{ basis: "custom", reason: "only mine" }]);
    expect(r.chain[0].suspicionScore).toBeCloseTo(0.5, 5);
  });

  it("clamps injected verdict weights (NaN → 0, >1 → 1)", () => {
    const weird: SuspectCriterion = {
      basis: "custom",
      evaluate: ({ nodeId }): SuspectVerdict =>
        nodeId.endsWith(":a") ? { hit: true, weight: Number.NaN } : { hit: true, weight: 7 },
    };
    const { store, ids } = chainGraph([{ name: "a" }, { name: "b" }, { name: "f", status: "failed" }]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[2].id, suspectCriteria: [weird] });
    const byNode = new Map(r.chain.map((l) => [l.nodeId, l]));
    expect(byNode.get(ids[0].id)!.suspicionScore).toBe(0);
    expect(byNode.get(ids[1].id)!.suspicionScore).toBe(1);
  });
});

describe("T1 snowball guards + degradation", () => {
  it("enforces maxCandidates and reports candidate-cap", () => {
    const specs: ChainFixtureSpec[] = Array.from({ length: 6 }, (_, i) => ({
      name: `s${i}`,
      status: "completed",
    }));
    specs.push({ name: "f", status: "failed" });
    const { store, ids } = chainGraph(specs);
    // chain fixture walks one node per depth layer; a low cap stops the walk
    const r = traceRegressionPropagation(store, { failedNodeId: ids[ids.length - 1].id, maxCandidates: 2 });
    expect(r.chain).toHaveLength(2);
    expect(r.chainBroken?.reason).toBe("candidate-cap");
  });

  it("marks truncated on mid-chain nodes whose fan-out was cut", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    g.addNode(event("fail", "fail", "failed"));
    g.addNode(event("hub", "hub"));
    for (let i = 0; i < 5; i++) g.addNode(event(`leaf${i}`, `leaf${i}`));
    g.addEdge({ from: "fail", to: "hub", predicate: "depends-on", status: "active", provenance: prov });
    for (let i = 0; i < 5; i++) {
      g.addEdge({ from: "hub", to: `leaf${i}`, predicate: "depends-on", status: "active", provenance: prov });
    }
    g.commit();
    const r = traceRegressionPropagation(store, { failedNodeId: "fail", maxFanOut: 2, maxDepth: 2 });
    expect(r.chain.find((l) => l.nodeId === "hub")?.truncated).toBe(true);
    expect(r.chain.filter((l) => l.nodeId.startsWith("leaf"))).toHaveLength(2);
  });

  it("degrades with start-not-found (never throws)", () => {
    const { store } = chainGraph([{ name: "a" }]);
    const r = traceRegressionPropagation(store, { failedNodeId: "pipeline:nowhere:x" });
    expect(r.chain).toHaveLength(0);
    expect(r.chainBroken?.reason).toBe("start-not-found");
  });

  it("reports no-edges for a chain-less start (snapshot-face honesty)", () => {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(gateCtx).addNode(event("solo", "solo", "failed")).commit();
    const r = traceRegressionPropagation(store, { failedNodeId: "solo" });
    expect(r.chain).toHaveLength(0);
    expect(r.chainBroken?.reason).toBe("no-edges");
  });

  it("throws RangeError when assigned-to sneaks into walk predicates (ruling #2)", () => {
    const { store, ids } = chainGraph([{ name: "a", executor: "jarvis" }, { name: "f", status: "failed" }]);
    expect(() =>
      traceRegressionPropagation(store, {
        failedNodeId: ids[1].id,
        predicates: ["depends-on", "assigned-to"],
      })
    ).toThrow(RangeError);
  });

  it("stays fast on a 200-node chain (<50ms)", () => {
    const specs: ChainFixtureSpec[] = Array.from({ length: 199 }, (_, i) => ({
      name: `s${i}`,
      status: "completed",
    }));
    specs.push({ name: "f", status: "failed" });
    const { store, ids } = chainGraph(specs);
    const t0 = performance.now();
    traceRegressionPropagation(store, { failedNodeId: ids[ids.length - 1].id });
    expect(performance.now() - t0).toBeLessThan(50);
  });
});

describe("T1 rl equivalence (design §3.5 hard item)", () => {
  /** Artifact-face fixture mirroring rl's consumption: derived-from ∪ evidenced-by. */
  function artifactGraph() {
    const store = new InMemoryGraphStore();
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const g = gate.guarded(gateCtx);
    for (const id of ["art-fail", "art-up1", "art-up2", "doc-ev"]) {
      g.addNode({ id, type: "artifact", attrs: { name: id }, provenance: prov });
    }
    g.addEdge({ from: "art-fail", to: "art-up1", predicate: "derived-from", status: "active", provenance: prov })
      .addEdge({ from: "art-up1", to: "art-up2", predicate: "derived-from", status: "active", provenance: prov })
      .addEdge({ from: "art-fail", to: "doc-ev", predicate: "evidenced-by", status: "active", provenance: prov });
    g.commit();
    return store;
  }

  const RL_PREDICATES = ["derived-from", "evidenced-by"] as const;

  it("single-hop result equals queryLineage exactly (nodes + edges)", () => {
    const store = artifactGraph();
    const rl = queryLineage(store, { start: "art-fail", direction: "backward", maxDepth: 1 });
    const mine = traceRegressionPropagation(store, {
      failedNodeId: "art-fail",
      predicates: [...RL_PREDICATES],
      maxDepth: 1,
      suspectCriteria: [], // no criteria — pure structure comparison
    });
    expect(mine.chain.map((l) => l.nodeId)).toEqual(rl.nodes);
    expect(
      mine.provenance.map((e) => ({ subject: e.subject, predicate: e.predicate, object: e.object, depth: e.depth }))
    ).toEqual(rl.edges.map((e) => ({ subject: e.subject, predicate: e.predicate, object: e.object, depth: e.depth })));
  });

  it("derives rl AttributionRecord fields (upstreamNodeId + lineageEdges filter)", () => {
    const store = artifactGraph();
    const mine = traceRegressionPropagation(store, {
      failedNodeId: "art-fail",
      predicates: [...RL_PREDICATES],
      maxDepth: 1,
      suspectCriteria: [],
    });
    for (const link of mine.chain) {
      const lineageEdges = mine.provenance
        .filter((e) => e.object === link.nodeId)
        .map((e) => ({ subject: e.subject, predicate: e.predicate, object: e.object, depth: e.depth }));
      expect(lineageEdges.length).toBeGreaterThan(0);
      expect(link.depth).toBe(1);
      expect(link.nodeId).toEqual(lineageEdges[0].object);
    }
  });
});

describe("R3 semantic direction locks (design §6 — anti-regression)", () => {
  it("keeps suspicionScore risk-flavored (higher = more suspicious)", () => {
    const { store, ids } = chainGraph([
      { name: "clean", status: "completed", executor: "jarvis" },
      { name: "dark" },
      { name: "f", status: "failed" },
    ]);
    const r = traceRegressionPropagation(store, { failedNodeId: ids[2].id });
    const byNode = new Map(r.chain.map((l) => [l.nodeId, l]));
    const clean = byNode.get(ids[0].id)!;
    const dark = byNode.get(ids[1].id)!;
    // clean: evidence-anchored? no artifact edges → anchor gap hits both; but
    // dark additionally misses status + executor — must score strictly higher
    expect(dark.suspicionScore).toBeGreaterThan(clean.suspicionScore);
  });

  it("carries the do-not-invert warning in source (R3 hard item)", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const fs = require("node:fs");
    const src = fs.readFileSync("src/regression.ts", "utf8");
    expect(src).toContain("RISK-flavored");
    expect(src).toContain("Do NOT");
    expect(src).toContain("OutcomePrecisionFace.contractRisk");
    // the bundle face carries it too (review hard item: BOTH export surfaces)
    const bundleSrc = fs.readFileSync("src/evidence_bundle.ts", "utf8");
    expect(bundleSrc).toContain("RISK-flavored");
    expect(bundleSrc).toContain("Do NOT");
    expect(bundleSrc).toContain("OutcomePrecisionFace.contractRisk");
    const indexSrc = fs.readFileSync("src/index.ts", "utf8");
    expect(indexSrc).toContain("do NOT feed");
  });
});

describe("T2 — locateFirstDivergence", () => {
  const okRun = (): ChainFixtureSpec[] => [
    { name: "detailed-design", status: "completed", executor: "jarvis" },
    { name: "implementation", status: "completed", executor: "jarvis" },
    { name: "testing", status: "completed", executor: "edith" },
  ];

  it("finds status-differ as the first divergence", () => {
    const failed = chainGraph(
      okRun().map((s) => (s.name === "implementation" ? { ...s, status: "failed" } : s)),
      "rf"
    );
    chainGraph(okRun().map((s) => ({ ...s, executor: undefined })), "ref", failed.store);
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "ref",
    });
    expect(r.mode).toBe("first-divergence");
    expect(r.root).toBe("pipeline:rf:implementation");
    expect(r.divergence?.kind).toBe("status-differ");
    expect(r.divergence?.detail).toContain("failed (failed) vs completed (reference)");
    expect(r.alignedPrefix).toEqual([
      { failed: "pipeline:rf:detailed-design", reference: "pipeline:ref:detailed-design" },
    ]);
  });

  it("finds node-missing when the failed run lacks a reference step", () => {
    const failedSpecs = okRun().filter((s) => s.name !== "implementation");
    const failed = chainGraph(failedSpecs, "rf");
    chainGraph(okRun().map((s) => ({ ...s, executor: undefined })), "ref", failed.store);
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "ref",
    });
    expect(r.divergence?.kind).toBe("node-missing");
    expect(r.divergence?.detail).toContain("absent in failed run");
    expect(r.root).toBeNull(); // missing side has no failed node to point at
  });

  it("finds node-missing when the failed run carries an unregistered extra step", () => {
    const failed = chainGraph([...okRun(), { name: "custom-hotfix", status: "completed" }], "rf");
    chainGraph(okRun().map((s) => ({ ...s, executor: undefined })), "ref", failed.store);
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "ref",
    });
    expect(r.divergence?.kind).toBe("node-missing");
    expect(r.divergence?.detail).toContain("custom-hotfix");
    expect(r.root).toBe("pipeline:rf:custom-hotfix");
  });

  it("finds upstream-differ when statuses match but chains diverge", () => {
    // same nodes, same statuses — but the failed run re-wired testing to skip
    // implementation (archive the original edge, add a skip edge)
    const failed = chainGraph(okRun(), "rf");
    const tx = failed.store.beginTx();
    tx.updateEdge("pipeline:rf:testing", "pipeline:rf:implementation", "depends-on", { status: "archived" });
    tx.addEdge({
      from: "pipeline:rf:testing",
      to: "pipeline:rf:detailed-design",
      predicate: "depends-on",
      status: "active",
      provenance: prov,
    });
    tx.commit();
    chainGraph(okRun().map((s) => ({ ...s, executor: undefined })), "ref", failed.store);
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "ref",
    });
    expect(r.divergence?.kind).toBe("upstream-differ");
    expect(r.divergence?.detail).toContain("implementation");
    expect(r.root).toBe("pipeline:rf:testing");
    expect(r.alignedPrefix).toHaveLength(2);
  });

  it("returns root: null for isomorphic runs (never guesses a cause)", () => {
    const failed = chainGraph(okRun(), "rf");
    chainGraph(okRun().map((s) => ({ ...s, executor: undefined })), "ref", failed.store);
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "ref",
    });
    expect(r.root).toBeNull();
    expect(r.divergence).toBeUndefined();
    expect(r.alignedPrefix).toHaveLength(3);
  });

  it("degrades when the reference run is absent (ruling #2 degradation)", () => {
    const failed = chainGraph(okRun(), "rf");
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "nowhere",
    });
    expect(r.root).toBeNull();
    expect(r.chainBroken?.reason).toBe("reference-run-absent");
    // the T1 chain still rides along for the caller's second evidence line
    expect(r.chain.root).toBe("pipeline:rf:testing");
  });

  it("always carries the T1 chain from failedNodeId", () => {
    const failed = chainGraph(okRun(), "rf");
    chainGraph(okRun().map((s) => ({ ...s, executor: undefined })), "ref", failed.store);
    const r = locateFirstDivergence(failed.store, {
      failedRunId: "rf",
      failedNodeId: "pipeline:rf:testing",
      referenceRunId: "ref",
    });
    expect(r.chain.root).toBe("pipeline:rf:testing");
    expect(r.chain.mode).toBe("cluster-fallback");
  });
});
