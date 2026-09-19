// claw-graph v0.14 — pre-change golden dump baseline (design §4; implement task step 0).
//
// Byte-level backward-compatibility lock: every branch's dump/report output for
// the six embedded v0.9 fixtures, captured BEFORE the v0.14 schema change and
// asserted byte-identical after it. Regenerate deliberately with
// CAPTURE_GOLDEN=1 (audit trail: the baseline file was produced pre-change).
//
// Licensed under the Apache License, Version 2.0

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import { dumpGraph } from "../src/dump";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import { importRunLedger } from "../src/ledger_import";
import type { LedgerEntry } from "../src/ledger_import";
import { InMemoryGraphStore } from "../src/store";
import {
  DEVCLAW_RUN_FIXTURES,
  RUN_IMPORT_PRINCIPAL,
  generateRunWrites,
  parseDevclawRun,
  runImportPermissionRules,
} from "../src/run_import";

const FIXED_TIME = "2026-09-04T12:00:00.000Z";
const GOLDEN_PATH = path.resolve(__dirname, "golden", "ledger-fixtures-dump.json");

const FIXTURE_ORDER = [
  "stageSnapshot",
  "substageChain",
  "stageHistory",
  "executorLedger",
  "devclawRun980",
  "executorLedgerDegraded",
] as const;

function harness() {
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(
    store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
    new InMemoryAuditStore()
  );
  return { store, gate };
}

/** Both import paths over the fixed fixture set — the v0.14 golden surface. */
function buildGolden() {
  const singleRun: Record<string, unknown> = {};
  for (const name of FIXTURE_ORDER) {
    const { store, gate } = harness();
    const parsed = parseDevclawRun(DEVCLAW_RUN_FIXTURES[name]);
    expect(parsed.ok).toBe(true);
    const { nodes, edges } = generateRunWrites(parsed, { time: FIXED_TIME, source: `fixture:${name}` });
    const guard = gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
    for (const n of nodes) guard.addNode(n);
    for (const e of edges) guard.addEdge(e);
    guard.commit();
    singleRun[name] = dumpGraph(store);
  }

  const { store, gate } = harness();
  const entries: LedgerEntry[] = FIXTURE_ORDER.map((name) => ({
    tag: name,
    pipelineState: DEVCLAW_RUN_FIXTURES[name],
  }));
  const report = importRunLedger(store, gate, entries, {
    time: FIXED_TIME,
    tagSequence: [...FIXTURE_ORDER],
  });
  const ledger = {
    dump: dumpGraph(store),
    entries: report.entries.map((e) => ({
      tag: e.tag,
      status: e.status,
      pipelineId: e.pipelineId,
      shape: e.shape,
      counts: e.counts,
      contentHash: e.contentHash,
    })),
    totals: report.totals,
    crossRunEdges: report.crossRunEdges,
  };

  return { singleRun, ledger };
}

describe("golden baseline — v0.13 behavior is byte-stable (design §4)", () => {
  it("fixtures import identically to the pre-v0.14 captured dump", () => {
    const actual = buildGolden();
    const serialized = `${JSON.stringify(actual, null, 2)}\n`;

    if (process.env.CAPTURE_GOLDEN === "1") {
      mkdirSync(path.dirname(GOLDEN_PATH), { recursive: true });
      writeFileSync(GOLDEN_PATH, serialized, "utf-8");
      return;
    }

    expect(existsSync(GOLDEN_PATH)).toBe(true);
    expect(serialized).toBe(readFileSync(GOLDEN_PATH, "utf-8"));
  });
});
