// claw-graph v0.13 — batch ledger import + multi-run namespaces (A group:
// batch/namespace surface; C group: query integration over a multi-run graph).
//
// Design authority: docs/design/v0.13-detailed-design.md (APPROVED,
// docs/design-review-v013.md — rulings #1-#7). The v0.9 parse/render layer is
// frozen: these tests exercise importRunLedger / namespaceRunWrites /
// scanLedgerDir around it, never through modified single-run semantics.
//
// Licensed under the Apache License, Version 2.0

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import type { AuditStore } from "../src/audit";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import {
  importRunLedger,
  listLedgerNamespaces,
  namespaceRunWrites,
  scanLedgerDir,
} from "../src/ledger_import";
import type { LedgerEntry } from "../src/ledger_import";
import { DEVCLAW_RUN_FIXTURES, RUN_IMPORT_PRINCIPAL, generateRunWrites, parseDevclawRun, runImportPermissionRules } from "../src/run_import";
import { findCommunities } from "../src/community";
import { queryLineage } from "../src/lineage";
import { traceRegressionPropagation } from "../src/regression";
import { InMemoryGraphStore } from "../src/store";
import type { GraphStore } from "../src/store";

const FIXED_TIME = "2026-09-12T12:00:00.000Z";

interface LedgerHarness {
  store: GraphStore;
  audit: AuditStore;
  gate: GovernedWriteGate;
}

function harness(): LedgerHarness {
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

const entry = (tag: string, pipelineState: unknown, gateDocs?: LedgerEntry["gateDocs"]): LedgerEntry => ({
  tag,
  pipelineState,
  ...(gateDocs ? { gateDocs } : {}),
});

describe("namespaceRunWrites (pure rewrite pass)", () => {
  it("prefixes pipeline:* ids and edge endpoints, leaves persona:* global, keeps attrs, never mutates input", () => {
    const writes = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.executorLedger), { time: FIXED_TIME });
    const snapshot = JSON.stringify(writes);
    const out = namespaceRunWrites(writes, "v9.8.0");

    expect(out.nodes.map((n) => n.id)).toContain("run:v9.8.0:pipeline:pipeline-clawgraph-v0100");
    expect(out.nodes.map((n) => n.id)).toContain("run:v9.8.0:pipeline:pipeline-clawgraph-v0100:requirements");
    const persona = out.nodes.find((n) => n.id === "persona:friday");
    expect(persona).toBeDefined(); // global identity — no namespace
    expect(persona?.attrs).toEqual({ name: "Friday" });

    const assigned = out.edges.find((e) => e.predicate === "assigned-to");
    expect(assigned?.from).toBe("run:v9.8.0:pipeline:pipeline-clawgraph-v0100:requirements");
    expect(assigned?.to).toBe("persona:friday"); // persona endpoint untouched

    const root = out.nodes.find((n) => n.id === "run:v9.8.0:pipeline:pipeline-clawgraph-v0100");
    expect(root?.attrs).toEqual({ name: "pipeline-clawgraph-v0100" }); // attrs untouched
    expect(JSON.stringify(writes)).toBe(snapshot); // input not mutated
  });

  it("produces fresh objects (no shared references with the input)", () => {
    const writes = generateRunWrites(parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain), { time: FIXED_TIME });
    const out = namespaceRunWrites(writes, "rc1");
    expect(out.nodes).not.toBe(writes.nodes);
    expect(out.edges).not.toBe(writes.edges);
    expect(out.nodes[0]).not.toBe(writes.nodes[0]);
    expect(out.nodes[0]).toEqual({ ...writes.nodes[0], id: `run:rc1:${writes.nodes[0].id}` });
  });

  it("rejects colon-bearing tags (prefix would become unparseable)", () => {
    const writes = { nodes: [], edges: [] };
    expect(() => namespaceRunWrites(writes, "a:b")).toThrow(RangeError);
    expect(() => namespaceRunWrites(writes, "")).toThrow(RangeError);
  });
});

describe("scanLedgerDir", () => {
  it("matches pipeline-state*.json, derives tags from the version field first, then the filename", () => {
    const dir = mkdtempSync(join(tmpdir(), "claw-graph-scan-"));
    try {
      writeFileSync(join(dir, "pipeline-state.json"), JSON.stringify({ pipelineId: "p-current", version: "9.7.0" }));
      writeFileSync(join(dir, "pipeline-state-v8.8.1.json"), JSON.stringify({ pipelineId: "p-881" }));
      writeFileSync(join(dir, "unrelated.json"), JSON.stringify({ pipelineId: "nope" }));
      writeFileSync(join(dir, "pipeline-state-bad.json"), "{not json");

      const { entries, skipped } = scanLedgerDir(dir);
      // readdirSync order is lexicographic: "pipeline-state-v8.8.1.json" sorts
      // before "pipeline-state.json" ("-" < ".")
      expect(entries.map((e) => [e.tag, e.tagSource])).toEqual([
        ["v8.8.1", "filename"],
        ["9.7.0", "version-field"],
      ]);
      expect(entries[1].tagSource).toBe("version-field");
      expect(skipped).toHaveLength(1);
      expect(skipped[0].reason).toContain("non-JSON");
      expect(entries.every((e) => e.file.startsWith(dir))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("skips files whose derived tag would break the namespace grammar", () => {
    const dir = mkdtempSync(join(tmpdir(), "claw-graph-scan-"));
    try {
      writeFileSync(join(dir, "pipeline-state.json"), JSON.stringify({ pipelineId: "p1", version: "9.7.0:evil" }));
      const { entries, skipped } = scanLedgerDir(dir);
      expect(entries).toHaveLength(0);
      expect(skipped).toHaveLength(1);
      expect(skipped[0].reason).toContain("version field");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("batch import: base import + namespaces (T1)", () => {
  it("imports three runs in one call with namespaced ids and self-consistent counts", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [
        entry("rc9", DEVCLAW_RUN_FIXTURES.substageChain),
        entry("rc20", DEVCLAW_RUN_FIXTURES.stageHistory),
        entry("v090", DEVCLAW_RUN_FIXTURES.stageSnapshot),
      ],
      { time: FIXED_TIME }
    );

    expect(report.dryRun).toBe(false);
    expect(report.totals.errors).toBe(0);
    expect(report.totals.imported).toBe(3);
    // substage-chain: 14 nodes + 13 edges; stage-history: 3 + 2; stage-snapshot: 10 + 0
    expect(report.totals.nodesAdded).toBe(14 + 3 + 10);
    expect(report.totals.edgesAdded).toBe(13 + 2);
    expect(report.totals.opsIssued).toBe(report.totals.nodesAdded + report.totals.edgesAdded);
    expect(report.entries.map((e) => e.status)).toEqual(["imported", "imported", "imported"]);
    expect(report.entries.map((e) => e.pipelineId)).toEqual([
      "e2e-full",
      "pipeline-20260810-rc20",
      "pipeline-clawgraph-v090",
    ]);
    expect(report.entries.every((e) => e.namespace === `run:${e.tag}`)).toBe(true);

    const ids = Array.from(h.store.nodes()).map((n) => n.id);
    expect(ids).toContain("run:rc9:pipeline:e2e-full");
    expect(ids).toContain("run:rc9:pipeline:e2e-full:git-commit");
    expect(ids).toContain("run:rc20:pipeline:pipeline-20260810-rc20:PLAN");
    expect(ids).toContain("run:v090:pipeline:pipeline-clawgraph-v090");
    expect(ids).not.toContain("pipeline:e2e-full"); // un-namespaced id must not exist
    // same-named events across runs are isolated by the namespace (ruling §3.4 #1)
    expect(ids).toContain("run:rc9:pipeline:e2e-full:requirements");
    expect(Array.from(h.store.nodes()).filter((n) => n.id.endsWith(":requirements"))).toHaveLength(1);
  });

  it("imports the same file under two tags as two isolated namespaces (caller's tag is the truth)", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("tagA", DEVCLAW_RUN_FIXTURES.substageChain), entry("tagB", DEVCLAW_RUN_FIXTURES.substageChain)],
      { time: FIXED_TIME }
    );
    expect(report.totals.errors).toBe(0);
    expect(report.totals.imported).toBe(2);
    const ids = Array.from(h.store.nodes()).map((n) => n.id);
    expect(ids).toContain("run:tagA:pipeline:e2e-full:requirements");
    expect(ids).toContain("run:tagB:pipeline:e2e-full:requirements");
  });

  it("marks a duplicate (tag, pipelineId) pair as an error entry without blocking the batch", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("dup", DEVCLAW_RUN_FIXTURES.substageChain), entry("ok", DEVCLAW_RUN_FIXTURES.stageHistory), entry("dup", DEVCLAW_RUN_FIXTURES.substageChain)],
      { time: FIXED_TIME }
    );
    expect(report.totals.errors).toBe(1);
    expect(report.entries[0].status).toBe("imported");
    expect(report.entries[1].status).toBe("imported");
    expect(report.entries[2].status).toBe("error");
    expect(report.entries[2].errors[0]).toContain("duplicate (tag, pipelineId)");
    expect(report.entries[2].pipelineId).toBe("e2e-full");
  });

  it("rejects invalid tags as per-entry errors (colon would break the namespace)", () => {
    const h = harness();
    const report = importRunLedger(h.store, h.gate, [entry("bad:tag", DEVCLAW_RUN_FIXTURES.substageChain)], {
      time: FIXED_TIME,
    });
    expect(report.totals.errors).toBe(1);
    expect(report.entries[0].errors[0]).toContain("invalid tag");
    expect(report.entries[0].pipelineId).toBe("");
    expect(Array.from(h.store.nodes())).toHaveLength(0);
  });

  it("reports parse failures as per-entry errors with empty pipelineId", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("x", { stages: { PLAN: { status: "pending" } } }), entry("y", DEVCLAW_RUN_FIXTURES.stageHistory)],
      { time: FIXED_TIME }
    );
    expect(report.entries[0].status).toBe("error");
    expect(report.entries[0].pipelineId).toBe("");
    expect(report.entries[0].errors[0]).toContain("missing pipelineId");
    expect(report.totals.imported).toBe(1);
  });

  it("treats unknown-face files as unsupported: no placeholder run root (ruling #7), rawKeys diagnosis", () => {
    const h = harness();
    const legacy = {
      pipelineId: "pipeline-legacy-881",
      version: "8.8.1",
      stages: ["PLAN", "CODE", "TEST"],
      subTasks: { "plan-draft": "completed" },
      gates: { plan: true },
      blockingIssues: [],
      dependencies: [],
    };
    const report = importRunLedger(h.store, h.gate, [entry("v8.8.1", legacy)], { time: FIXED_TIME });
    expect(report.totals.unsupported).toBe(1);
    const e = report.entries[0];
    expect(e.status).toBe("unsupported");
    expect(e.pipelineId).toBe("pipeline-legacy-881");
    expect(e.shape).toBe("unknown");
    expect(e.warnings).toContain("no recognized schema face");
    expect(e.rawKeys).toEqual(["blockingIssues", "dependencies", "gates", "pipelineId", "stages", "subTasks", "version"]);
    // honest-empty semantics: no nodes, no placeholder run root
    expect(Array.from(h.store.nodes())).toHaveLength(0);
    expect(report.totals.opsIssued).toBe(0);
  });

  it("imports gate docs as namespaced artifact nodes (nodes-only) with ref provenance and dedup", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [
        entry("rc9", DEVCLAW_RUN_FIXTURES.stageHistory, [
          { name: "build-gate-rc9.md", ref: "inbox/inbox-build/build-gate-rc9.md" },
          { name: "plan-gate-rc9.md" },
        ]),
      ],
      { time: FIXED_TIME }
    );
    expect(report.totals.docsAdded).toBe(2);
    const store = h.store;
    const doc = store.getNode("run:rc9:artifact:gate:build-gate-rc9.md");
    expect(doc?.type).toBe("artifact");
    expect(doc?.attrs).toEqual({ name: "build-gate-rc9.md", kind: "gate-doc" });
    expect(doc?.provenance.source).toBe("inbox/inbox-build/build-gate-rc9.md");
    const doc2 = store.getNode("run:rc9:artifact:gate:plan-gate-rc9.md");
    expect(doc2?.provenance.source).toBe("devclaw-ledger:rc9"); // default source prefix
    expect(report.entries[0].status).toBe("imported");
  });

  it("dedups duplicate gate doc names within one entry with a warning, and isolates same-named docs across runs", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [
        entry("a", DEVCLAW_RUN_FIXTURES.stageHistory, [{ name: "gate.md" }, { name: "gate.md" }]),
        entry("b", DEVCLAW_RUN_FIXTURES.stageSnapshot, [{ name: "gate.md" }]),
      ],
      { time: FIXED_TIME }
    );
    expect(report.entries[0].warnings.some((w) => w.includes("duplicate gate doc name"))).toBe(true);
    expect(report.totals.docsAdded).toBe(2); // 1 (deduped) + 1 (other namespace)
    const ids = Array.from(h.store.nodes()).map((n) => n.id);
    expect(ids).toContain("run:a:artifact:gate:gate.md");
    expect(ids).toContain("run:b:artifact:gate:gate.md");
  });

  it("keeps persona nodes global across runs (first use produces, later runs reuse)", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("run1", DEVCLAW_RUN_FIXTURES.executorLedger), entry("run2", DEVCLAW_RUN_FIXTURES.devclawRun980)],
      { time: FIXED_TIME }
    );
    expect(report.totals.errors).toBe(0);
    const personas = Array.from(h.store.nodes()).filter((n) => n.id.startsWith("persona:"));
    expect(personas.map((n) => n.id).sort()).toEqual(["persona:edith", "persona:friday", "persona:jarvis", "persona:karen", "persona:peter"]);
    // both runs' assigned-to edges resolve to the SAME global persona node
    const edges = Array.from(h.store.edges()).filter((e) => e.predicate === "assigned-to" && e.from === "run:run2:pipeline:devclawRun980:requirements");
    expect(edges).toHaveLength(1);
    expect(edges[0].to).toBe("persona:friday");
  });
});

describe("cross-run edges (ruling #2: B case — reuse depends-on)", () => {
  it("builds new→old depends-on edges along the caller's tagSequence", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("v9.0.0-rc.8", DEVCLAW_RUN_FIXTURES.stageHistory), entry("v9.0.0-rc.9", DEVCLAW_RUN_FIXTURES.substageChain)],
      { time: FIXED_TIME, tagSequence: ["v9.0.0-rc.8", "v9.0.0-rc.9"] }
    );
    expect(report.crossRunEdges).toHaveLength(1);
    const e = report.crossRunEdges[0];
    expect(e.from).toBe("run:v9.0.0-rc.9:pipeline:e2e-full");
    expect(e.to).toBe("run:v9.0.0-rc.8:pipeline:pipeline-20260810-rc20");
    expect(e.predicate).toBe("depends-on");
    expect(e.added).toBe(true);
    expect(h.store.getEdge(e.from, e.to, "depends-on")?.status).toBe("active");
  });

  it("bridges over missing tags with a note instead of breaking the chain", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("v8", DEVCLAW_RUN_FIXTURES.stageHistory), entry("v10", DEVCLAW_RUN_FIXTURES.substageChain)],
      { time: FIXED_TIME, tagSequence: ["v8", "v9-never-imported", "v10"] }
    );
    expect(report.crossRunEdges).toHaveLength(1);
    expect(report.crossRunEdges[0].added).toBe(true);
    expect(report.crossRunEdges[0].from).toBe("run:v10:pipeline:e2e-full");
    expect(report.crossRunEdges[0].to).toBe("run:v8:pipeline:pipeline-20260810-rc20");
    expect(report.crossRunEdges[0].note).toContain("v9-never-imported");
  });

  it("ignores tagSequence entries that are absent from the batch (no edge, no error)", () => {
    const h = harness();
    const report = importRunLedger(h.store, h.gate, [entry("only", DEVCLAW_RUN_FIXTURES.stageHistory)], {
      time: FIXED_TIME,
      tagSequence: ["ghost", "only", "also-ghost"],
    });
    expect(report.crossRunEdges).toHaveLength(0);
    expect(report.totals.errors).toBe(0);
    expect(report.totals.imported).toBe(1);
  });
});

describe("dryRun (ruling #4: plan only, nothing lands)", () => {
  it("reports would-write counts without any store/audit side effect", () => {
    const h = harness();
    const nodesBefore = Array.from(h.store.nodes()).length;
    const edgesBefore = Array.from(h.store.edges()).length;
    const auditBefore = h.audit.readAudit().length;
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("dry", DEVCLAW_RUN_FIXTURES.substageChain), entry("bad", { pipelineId: 42 })],
      { time: FIXED_TIME, dryRun: true, tagSequence: ["dry"] }
    );
    expect(report.dryRun).toBe(true);
    expect(report.entries[0].status).toBe("planned");
    expect(report.entries[0].counts.nodesAdded).toBe(14);
    expect(report.entries[1].status).toBe("error");
    expect(Array.from(h.store.nodes())).toHaveLength(nodesBefore);
    expect(Array.from(h.store.edges())).toHaveLength(edgesBefore);
    expect(h.audit.readAudit()).toHaveLength(auditBefore);
    expect(report.crossRunEdges.every((e) => e.added === true)).toBe(true); // would-add
  });
});

describe("query integration over a multi-run graph (T3 support)", () => {
  function twoRunGraph(): LedgerHarness {
    const h = harness();
    importRunLedger(
      h.store,
      h.gate,
      [entry("older", DEVCLAW_RUN_FIXTURES.stageHistory), entry("newer", DEVCLAW_RUN_FIXTURES.substageChain)],
      { time: FIXED_TIME, tagSequence: ["older", "newer"] }
    );
    return h;
  }

  it("queryLineage walks across runs with injected depends-on predicates", () => {
    const h = twoRunGraph();
    const result = queryLineage(h.store, {
      start: "run:newer:pipeline:e2e-full:git-commit",
      direction: "backward",
      predicates: ["depends-on"],
      maxDepth: 100,
    });
    // the walk crosses the newer run root into the predecessor run root
    // (edge direction: later depends-on earlier — the walk stops at the
    // predecessor root; its own events depend ON it, not the reverse)
    expect(result.nodes).toContain("run:older:pipeline:pipeline-20260810-rc20");
  });

  it("traceRegressionPropagation reaches the predecessor run with default predicates (B-case payoff)", () => {
    const h = twoRunGraph();
    // anchor: a pending event in the newer run (git-commit has no status → suspect)
    const chain = traceRegressionPropagation(h.store, {
      failedNodeId: "run:newer:pipeline:e2e-full:git-commit",
      maxDepth: 20,
    });
    expect(chain.root).toBe("run:newer:pipeline:e2e-full:git-commit");
    expect(chain.chain.length).toBeGreaterThan(0);
    // the suspect chain crosses the newer run root into the predecessor run
    const reached = chain.chain.map((l) => l.nodeId);
    expect(reached).toContain("run:older:pipeline:pipeline-20260810-rc20");
  });

  it("findCommunities shows one large linked component plus size-1 namespaces leftovers", () => {
    const h = twoRunGraph();
    const all = findCommunities(h.store, { minimumSize: 1 });
    const linked = all.filter((c) => c.size > 1);
    expect(linked).toHaveLength(1); // the whole run chain hangs together
    expect(linked[0].size).toBe(14 + 3);
  });

  it("listLedgerNamespaces reports per-tag node counts and run roots", () => {
    const h = twoRunGraph();
    const namespaces = listLedgerNamespaces(h.store);
    expect(namespaces.map((n) => [n.tag, n.nodeCount])).toEqual([
      ["newer", 14],
      ["older", 3],
    ]);
    expect(namespaces[0].rootIds).toEqual(["run:newer:pipeline:e2e-full"]);
    expect(namespaces[0].namespace).toBe("run:newer");
  });
});
