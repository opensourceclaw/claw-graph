// claw-graph v0.13 — batch ledger idempotency + tamper semantics (B group),
// permission surface, batch performance (D group).
//
// Design authority: docs/design/v0.13-detailed-design.md §4 (structural diff
// as the idempotency mechanism, contentHash as a report-level fingerprint
// only, in-place update-node with provenance preserved, no deletion —
// orphans reported), §4.4 single-tx atomic batch, review ruling #5.
//
// Licensed under the Apache License, Version 2.0

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import { DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { importRunLedger } from "../src/ledger_import";
import type { LedgerEntry } from "../src/ledger_import";
import { DEVCLAW_RUN_FIXTURES, RUN_IMPORT_PRINCIPAL, runImportPermissionRules } from "../src/run_import";
import { InMemoryGraphStore } from "../src/store";
import type { GraphStore } from "../src/store";
import { SqliteGraphStore } from "../src/sqlite_store";

const FIXED_TIME = "2026-09-12T12:00:00.000Z";
const LATER_TIME = "2026-09-12T18:30:00.000Z";

interface LedgerHarness {
  store: GraphStore;
  audit: InMemoryAuditStore;
  gate: GovernedWriteGate;
}

function harness(): LedgerHarness {
  const audit = new InMemoryAuditStore();
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), [], audit);
  return { store, audit, gate };
}

const entry = (tag: string, pipelineState: unknown, gateDocs?: LedgerEntry["gateDocs"]): LedgerEntry => ({
  tag,
  pipelineState,
  ...(gateDocs ? { gateDocs } : {}),
});

/** substage-chain with N events (chained from the fixture's transition shape). */
function chainWithEvents(pipelineId: string, names: string[]): Record<string, unknown> {
  return {
    pipelineId,
    subStageHistory: names.map((n, i) => ({
      from: i === 0 ? "" : names[i - 1],
      to: n,
      timestamp: 1787000000000 + i,
    })),
  };
}

describe("idempotency: structural diff (design §4.1)", () => {
  it("re-importing the identical batch issues zero ops and marks every entry unchanged", () => {
    const h = harness();
    const entries = [
      entry("rc9", DEVCLAW_RUN_FIXTURES.substageChain),
      entry("rc20", DEVCLAW_RUN_FIXTURES.stageHistory),
      entry("v090", DEVCLAW_RUN_FIXTURES.stageSnapshot),
    ];
    const first = importRunLedger(h.store, h.gate, entries, { time: FIXED_TIME });
    expect(first.totals.imported).toBe(3);
    const second = importRunLedger(h.store, h.gate, entries, { time: LATER_TIME });
    expect(second.totals.opsIssued).toBe(0);
    expect(second.entries.map((e) => e.status)).toEqual(["unchanged", "unchanged", "unchanged"]);
    for (const e of second.entries) {
      expect(e.counts.nodesAdded).toBe(0);
      expect(e.counts.nodesUpdated).toBe(0);
      expect(e.counts.edgesAdded).toBe(0);
      expect(e.counts.nodesSkipped).toBeGreaterThan(0);
      expect(e.orphans).toEqual([]);
    }
    expect(second.totals.nodesAdded).toBe(0);
    expect(second.totals.nodesUpdated).toBe(0);
    expect(second.totals.edgesAdded).toBe(0);
  });

  it("keeps first-import counts self-consistent: opsIssued = nodes + edges + docs + gate edges", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("rc9", DEVCLAW_RUN_FIXTURES.substageChain), entry("doc", DEVCLAW_RUN_FIXTURES.stageHistory, [{ name: "gate.md" }])],
      { time: FIXED_TIME }
    );
    expect(report.totals.opsIssued).toBe(
      report.totals.nodesAdded +
        report.totals.edgesAdded +
        report.totals.docsAdded +
        (report.totals.gateEdgesAdded ?? 0)
    );
  });

  it("contentHash is stable across injected times (time excluded) and reacts to status changes", () => {
    const h = harness();
    const raw = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.stageSnapshot));
    const a = importRunLedger(h.store, h.gate, [entry("snap-a", raw)], { time: FIXED_TIME }).entries[0];
    const h2 = harness();
    const b = importRunLedger(h2.store, h2.gate, [entry("snap-a", raw)], { time: LATER_TIME }).entries[0];
    expect(a.contentHash).toBeDefined();
    expect(a.contentHash?.value).toBe(b.contentHash?.value);

    // flip one status → different graph-visible projection → different hash
    (raw.stages.CODE as { status: string }).status = "completed";
    const h3 = harness();
    const c = importRunLedger(h3.store, h3.gate, [entry("snap-a", raw)], { time: FIXED_TIME }).entries[0];
    expect(c.contentHash?.value).not.toBe(a.contentHash?.value);
  });

  it("tampering one event status re-imports with exactly one update-node and audit before/after", () => {
    const h = harness();
    // stage-snapshot is the face whose per-event status is graph-visible
    const raw = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.stageSnapshot));
    const first = importRunLedger(h.store, h.gate, [entry("t", raw)], { time: FIXED_TIME });
    expect(first.totals.nodesAdded).toBe(10); // root + 9 stages

    (raw as { lastUpdated?: string }).lastUpdated = "2099-01-01"; // not graph-visible: ignored
    (raw.stages.CODE as { status: string }).status = "completed";
    const second = importRunLedger(h.store, h.gate, [entry("t", raw)], { time: LATER_TIME });
    expect(second.totals.opsIssued).toBe(1);
    expect(second.entries[0].counts.nodesUpdated).toBe(1);
    expect(second.entries[0].counts.nodesSkipped).toBe(9);
    const updated = h.store.getNode("run:t:pipeline:pipeline-clawgraph-v090:CODE");
    expect(updated?.attrs).toEqual({ name: "CODE", status: "completed" });

    const updates = h.audit.readAudit().filter((a) => a.action === "update-node");
    expect(updates).toHaveLength(1);
    expect(updates[0].entity).toBe("node:run:t:pipeline:pipeline-clawgraph-v090:CODE");
    expect(updates[0].before).toEqual({ attrs: { name: "CODE", status: "pending" } });
    expect(updates[0].after).toEqual({ attrs: { name: "CODE", status: "completed" } });
  });

  it("updates preserve the original provenance (who imported first stays); history lives in audit", () => {
    const h = harness();
    const raw = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.stageSnapshot));
    importRunLedger(h.store, h.gate, [entry("t", raw)], { time: FIXED_TIME });
    const before = h.store.getNode("run:t:pipeline:pipeline-clawgraph-v090:PLAN");
    expect(before?.provenance.time).toBe(FIXED_TIME);

    (raw.stages.PLAN as { status: string }).status = "completed";
    importRunLedger(h.store, h.gate, [entry("t", raw)], { time: LATER_TIME });
    const after = h.store.getNode("run:t:pipeline:pipeline-clawgraph-v090:PLAN");
    expect(after?.provenance.time).toBe(FIXED_TIME); // untouched by update-node
    expect(after?.attrs).toEqual({ name: "PLAN", status: "completed" });
  });

  it("added events become new nodes; removed events become orphans (never deleted)", () => {
    const h = harness();
    const raw = chainWithEvents("p-add-remove", ["a", "b", "c"]);
    importRunLedger(h.store, h.gate, [entry("t", raw)], { time: FIXED_TIME });

    const grown = importRunLedger(h.store, h.gate, [entry("t", chainWithEvents("p-add-remove", ["a", "b", "c", "d"]))], {
      time: LATER_TIME,
    });
    expect(grown.entries[0].counts.nodesAdded).toBe(1); // event d
    expect(grown.entries[0].counts.edgesAdded).toBe(1); // d depends-on c

    const shrunk = importRunLedger(h.store, h.gate, [entry("t", chainWithEvents("p-add-remove", ["a", "b"]))], {
      time: LATER_TIME,
    });
    expect(shrunk.entries[0].orphans.sort()).toEqual(["run:t:pipeline:p-add-remove:c", "run:t:pipeline:p-add-remove:d"]);
    expect(h.store.getNode("run:t:pipeline:p-add-remove:c")).toBeDefined(); // still there
    expect(h.store.getNode("run:t:pipeline:p-add-remove:d")).toBeDefined();
    // orphan reporting is stable across repeated imports (part of the idempotent report)
    const again = importRunLedger(h.store, h.gate, [entry("t", chainWithEvents("p-add-remove", ["a", "b"]))], {
      time: LATER_TIME,
    });
    expect(again.entries[0].orphans.sort()).toEqual(["run:t:pipeline:p-add-remove:c", "run:t:pipeline:p-add-remove:d"]);
  });

  it("archived edges are never resurrected by re-import", () => {
    const h = harness();
    const raw = chainWithEvents("p-archive", ["a", "b"]);
    importRunLedger(h.store, h.gate, [entry("t", raw)], { time: FIXED_TIME });

    // downstream governance action: archive an edge through its own principal
    const adminRules: PermissionRule[] = [{ id: "admin", principal: "role:admin", subject: "*", action: "*", allowed: true }];
    const adminGate = new GovernedWriteGate(h.store, new DefaultPermissionChecker(adminRules), [], h.audit);
    const guard = adminGate.guarded({ principal: "role:admin" });
    guard.updateEdge("run:t:pipeline:p-archive:b", "run:t:pipeline:p-archive:a", "depends-on", { status: "archived" });
    guard.commit();

    const again = importRunLedger(h.store, h.gate, [entry("t", raw)], { time: LATER_TIME });
    expect(again.totals.opsIssued).toBe(0); // presence+content unchanged → skip
    expect(h.store.getEdge("run:t:pipeline:p-archive:b", "run:t:pipeline:p-archive:a", "depends-on")?.status).toBe("archived");
  });

  it("same tag with different pipelineIds coexists without collision", () => {
    const h = harness();
    const report = importRunLedger(
      h.store,
      h.gate,
      [entry("t", chainWithEvents("pid-one", ["a", "b"])), entry("t", chainWithEvents("pid-two", ["a", "b"]))],
      { time: FIXED_TIME }
    );
    expect(report.totals.errors).toBe(0);
    expect(report.totals.imported).toBe(2);
    expect(h.store.getNode("run:t:pipeline:pid-one")).toBeDefined();
    expect(h.store.getNode("run:t:pipeline:pid-two")).toBeDefined();
  });

  it("flags a planned node id clashing with an existing node of a different type as an entry error", () => {
    const h = harness();
    // a foreign artifact already occupies the run root id
    const rules: PermissionRule[] = [{ id: "admin", principal: "role:admin", subject: "*", action: "*", allowed: true }];
    const adminGate = new GovernedWriteGate(h.store, new DefaultPermissionChecker(rules), [], h.audit);
    const guard = adminGate.guarded({ principal: "role:admin" });
    guard.addNode({
      id: "run:t:pipeline:pid-one",
      type: "artifact",
      attrs: { name: "occupied" },
      provenance: { actor: "role:admin", action: "add", time: FIXED_TIME },
    });
    guard.commit();

    const report = importRunLedger(h.store, h.gate, [entry("t", chainWithEvents("pid-one", ["a"]))], { time: FIXED_TIME });
    expect(report.entries[0].status).toBe("error");
    expect(report.entries[0].errors[0]).toContain("different type");
    expect(report.totals.opsIssued).toBe(0);
  });

  it("survives a full persistence round-trip: import → close → reopen → re-import issues zero ops", () => {
    const dir = mkdtempSync(join(tmpdir(), "claw-graph-ledger-"));
    const dbPath = join(dir, "ledger.db");
    try {
      const entries = [entry("v9", DEVCLAW_RUN_FIXTURES.substageChain), entry("v8", DEVCLAW_RUN_FIXTURES.stageHistory)];
      const first = (() => {
        const store = new SqliteGraphStore({ path: dbPath });
        const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), [], new InMemoryAuditStore());
        const report = importRunLedger(store, gate, entries, { time: FIXED_TIME });
        store.close();
        return report;
      })();
      expect(first.totals.opsIssued).toBeGreaterThan(0);

      const second = (() => {
        const store = new SqliteGraphStore({ path: dbPath });
        const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), [], new InMemoryAuditStore());
        const report = importRunLedger(store, gate, entries, { time: LATER_TIME });
        store.close();
        return report;
      })();
      expect(second.totals.opsIssued).toBe(0);
      expect(second.entries.map((e) => e.status)).toEqual(["unchanged", "unchanged"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("permission surface (additive update-node rule)", () => {
  it("allows RUN_IMPORT_PRINCIPAL add-* and update-node, keeps other principals default-deny", () => {
    const checker = new DefaultPermissionChecker(runImportPermissionRules());
    expect(checker.check(RUN_IMPORT_PRINCIPAL, "add-node", "node:run:t:pipeline:x").allowed).toBe(true);
    expect(checker.check(RUN_IMPORT_PRINCIPAL, "add-edge", "edge:run:t:pipeline:x:run:t:pipeline:y:depends-on").allowed).toBe(true);
    expect(checker.check(RUN_IMPORT_PRINCIPAL, "update-node", "node:run:t:pipeline:x").allowed).toBe(true);
    expect(checker.check("agent:someone", "update-node", "node:run:t:pipeline:x").allowed).toBe(false);
    expect(checker.check("agent:someone", "add-node", "node:anything").allowed).toBe(false);
  });

  it("a gate without the import rules fails the batch without half-writes (single-tx atomicity)", () => {
    const store = new InMemoryGraphStore();
    const emptyGate = new GovernedWriteGate(store, new DefaultPermissionChecker([]), [], new InMemoryAuditStore());
    expect(() =>
      importRunLedger(store, emptyGate, [entry("t", DEVCLAW_RUN_FIXTURES.substageChain)], { time: FIXED_TIME })
    ).toThrow(/permission stage/);
    expect(Array.from(store.nodes())).toHaveLength(0); // nothing landed
  });
});

describe("batch performance (design §4.4, calibration on InMemoryGraphStore)", () => {
  function syntheticRuns(count: number, eventsPerRun: number): LedgerEntry[] {
    const out: LedgerEntry[] = [];
    for (let i = 0; i < count; i++) {
      const names = Array.from({ length: eventsPerRun }, (_, k) => `step-${k}`);
      out.push(entry(`tag-${String(i).padStart(3, "0")}`, chainWithEvents(`pipeline-synthetic-${i}`, names)));
    }
    return out;
  }

  it("imports 40 synthetic runs (≈840 nodes + 840 edges) in one batch under 200ms", () => {
    const h = harness();
    const entries = syntheticRuns(40, 20);
    const t0 = performance.now();
    const report = importRunLedger(h.store, h.gate, entries, { time: FIXED_TIME });
    const elapsed = performance.now() - t0;
    expect(report.totals.imported).toBe(40);
    expect(report.totals.nodesAdded).toBe(40 * 21);
    expect(report.totals.edgesAdded).toBe(40 * 20);
    expect(elapsed).toBeLessThan(200);
  });

  it("dryRun over the same corpus stays under 100ms", () => {
    const h = harness();
    const entries = syntheticRuns(40, 20);
    const t0 = performance.now();
    const report = importRunLedger(h.store, h.gate, entries, { time: FIXED_TIME, dryRun: true });
    const elapsed = performance.now() - t0;
    expect(report.dryRun).toBe(true);
    expect(report.totals.entries).toBe(40);
    expect(elapsed).toBeLessThan(100);
  });
});
