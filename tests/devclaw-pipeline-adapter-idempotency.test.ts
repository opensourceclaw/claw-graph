/**
 * devclaw-pipeline adapter — batch import idempotency.
 *
 * The adapter's batch feeds importRunLedger with devclaw-shaped stage snapshots;
 * importing the same batch twice must report `unchanged` with zero write ops.
 */

import { describe, expect, it } from "vitest";
import {
  DEFAULT_INVARIANTS,
  DefaultPermissionChecker,
  GovernedWriteGate,
  InMemoryGraphStore,
  importRunLedger,
  runImportPermissionRules,
} from "../src/index";

const TIME = "2026-10-20T00:00:00.000Z";

function harness() {
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(
    store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
  );
  return { store, gate };
}

const entries = [
  {
    tag: "v1.0.0",
    pipelineState: {
      pipelineId: "devclaw-adapter-v1.0.0",
      version: "1.0.0",
      stages: { PLAN: { status: "completed" }, CODE: { status: "completed" } },
    },
  },
  {
    tag: "v1.1.0",
    pipelineState: {
      pipelineId: "devclaw-adapter-v1.1.0",
      version: "1.1.0",
      stages: { PLAN: { status: "completed" }, CODE: { status: "completed" } },
    },
  },
];

describe("devclaw-pipeline adapter — import idempotency", () => {
  it("importing the same batch twice yields unchanged with zero write ops", () => {
    const { store, gate } = harness();

    const first = importRunLedger(store, gate, entries, {
      time: TIME,
      tagSequence: ["v1.0.0", "v1.1.0"],
    });
    expect(first.entries.map((entry) => entry.status)).toEqual(["imported", "imported"]);
    expect(first.totals.nodesAdded).toBeGreaterThan(0);
    expect(first.totals.edgesAdded).toBeGreaterThan(0);

    const second = importRunLedger(store, gate, entries, {
      time: TIME,
      tagSequence: ["v1.0.0", "v1.1.0"],
    });
    expect(second.entries.map((entry) => entry.status)).toEqual(["unchanged", "unchanged"]);
    expect(second.totals).toMatchObject({
      imported: 0,
      unchanged: 2,
      nodesAdded: 0,
      nodesUpdated: 0,
      edgesAdded: 0,
      docsAdded: 0,
      opsIssued: 0,
    });
  });

  it("a changed state updates in place (never duplicates the run root)", () => {
    const { store, gate } = harness();
    importRunLedger(store, gate, entries, { time: TIME });

    const changed = [
      {
        tag: "v1.0.0",
        pipelineState: {
          pipelineId: "devclaw-adapter-v1.0.0",
          version: "1.0.0",
          stages: {
            PLAN: { status: "completed" },
            CODE: { status: "completed" },
            BUILD: { status: "in_progress" },
          },
        },
      },
    ];
    const report = importRunLedger(store, gate, changed, { time: TIME });
    expect(report.entries[0].status).toBe("imported");
    expect(report.totals.nodesAdded).toBe(1); // only BUILD; the root/others are updates/skips
    expect(report.totals.nodesUpdated).toBe(0);
  });
});
