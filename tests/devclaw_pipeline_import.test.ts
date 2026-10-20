// claw-graph v0.15 — devclaw pipeline composition: exact attribution,
// structured gate events, gated-by edges, idempotency, demo query.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEFAULT_INVARIANTS,
  DefaultPermissionChecker,
  GovernedWriteGate,
  InMemoryGraphStore,
  PREDICATE_DEFS,
  importDevclawPipeline,
  normalizeVerdict,
  parseGateDocText,
  runImportPermissionRules,
  scanDevclawPipeline,
  validateEdge,
} from "../src/index";
import type { Edge, Provenance } from "../src/model";

let root: string;
let devclawDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "claw-graph-devclaw-"));
  devclawDir = join(root, ".devclaw");
  mkdirSync(devclawDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function runFile(tag: string, pipelineId: string): void {
  const bare = tag.replace(/^v/, "");
  writeFileSync(
    join(devclawDir, `pipeline-state-${tag}.json`),
    JSON.stringify({
      pipelineId,
      version: bare,
      stages: { PLAN: { status: "completed" }, CODE: { status: "completed" } },
    }),
  );
}

function gateDoc(file: string, body: string): void {
  writeFileSync(join(devclawDir, file), body);
}

function gateReceipt(version: string, gate: string, status: string): string {
  return `# Gate: ${gate}\n\n**Version**: ${version}\n**Date**: 2026-10-20\n**Gate**: ${gate}-gate\n**Status**: ${status}\n`;
}

function harness() {
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(
    store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
  );
  return { store, gate };
}

const TIME = "2026-10-20T00:00:00.000Z";

describe("gated-by predicate (ADR-004)", () => {
  it("registers task → artifact in the state view", () => {
    expect(PREDICATE_DEFS["gated-by"]).toMatchObject({
      domainTypes: ["task"],
      rangeTypes: ["artifact"],
      view: "state",
    });
    const prov: Provenance = { actor: "agent:test", action: "import", time: TIME };
    const ok: Edge = { from: "run", to: "gate", predicate: "gated-by", status: "active", provenance: prov };
    const ctx = { resolveNodeType: (id: string) => (id === "run" ? "task" : "artifact") } as const;
    expect(validateEdge(ok, ctx).valid).toBe(true);
    expect(
      validateEdge(
        { ...ok, from: "gate", to: "run" },
        { resolveNodeType: (id: string) => (id === "run" ? "task" : "artifact") },
      ).valid,
    ).toBe(false);
  });
});

describe("exact-boundary attribution", () => {
  it("rc.1 does not swallow rc.10/rc.11/rc.19", () => {
    runFile("v9.0.0-rc.1", "devclaw-rc1");
    runFile("v9.0.0-rc.10", "devclaw-rc10");
    gateDoc("plan-approval-gate-v9.0.0-rc.1.md", gateReceipt("9.0.0-rc.1", "plan-approval", "🔴 Pending Approval"));
    gateDoc("build-gate-v9.0.0-rc.10.md", gateReceipt("9.0.0-rc.10", "build", "✅ PASSED"));
    gateDoc("build-gate-v9.0.0-rc.11.md", gateReceipt("9.0.0-rc.11", "build", "passed"));
    gateDoc("design-review-gate-v9.0.0-rc.19.md", gateReceipt("9.0.0-rc.19", "design-review", "passed"));

    const scan = scanDevclawPipeline({ projectRoot: root });
    expect(scan.attribution.rule).toBe("exact-boundary");
    expect(scan.attribution.attributedDocs).toBe(2);
    expect(scan.attribution.filenameMatches).toBe(2);
    expect(scan.attribution.excludedDocs.map((entry) => entry.file).sort()).toEqual([
      "build-gate-v9.0.0-rc.11.md",
      "design-review-gate-v9.0.0-rc.19.md",
    ]);
    const rc1 = scan.entries.find((entry) => entry.tag === "v9.0.0-rc.1");
    expect(rc1?.gateDocs?.map((doc) => doc.name)).toEqual(["plan-approval-gate-v9.0.0-rc.1.md"]);
    expect(scan.attribution.runsWithNoDocs).toEqual([]);
  });

  it("excludes a doc that matches more than one tag", () => {
    runFile("v1.0.0", "devclaw-v100");
    runFile("v1.0.1", "devclaw-v101");
    gateDoc("combined-gate-v1.0.0-v1.0.1.md", gateReceipt("1.0.0", "build", "passed"));
    const scan = scanDevclawPipeline({ projectRoot: root });
    expect(scan.attribution.attributedDocs).toBe(0);
    expect(scan.attribution.excludedDocs[0].reason).toContain("multiple tag matches");
  });

  it("explicit-only disables filename attribution", () => {
    runFile("v1.0.0", "devclaw-v100");
    gateDoc("build-gate-v1.0.0.md", gateReceipt("1.0.0", "build", "passed"));
    const scan = scanDevclawPipeline({ projectRoot: root, attribution: "explicit-only" });
    expect(scan.attribution.rule).toBe("none");
    expect(scan.attribution.attributedDocs).toBe(0);
    expect(scan.attribution.runsWithNoDocs).toEqual(["v1.0.0"]);
  });
});

describe("minimal stage snapshot (spike parity)", () => {
  it("derives a one-stage snapshot from a stage-only record without inventing history", () => {
    writeFileSync(
      join(devclawDir, "pipeline-state-v2.0.0.json"),
      JSON.stringify({ pipelineId: "devclaw-v200", version: "2.0.0", currentStage: "CODE", status: "in_progress" }),
    );
    const { store, gate } = harness();
    const report = importDevclawPipeline(store, gate, { projectRoot: root, time: TIME });
    expect(report.totals).toMatchObject({ imported: 1, unsupported: 0 });
    expect([...store.nodes()].map((node) => node.id).sort()).toEqual([
      "run:v2.0.0:pipeline:devclaw-v200",
      "run:v2.0.0:pipeline:devclaw-v200:CODE",
    ]);
    expect([...store.edges()]).toHaveLength(0);
  });
});

describe("markdown verdict normalization", () => {
  it("accepts the strict allowlist and rejects prose or conflicts", () => {
    expect(normalizeVerdict("✅ PASSED")).toBe("passed");
    expect(normalizeVerdict("✅ PASSED (after 2 fix rounds)")).toBe("passed");
    expect(normalizeVerdict("✅ Ready for Release")).toBe("passed");
    expect(normalizeVerdict("✅ APPROVED & RELEASED")).toBe("passed");
    expect(normalizeVerdict("❌ FAILED")).toBe("failed");
    expect(normalizeVerdict("🔴 Pending Approval")).toBe("pending");
    expect(normalizeVerdict("PASSED with conditions")).toBeNull();
    expect(normalizeVerdict("Low priority")).toBeNull();

    expect(parseGateDocText("x.md", "**Status**: PASSED\n**Decision**: FAILED\n").verdict).toBeUndefined();
  });

  it("labels markdown verdicts and extracts gate/date", () => {
    const meta = parseGateDocText(
      "plan-approval-gate-v1.0.0.md",
      gateReceipt("1.0.0", "plan-approval", "✅ PASSED"),
    );
    expect(meta).toMatchObject({
      gate: "plan-approval",
      verdict: "passed",
      verdictSource: "markdown-normalized",
      checkedAt: "2026-10-20T00:00:00.000Z",
    });
  });
});

describe("structured gate events", () => {
  it("overrides markdown, creates gate-event nodes, and skips bad lines", () => {
    runFile("v9.0.0-rc.1", "devclaw-rc1");
    gateDoc("plan-approval-gate-v9.0.0-rc.1.md", gateReceipt("9.0.0-rc.1", "plan-approval", "🔴 Pending Approval"));
    writeFileSync(
      join(devclawDir, "gate-events.jsonl"),
      [
        JSON.stringify({
          schemaVersion: 1,
          eventId: "evt-1",
          runId: "devclaw-rc1",
          pipelineId: "devclaw-rc1",
          gate: "plan-approval",
          verdict: "passed",
          actor: "Peter",
          timestamp: "2026-10-20T01:00:00.000Z",
          evidenceRef: ".devclaw/plan-approval-gate-v9.0.0-rc.1.md",
        }),
        JSON.stringify({
          schemaVersion: 1,
          eventId: "evt-2",
          runId: "devclaw-rc1",
          pipelineId: "devclaw-rc1",
          gate: "acceptance",
          verdict: "blocked",
          actor: "Edith",
          timestamp: "2026-10-20T02:00:00.000Z",
        }),
        "{bad json",
        JSON.stringify({ schemaVersion: 1, runId: "devclaw-rc1" }),
      ].join("\n"),
    );

    const scan = scanDevclawPipeline({ projectRoot: root });
    expect(scan.attribution.gateEvents).toMatchObject({ valid: 2, badLines: 2 });
    const docs = scan.entries[0].gateDocs ?? [];
    expect(docs).toHaveLength(2);
    expect(docs.find((doc) => doc.gate === "plan-approval")).toMatchObject({
      verdict: "passed",
      verdictSource: "structured",
    });
    expect(docs.find((doc) => doc.gate === "acceptance")).toMatchObject({
      verdict: "blocked",
      nodeKind: "gate-event",
      eventId: "evt-2",
    });
  });
});

describe("import + query + idempotency", () => {
  it("emits one gated-by edge per gate node and a reproducible pending query", () => {
    runFile("v9.0.0-rc.1", "devclaw-rc1");
    gateDoc("plan-approval-gate-v9.0.0-rc.1.md", gateReceipt("9.0.0-rc.1", "plan-approval", "🔴 Pending Approval"));
    const { store, gate } = harness();
    const report = importDevclawPipeline(store, gate, { projectRoot: root, time: TIME });

    expect(report.totals.gateEdgesAdded).toBe(1);
    expect(report.totals.edgesAdded).toBe(0);
    const runRoot = "run:v9.0.0-rc.1:pipeline:devclaw-rc1";
    const gateNode = "run:v9.0.0-rc.1:artifact:gate:plan-approval-gate-v9.0.0-rc.1.md";
    expect(store.getEdge(runRoot, gateNode, "gated-by")).toBeDefined();
    expect(store.getNode(gateNode)?.attrs).toMatchObject({
      gate: "plan-approval",
      verdict: "pending",
      verdictSource: "markdown-normalized",
    });
    expect([...store.inEdges(gateNode)].map((edge) => edge.from)).toEqual([runRoot]);

    const second = importDevclawPipeline(store, gate, { projectRoot: root, time: TIME });
    expect(second.totals).toMatchObject({
      imported: 0,
      unchanged: 1,
      gateEdgesAdded: 0,
      opsIssued: 0,
    });
  });

  it("creates a gate-event node when a structured event has no doc", () => {
    runFile("v1.0.0", "devclaw-v100");
    writeFileSync(
      join(devclawDir, "gate-events.jsonl"),
      JSON.stringify({
        schemaVersion: 1,
        eventId: "evt-xyz",
        runId: "devclaw-v100",
        pipelineId: "devclaw-v100",
        gate: "acceptance",
        verdict: "blocked",
        actor: "Edith",
        timestamp: "2026-10-20T03:00:00.000Z",
      }),
    );
    const { store, gate } = harness();
    importDevclawPipeline(store, gate, { projectRoot: root, time: TIME });
    const node = "run:v1.0.0:artifact:gate-event:evt-xyz";
    expect(store.getNode(node)).toMatchObject({
      type: "artifact",
      attrs: { name: "acceptance-gate-event-evt-xyz.md", kind: "gate-event", gate: "acceptance", verdict: "blocked", verdictSource: "structured" },
    });
    expect(store.getEdge("run:v1.0.0:pipeline:devclaw-v100", node, "gated-by")).toBeDefined();
  });
});
