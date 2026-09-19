// claw-graph v0.14 — host-writeback slots (design §9 groups A–F; task T2–T3).
//
// A: schema matrix (validateNode over the registered shapes)
// B: parse tolerance (field-level filtering, warnings, never throws)
// C: render/namespace (run-root landing, fixed key order, attrs preservation)
// D: idempotency / update / audit over the batch path
// E: permission face (v0.13 rules cover it — rejection face unchanged)
// F: backward compatibility (old fixtures carry no new keys; query face inert)
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import { importRunLedger } from "../src/ledger_import";
import type { LedgerEntry } from "../src/ledger_import";
import { listLedgerNamespaces, namespaceRunWrites } from "../src/ledger_import";
import { validateNode } from "../src/model";
import type { Node } from "../src/model";
import { InMemoryGraphStore } from "../src/store";
import {
  DEVCLAW_RUN_FIXTURES,
  RUN_IMPORT_PRINCIPAL,
  generateRunWrites,
  parseDevclawRun,
  runImportPermissionRules,
} from "../src/run_import";

const FIXED_TIME = "2026-09-04T12:00:00.000Z";

function taskNode(attrs: Record<string, unknown>): Node {
  return {
    id: "pipeline:probe",
    type: "task",
    attrs,
    provenance: { actor: "agent:test", action: "add", time: FIXED_TIME },
  };
}

function harness() {
  const store = new InMemoryGraphStore();
  const audit = new InMemoryAuditStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), DEFAULT_INVARIANTS, audit);
  return { store, audit, gate };
}

/** executor-ledger fixture with the v0.14 slots attached (inline variant; deterministic). */
function slotsRaw(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.executorLedger)) as Record<string, unknown>,
    acceptanceCost: { tokens: 123456, wallClockMs: 300000 },
    lifecycle: { stableRuns: 4, backwardRetention: 2, pathAttribution: "pipeline-clawgraph-v0100#v0.14.0" },
    ...overrides,
  };
}

// ── A. schema matrix ────────────────────────────────────────────────────────

describe("A — schema matrix (registered slots, closure maintained)", () => {
  it("legacy shapes stay accepted (no new keys)", () => {
    expect(validateNode(taskNode({ name: "a" })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", status: "completed" })).valid).toBe(true);
  });

  it("lifecycle accepts full / partial / empty blocks", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: 4, backwardRetention: 2, pathAttribution: "p#t" } })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: 1 } })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", lifecycle: {} })).valid).toBe(true);
  });

  it("acceptanceCost accepts numbers, explicit nulls and empty blocks (null = no source)", () => {
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: 123456, wallClockMs: 300000 } })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: null, wallClockMs: null } })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: null, wallClockMs: 1000 } })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: {} })).valid).toBe(true);
  });

  it("floats are accepted (faithful to the upstream `number` contracts — review ruling)", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: 1.5 } })).valid).toBe(true);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: 1.5 } })).valid).toBe(true);
  });

  it("negative values are rejected (counts/durations/token totals, minimum: 0)", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: -1 } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", lifecycle: { backwardRetention: -0.5 } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: -5 } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { wallClockMs: -1 } })).valid).toBe(false);
  });

  it("non-finite numbers are rejected", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: Number.NaN } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: Number.POSITIVE_INFINITY } })).valid).toBe(false);
  });

  it("type mismatches are rejected", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: "4" } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", lifecycle: { pathAttribution: 42 } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: "1" } })).valid).toBe(false);
  });

  it("null is rejected inside lifecycle (contract has no null) but accepted in cost", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: null } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: null } })).valid).toBe(true);
  });

  it("unknown nested keys are rejected (nested closure)", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: { stableRuns: 1, bogus: 2 } })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: { tokens: 1, bogus: 2 } })).valid).toBe(false);
  });

  it("non-object blocks are rejected", () => {
    expect(validateNode(taskNode({ name: "a", lifecycle: 42 })).valid).toBe(false);
    expect(validateNode(taskNode({ name: "a", acceptanceCost: "x" })).valid).toBe(false);
  });

  it("top-level stray keys stay rejected (closure regression on the extended schema)", () => {
    expect(validateNode(taskNode({ name: "a", stray: 1 })).valid).toBe(false);
  });
});

// ── B. parse tolerance ──────────────────────────────────────────────────────

describe("B — parse tolerance (field-level filtering, warnings, never throws)", () => {
  it("reads well-formed slots verbatim", () => {
    const parsed = parseDevclawRun(slotsRaw());
    expect(parsed.ok).toBe(true);
    expect(parsed.lifecycle).toEqual({ stableRuns: 4, backwardRetention: 2, pathAttribution: "pipeline-clawgraph-v0100#v0.14.0" });
    expect(parsed.acceptanceCost).toEqual({ tokens: 123456, wallClockMs: 300000 });
    expect(parsed.warnings).toEqual([]);
  });

  it("drops non-object blocks whole with a warning (block-level null included)", () => {
    const parsed = parseDevclawRun(slotsRaw({ lifecycle: null, acceptanceCost: 42 }));
    expect(() => parseDevclawRun(slotsRaw({ lifecycle: null, acceptanceCost: 42 }))).not.toThrow();
    expect(parsed.lifecycle).toBeUndefined();
    expect(parsed.acceptanceCost).toBeUndefined();
    expect(parsed.warnings).toContain("dropped lifecycle (not an object)");
    expect(parsed.warnings).toContain("dropped acceptanceCost (not an object)");
  });

  it("filters fields individually — a good field survives a bad neighbour in the same block", () => {
    const parsed = parseDevclawRun(
      slotsRaw({
        lifecycle: { stableRuns: 2, backwardRetention: -1, pathAttribution: 7 },
        acceptanceCost: { tokens: null, wallClockMs: "x" },
      })
    );
    expect(parsed.lifecycle).toEqual({ stableRuns: 2 });
    expect(parsed.acceptanceCost).toEqual({ tokens: null });
    expect(parsed.warnings).toContain("lifecycle.backwardRetention dropped (invalid value)");
    expect(parsed.warnings).toContain("lifecycle.pathAttribution dropped (invalid value)");
    expect(parsed.warnings).toContain("acceptanceCost.wallClockMs dropped (invalid value)");
  });

  it("field-level null: dropped inside lifecycle, kept inside cost", () => {
    const parsed = parseDevclawRun(
      slotsRaw({ lifecycle: { stableRuns: null }, acceptanceCost: { tokens: null } })
    );
    expect(parsed.lifecycle).toEqual({});
    expect(parsed.acceptanceCost).toEqual({ tokens: null });
    expect(parsed.warnings).toContain("lifecycle.stableRuns dropped (invalid value)");
  });

  it("unknown nested keys are dropped with a warning; empty blocks are kept", () => {
    const unknown = parseDevclawRun(slotsRaw({ lifecycle: { bogus: 1 }, acceptanceCost: { bogus: 2 } }));
    expect(unknown.lifecycle).toEqual({});
    expect(unknown.acceptanceCost).toEqual({});
    expect(unknown.warnings).toContain("lifecycle.bogus dropped (unknown key)");
    expect(unknown.warnings).toContain("acceptanceCost.bogus dropped (unknown key)");
  });

  it("unknown face returns before slot reading (slots stay off, rawKeys diagnose them)", () => {
    const parsed = parseDevclawRun({ pipelineId: "p-uf", lifecycle: { stableRuns: 1 }, acceptanceCost: { tokens: 1 } });
    expect(parsed.shape).toBe("unknown");
    expect(parsed.lifecycle).toBeUndefined();
    expect(parsed.acceptanceCost).toBeUndefined();
    const { store, gate } = harness();
    const report = importRunLedger(store, gate, [{ tag: "uf", pipelineState: { pipelineId: "p-uf", lifecycle: { stableRuns: 1 } } }], { time: FIXED_TIME });
    expect(report.entries[0].status).toBe("unsupported");
    expect(report.entries[0].rawKeys).toEqual(["lifecycle", "pipelineId"]);
  });
});

// ── C. render / namespace ───────────────────────────────────────────────────

describe("C — render lands slots on the run root only (fixed key order)", () => {
  it("run root attrs carry the slots in fixed order; event nodes stay clean", () => {
    const parsed = parseDevclawRun(slotsRaw({ status: "in_progress" }));
    const { nodes } = generateRunWrites(parsed, { time: FIXED_TIME, source: "fixture:slots" });
    const root = nodes.find((n) => n.id === "pipeline:pipeline-clawgraph-v0100");
    expect(root).toBeDefined();
    expect(Object.keys(root!.attrs)).toEqual(["name", "status", "lifecycle", "acceptanceCost"]);
    expect(root!.attrs.lifecycle).toEqual({ stableRuns: 4, backwardRetention: 2, pathAttribution: "pipeline-clawgraph-v0100#v0.14.0" });
    expect(root!.attrs.acceptanceCost).toEqual({ tokens: 123456, wallClockMs: 300000 });
    const event = nodes.find((n) => n.id.includes(":requirements"));
    expect(event).toBeDefined();
    expect("lifecycle" in event!.attrs).toBe(false);
    expect("acceptanceCost" in event!.attrs).toBe(false);
  });

  it("namespace rewrite preserves attrs verbatim", () => {
    const parsed = parseDevclawRun(slotsRaw());
    const writes = generateRunWrites(parsed, { time: FIXED_TIME, source: "fixture:slots" });
    const namespaced = namespaceRunWrites(writes, "v0.14.0");
    const original = writes.nodes.find((n) => n.id === "pipeline:pipeline-clawgraph-v0100");
    const rewritten = namespaced.nodes.find((n) => n.id === "run:v0.14.0:pipeline:pipeline-clawgraph-v0100");
    expect(rewritten!.attrs).toEqual(original!.attrs);
    expect(JSON.stringify(rewritten!.attrs)).toBe(JSON.stringify(original!.attrs));
  });

  it("batch import lands the slots on the namespaced run root", () => {
    const { store, gate } = harness();
    const report = importRunLedger(store, gate, [{ tag: "v0.14.0", pipelineState: slotsRaw() }], { time: FIXED_TIME });
    expect(report.entries[0].status).toBe("imported");
    const root = store.getNode("run:v0.14.0:pipeline:pipeline-clawgraph-v0100");
    expect(root?.attrs.lifecycle).toEqual({ stableRuns: 4, backwardRetention: 2, pathAttribution: "pipeline-clawgraph-v0100#v0.14.0" });
    expect(root?.attrs.acceptanceCost).toEqual({ tokens: 123456, wallClockMs: 300000 });
  });
});

// ── D. idempotency / update / audit ─────────────────────────────────────────

describe("D — idempotency and in-place update over the batch path", () => {
  it("re-import is a zero-write no-op (attrs equality covers the slots)", () => {
    const { store, gate } = harness();
    const entries: LedgerEntry[] = [{ tag: "t1", pipelineState: slotsRaw() }];
    const first = importRunLedger(store, gate, entries, { time: FIXED_TIME });
    expect(first.totals.opsIssued).toBeGreaterThan(0);
    const second = importRunLedger(store, gate, entries, { time: FIXED_TIME });
    expect(second.totals.opsIssued).toBe(0);
    expect(second.entries[0].status).toBe("unchanged");
  });

  it("old corpus re-imported with slots updates exactly the run root (audit carries before/after)", () => {
    const { store, gate, audit } = harness();
    importRunLedger(store, gate, [{ tag: "t1", pipelineState: JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.executorLedger)) }], { time: FIXED_TIME });
    const auditBefore = audit.readAudit().length;
    const report = importRunLedger(store, gate, [{ tag: "t1", pipelineState: slotsRaw() }], { time: FIXED_TIME });
    expect(report.entries[0].counts.nodesUpdated).toBe(1);
    expect(report.entries[0].counts.nodesAdded).toBe(0);
    const root = store.getNode("run:t1:pipeline:pipeline-clawgraph-v0100");
    expect(root?.attrs.lifecycle).toEqual({ stableRuns: 4, backwardRetention: 2, pathAttribution: "pipeline-clawgraph-v0100#v0.14.0" });
    const updates = audit.readAudit().slice(auditBefore).filter((e) => e.action === "update-node");
    expect(updates).toHaveLength(1);
    const before = updates[0].before;
    const after = updates[0].after;
    const beforeAttrs = before && "attrs" in before ? before.attrs : undefined;
    const afterAttrs = after && "attrs" in after ? after.attrs : undefined;
    expect(beforeAttrs).toBeDefined();
    expect(beforeAttrs).not.toHaveProperty("lifecycle");
    expect(afterAttrs).toHaveProperty("lifecycle");
    expect(afterAttrs).toHaveProperty("acceptanceCost");
  });
});

// ── E. permission face (zero change; rejection face unchanged) ──────────────

describe("E — permission face (v0.13 rules cover the write path; nothing widened)", () => {
  const checker = new DefaultPermissionChecker(runImportPermissionRules());

  it("run-import principal may update nodes carrying the new keys (subject wildcard)", () => {
    expect(checker.check(RUN_IMPORT_PRINCIPAL, "update-node", "node:run:t1:pipeline:p").allowed).toBe(true);
    expect(checker.check(RUN_IMPORT_PRINCIPAL, "add-node", "node:run:t1:pipeline:p").allowed).toBe(true);
  });

  it("other principals stay denied; update-edge stays outside the allow-list", () => {
    expect(checker.check("role:outsider", "update-node", "node:run:t1:pipeline:p").allowed).toBe(false);
    expect(checker.check("role:outsider", "add-node", "node:run:t1:pipeline:p").allowed).toBe(false);
    expect(checker.check(RUN_IMPORT_PRINCIPAL, "update-edge", "edge:run:t1:pipeline:p:run:t1:pipeline:q:depends-on").allowed).toBe(false);
  });
});

// ── F. backward compatibility ───────────────────────────────────────────────

describe("F — old corpus carries no new keys; query face is inert to slots", () => {
  it("every old fixture's nodes stay free of lifecycle/acceptanceCost", () => {
    for (const name of Object.keys(DEVCLAW_RUN_FIXTURES) as Array<keyof typeof DEVCLAW_RUN_FIXTURES>) {
      const parsed = parseDevclawRun(DEVCLAW_RUN_FIXTURES[name]);
      if (!parsed.ok || parsed.shape === "unknown") continue;
      expect(parsed.lifecycle).toBeUndefined();
      expect(parsed.acceptanceCost).toBeUndefined();
      const { nodes } = generateRunWrites(parsed, { time: FIXED_TIME, source: `fixture:${name}` });
      for (const node of nodes) {
        if (node.type !== "task") continue;
        expect("lifecycle" in node.attrs).toBe(false);
        expect("acceptanceCost" in node.attrs).toBe(false);
      }
    }
  });

  it("listLedgerNamespaces output is identical with and without slots (data, not topology)", () => {
    const plain = harness();
    const withSlots = harness();
    importRunLedger(plain.store, plain.gate, [{ tag: "t1", pipelineState: JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.executorLedger)) }], { time: FIXED_TIME });
    importRunLedger(withSlots.store, withSlots.gate, [{ tag: "t1", pipelineState: slotsRaw() }], { time: FIXED_TIME });
    expect(listLedgerNamespaces(withSlots.store)).toEqual(listLedgerNamespaces(plain.store));
  });
});
