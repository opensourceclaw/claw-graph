// claw-graph v0.9 — parse-layer tests (run-import T2): detector set, tolerant
// degradation, ms-epoch → ISO conversion, missing-pipelineId hard error.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { DEVCLAW_RUN_FIXTURES, parseDevclawRun } from "../src/run_import";

describe("detector set (D1)", () => {
  it("substage-chain: subStageHistory non-empty with well-formed transitions", () => {
    const r = parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain);
    expect(r.ok).toBe(true);
    expect(r.shape).toBe("substage-chain");
    expect(r.pipelineId).toBe("e2e-full");
    expect(r.warnings).toEqual([]);
  });

  it("same face at different depths (1/5/12 entries) still detects", () => {
    for (const n of [1, 5, 12]) {
      const raw = {
        pipelineId: `shallow-${n}`,
        subStageHistory: Array.from({ length: n }, (_, i) => ({
          from: `s${i}`,
          to: `s${i + 1}`,
          timestamp: 1787018826481 + i,
        })),
      };
      const r = parseDevclawRun(raw);
      expect(r.ok).toBe(true);
      expect(r.shape).toBe("substage-chain");
      expect(r.events).toHaveLength(n + 1);
    }
  });

  it("empty subStageHistory + currentSubStage degrades to a single current point", () => {
    const r = parseDevclawRun({ pipelineId: "p-single", subStageHistory: [], currentSubStage: "detailed-design" });
    expect(r.shape).toBe("substage-chain");
    expect(r.events.map((e) => e.name)).toEqual(["detailed-design"]);
  });

  it("stage-snapshot: stages object of {status,...}", () => {
    const r = parseDevclawRun(DEVCLAW_RUN_FIXTURES.stageSnapshot);
    expect(r.ok).toBe(true);
    expect(r.shape).toBe("stage-snapshot");
    expect(r.events).toHaveLength(9);
    expect(r.events[0]).toEqual({ name: "PLAN", status: "in_progress" });
    expect(r.events[1]).toEqual({ name: "CODE", status: "pending" });
    // object key order = declared order, no precedes (zero-edge honesty, D2)
    expect(r.events.every((e) => e.precedes === undefined)).toBe(true);
    expect(r.runStatus).toBe("in_progress");
  });

  it("stages-array face (no stageHistory) belongs to stage-history only when history exists, else tolerated unknown", () => {
    const r = parseDevclawRun(DEVCLAW_RUN_FIXTURES.stageHistory);
    expect(r.shape).toBe("stage-history");
    expect(r.events.map((e) => e.name)).toEqual(["PLAN", "CODE"]);
    // stages array + empty stageHistory: no chain to render → unknown face
    const arr = parseDevclawRun({
      pipelineId: "p-arr",
      stages: ["PLAN", "CODE"],
      stageHistory: [],
    });
    expect(arr.shape).toBe("unknown");
    expect(arr.ok).toBe(true);
    expect(arr.events).toEqual([]);
    expect(arr.warnings).toEqual(["no recognized schema face"]);
  });

  it("shape=unknown tolerates (never throws) and yields no events", () => {
    const r = parseDevclawRun({ pipelineId: "mystery", whatever: { nested: true } });
    expect(r.ok).toBe(true);
    expect(r.shape).toBe("unknown");
    expect(r.events).toEqual([]);
  });
});

describe("hard error: missing pipelineId (record skipped)", () => {
  it("absent pipelineId → ok:false with reason", () => {
    const r = parseDevclawRun({ subStageHistory: [{ from: "a", to: "b" }] });
    expect(r.ok).toBe(false);
    expect(r.errors).toEqual([{ reason: "missing pipelineId" }]);
    expect(r.events).toEqual([]);
  });

  it("non-string pipelineId → ok:false", () => {
    const r = parseDevclawRun({ pipelineId: 42 });
    expect(r.ok).toBe(false);
  });

  it("non-object input → ok:false", () => {
    expect(parseDevclawRun(null).ok).toBe(false);
    expect(parseDevclawRun("nope").ok).toBe(false);
    expect(parseDevclawRun([1, 2]).ok).toBe(false);
  });
});

describe("tolerant degradation", () => {
  it("ms-epoch → ISO (fixture values locked; at rides the entering event)", () => {
    const r = parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain);
    expect(r.events[0].name).toBe("requirements");
    expect(r.events[0].at).toBeUndefined(); // chain head: entry time predates the record
    expect(r.events[1].name).toBe("architecture");
    expect(r.events[1].at).toBe("2026-08-18T02:07:06.483Z");
    expect(r.events[2].at).toBe("2026-08-18T02:07:06.485Z");
    const sh = parseDevclawRun(DEVCLAW_RUN_FIXTURES.stageHistory);
    expect(sh.events[0].at).toBe("2026-08-09T23:40:00.000Z");
    expect(sh.events[1].at).toBe("2026-08-10T00:54:00.000Z");
  });

  it("missing timestamp → at omitted silently, chain still built", () => {
    const r = parseDevclawRun({
      pipelineId: "p-nots",
      subStageHistory: [
        { from: "requirements", to: "architecture" },
        { from: "architecture", to: "detailed-design", timestamp: 1787018826485 },
      ],
    });
    expect(r.ok).toBe(true);
    expect(r.events).toHaveLength(3);
    expect(r.events[0].at).toBeUndefined();
    expect(r.events[1].at).toBeUndefined();
    expect(r.events[2].at).toBe("2026-08-18T02:07:06.485Z");
    expect(r.warnings).toEqual([]);
  });

  it("unconvertible timestamp → at omitted + warning", () => {
    const r = parseDevclawRun({
      pipelineId: "p-badts",
      subStageHistory: [{ from: "a", to: "b", timestamp: "yesterday" }],
    });
    expect(r.ok).toBe(true);
    expect(r.events).toHaveLength(2);
    expect(r.events.every((e) => e.at === undefined)).toBe(true);
    expect(r.warnings).toContain("subStageHistory timestamp conversion failed; at omitted");
  });

  it("from:'' start does not create an empty-string node", () => {
    const r = parseDevclawRun(DEVCLAW_RUN_FIXTURES.stageHistory);
    expect(r.events.some((e) => e.name === "")).toBe(false);
    expect(r.events[0].name).toBe("PLAN");
  });

  it("missing gate keys degrade (entry still parsed)", () => {
    const r = parseDevclawRun({
      pipelineId: "p-nogate",
      subStageHistory: [
        { from: "requirements", to: "architecture" },
        { from: "architecture", to: "code-review", gateChecked: false, gatePassed: true },
      ],
    });
    expect(r.ok).toBe(true);
    expect(r.events.map((e) => e.name)).toEqual(["requirements", "architecture", "code-review"]);
    expect(r.events[0].precedes).toEqual(["architecture"]);
    expect(r.events[1].precedes).toEqual(["code-review"]);
  });

  it("bad from/to entries are dropped with a warning, face survives", () => {
    const r = parseDevclawRun({
      pipelineId: "p-mixed",
      subStageHistory: [
        { from: "requirements", to: "architecture" },
        { from: 42, to: "broken" },
        { from: "architecture", to: "unit-test" },
      ],
    });
    expect(r.ok).toBe(true);
    expect(r.shape).toBe("substage-chain");
    expect(r.events.map((e) => e.name)).toEqual(["requirements", "architecture", "unit-test"]);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("dropped chain transition");
  });

  it("unknown top-level keys are silently ignored", () => {
    const r = parseDevclawRun({
      pipelineId: "p-noise",
      v010_9stage_complete: true,
      latestRelease: "0.8.0",
      stages: { PLAN: { status: "done" } },
    });
    expect(r.ok).toBe(true);
    expect(r.shape).toBe("stage-snapshot");
    expect(r.warnings).toEqual([]);
  });

  it("stage missing status → status omitted, node still parsed", () => {
    const r = parseDevclawRun({ pipelineId: "p-nostatus", stages: { PLAN: {}, CODE: { status: "pending" } } });
    expect(r.events[0]).toEqual({ name: "PLAN" });
    expect(r.events[1]).toEqual({ name: "CODE", status: "pending" });
  });
});

describe("canonical chain order (never time-sorted)", () => {
  it("substage-chain events follow the from sequence in first-appearance order", () => {
    const r = parseDevclawRun(DEVCLAW_RUN_FIXTURES.substageChain);
    const names = r.events.map((e) => e.name);
    expect(names).toHaveLength(13);
    expect(names[0]).toBe("requirements");
    expect(names[12]).toBe("git-commit");
    expect(r.events[0].precedes).toEqual(["architecture"]);
    expect(r.events[11].precedes).toEqual(["git-commit"]);
    expect(r.events[12].precedes).toBeUndefined();
  });
});
