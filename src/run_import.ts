// claw-graph v0.9.0 — devclaw run-import adapter: tolerant raw run JSON → canonical events
//
// Real devclaw run records are schema-drifted across ~20 historical files
// (surveyed 2026-09-04). This module owns the tolerant read side only:
// a typed parse layer (parseDevclawRun) with a closed detector set, plus
// in-repo raw fixtures (DEVCLAW_RUN_FIXTURES) mirroring the real samples.
// Render + governed write live in the same module (generateRunWrites, v0.9 T3).
//
// Detector set (D1): substage-chain (subStageHistory) / stage-snapshot
// (stages object of {status,...}) / stage-history (stageHistory) / unknown
// (pipelineId present but no recognized face — tolerated, no graph possible).
// Missing pipelineId → ok:false, skip the record. Unknown keys are silently
// ignored; explicit degradations go to warnings. Timeline order = the from
// sequence, never time-sorted.
//
// Licensed under the Apache License, Version 2.0

export type RunShape = "stage-snapshot" | "stage-history" | "substage-chain" | "unknown";

/** One canonical event — the render layer's only input. */
export interface RunEvent {
  /** Stage / substage name, verbatim (case preserved: PLAN vs plan live apart). */
  name: string;
  /** stage-snapshot only: the stage's recorded status. */
  status?: string;
  /** ISO-8601 time, converted from ms-epoch; omitted (with warning) on failed conversion. */
  at?: string;
  /** Out-chain: names entered after this one (≤1; stage-snapshot never has one). */
  precedes?: string[];
}

export interface RunParseResult {
  /** false = hard error (missing pipelineId) — the record is skipped, no graph possible. */
  ok: boolean;
  shape: RunShape;
  pipelineId: string;
  /** Deterministic order: chain faces = first-appearance in the from sequence; snapshot = stages key order. */
  events: RunEvent[];
  warnings: string[];
  errors: { reason: string }[];
  /** Run-level status when the raw record carries one (e.g. stage-snapshot "in_progress"). */
  runStatus?: string;
}

// ── Fixtures: in-repo mirrors of real run records (E2: .devclaw is an
//    overwrite-on-each-run snapshot — mirrors must be embedded copies, never
//    file references). Raw JSON on purpose: the parse layer eats raw.
//    Refresh = re-copy from source + bump the "mirrored at" note.

interface DevclawRunFixtures {
  /** stage-snapshot: own repo `.devclaw/pipeline-state.json` — v0.9.0 run in progress, 9 object stages. */
  stageSnapshot: Record<string, unknown>;
  /** substage-chain: `~/.openclaw/processes/e2e-full.json` — 12-step subStageHistory, current git-commit. */
  substageChain: Record<string, unknown>;
  /** stage-history: `~/.openclaw/processes/pipeline-20260810-rc20.json` — stages array + stageHistory (from:"" start). */
  stageHistory: Record<string, unknown>;
}

/** Mirrored 2026-09-04 from the sources noted above (see also docs/design/claw-graph-v0.9-detailed-design.md E1/E3/E4). */
export const DEVCLAW_RUN_FIXTURES: DevclawRunFixtures = {
  stageSnapshot: {
    pipelineId: "pipeline-clawgraph-v090",
    version: "0.9.0",
    project: "claw-graph",
    startedAt: "2026-09-04T19:38:00+08:00",
    stages: {
      PLAN: { status: "in_progress", note: "v0.9 devclaw run import PLAN(user 授权第一步)" },
      CODE: { status: "pending" },
      BUILD: { status: "pending" },
      TEST: { status: "pending" },
      RELEASE: { status: "pending" },
      DEPLOY: { status: "pending" },
      OPERATE: { status: "pending" },
      OBSERVE: { status: "pending" },
      GOVERN: { status: "pending" },
    },
    lastUpdated: "2026-09-04T19:38:00+08:00",
    status: "in_progress",
    currentStage: "PLAN",
    currentSubStage: "plan",
    latestRelease: "0.8.0",
    v080_9stage_complete: true,
  },
  substageChain: {
    pipelineId: "e2e-full",
    currentSubStage: "git-commit",
    subStageHistory: [
      { from: "requirements", to: "architecture", timestamp: 1787018826483, gateChecked: true, gatePassed: true },
      { from: "architecture", to: "iteration-planning", timestamp: 1787018826485, gateChecked: true, gatePassed: true },
      { from: "iteration-planning", to: "detailed-design", timestamp: 1787018826488, gateChecked: true, gatePassed: true },
      { from: "detailed-design", to: "design-review", timestamp: 1787018826489, gateChecked: true, gatePassed: true },
      { from: "design-review", to: "implementation", timestamp: 1787018826490, gateChecked: true, gatePassed: true },
      { from: "implementation", to: "code-review", timestamp: 1787018826491, gateChecked: false, gatePassed: true },
      { from: "code-review", to: "unit-test", timestamp: 1787018826491, gateChecked: true, gatePassed: true },
      { from: "unit-test", to: "testing", timestamp: 1787018826494, gateChecked: true, gatePassed: true },
      { from: "testing", to: "e2e-scenarios", timestamp: 1787018826495, gateChecked: true, gatePassed: true },
      { from: "e2e-scenarios", to: "performance-test", timestamp: 1787018826496, gateChecked: true, gatePassed: true },
      { from: "performance-test", to: "acceptance", timestamp: 1787018826497, gateChecked: true, gatePassed: true },
      { from: "acceptance", to: "git-commit", timestamp: 1787018826498, gateChecked: true, gatePassed: true },
    ],
    createdAt: 1787018826481,
    updatedAt: 1787018826498,
  },
  stageHistory: {
    pipelineId: "pipeline-20260810-rc20",
    version: "9.0.0-rc.20",
    currentStage: "CODE",
    previousStage: "PLAN",
    stageHistory: [
      { from: "", to: "PLAN", timestamp: 1786318800000 },
      { from: "PLAN", to: "CODE", timestamp: 1786323240000 },
    ],
    stages: ["PLAN", "CODE", "BUILD", "TEST", "RELEASE", "DEPLOY", "OPERATE", "OBSERVE", "GOVERN"],
    options: {},
    createdAt: 1786318800000,
    updatedAt: 1786323240000,
  },
};

// ── Tolerant parse (D1) ─────────────────────────────────────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function shapeOf(raw: Record<string, unknown>): RunShape {
  const ssh = raw.subStageHistory;
  if (Array.isArray(ssh)) {
    // Face recognized on ≥1 well-formed transition; empty history + a current
    // substage degrades to a single-event chain (the current point).
    const wellFormed = ssh.some((e) => isRecord(e) && typeof e.from === "string" && typeof e.to === "string");
    if (ssh.length > 0 && wellFormed) return "substage-chain";
    if (ssh.length === 0 && typeof raw.currentSubStage === "string") return "substage-chain";
  }
  if (isRecord(raw.stages)) return "stage-snapshot";
  if (Array.isArray(raw.stageHistory) && raw.stageHistory.some((e) => isRecord(e) && typeof e.from === "string")) {
    return "stage-history";
  }
  return "unknown";
}

/** ms-epoch → ISO-8601; undefined (with warning) on any failure — never throws. */
function epochToIso(v: unknown): string | undefined {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return undefined;
  try {
    const iso = new Date(v).toISOString();
    return Number.isNaN(Date.parse(iso)) ? undefined : iso;
  } catch {
    return undefined;
  }
}

/**
 * Tolerant parser: raw run JSON → canonical events. Pure, zero store/gate touch.
 * - Detector set closed at the four faces above; unrecognized shapes with a
 *   pipelineId return shape "unknown" (ok:true, no events) — tolerated, not fatal.
 * - Missing/non-string pipelineId → ok:false + errors (record skipped).
 * - Per-record degradations never throw: bad from/to entries are dropped with a
 *   warning; failed epoch conversions drop `at` with a warning; unknown top-level
 *   keys are silently ignored.
 */
export function parseDevclawRun(raw: unknown): RunParseResult {
  const warnings: string[] = [];
  const errors: { reason: string }[] = [];
  const fail = (reason: string): RunParseResult => ({
    ok: false,
    shape: "unknown",
    pipelineId: "",
    events: [],
    warnings,
    errors: [...errors, { reason }],
  });

  if (!isRecord(raw)) return fail("input is not a JSON object");
  const pipelineId = raw.pipelineId;
  if (typeof pipelineId !== "string" || pipelineId.length === 0) {
    return fail("missing pipelineId");
  }

  const shape = shapeOf(raw);
  if (shape === "unknown") {
    return { ok: true, shape, pipelineId, events: [], warnings: ["no recognized schema face"], errors: [] };
  }
  const events: RunEvent[] = [];
  const index = new Map<string, RunEvent>();

  const eventOf = (name: string, status?: string, at?: string): RunEvent => {
    const existing = index.get(name);
    if (existing) {
      if (existing.status === undefined && status !== undefined) existing.status = status;
      if (existing.at === undefined && at !== undefined) existing.at = at;
      return existing;
    }
    const event: RunEvent = { name, ...(status !== undefined ? { status } : {}), ...(at !== undefined ? { at } : {}) };
    index.set(name, event);
    events.push(event);
    return event;
  };

  /** One from→to transition. from:"" marks the run start — no empty-string node (E12). */
  const pushChainEntry = (from: unknown, to: unknown, at?: string): void => {
    if (typeof from !== "string" || typeof to !== "string" || to.length === 0) {
      warnings.push(`dropped chain transition (bad from/to: ${JSON.stringify({ from, to })})`);
      return;
    }
    if (from.length > 0) eventOf(from).precedes = [...(eventOf(from).precedes ?? []), to];
    eventOf(to, undefined, at);
  };

  /** Absent timestamp → silent degradation; present but unconvertible → warning, at omitted. */
  const atOf = (entry: Record<string, unknown>, where: string): string | undefined => {
    if (entry.timestamp === undefined) return undefined;
    const at = epochToIso(entry.timestamp);
    if (at === undefined) warnings.push(`${where} timestamp conversion failed; at omitted`);
    return at;
  };

  if (shape === "substage-chain") {
    const ssh = raw.subStageHistory;
    if (Array.isArray(ssh)) {
      if (ssh.length === 0 && typeof raw.currentSubStage === "string") {
        eventOf(raw.currentSubStage); // single current point, no history
      } else {
        for (const entry of ssh) {
          if (!isRecord(entry)) {
            warnings.push("dropped subStageHistory entry (not an object)");
            continue;
          }
          pushChainEntry(entry.from, entry.to, atOf(entry, "subStageHistory"));
        }
      }
    }
  }

  if (shape === "stage-history") {
    const sh = raw.stageHistory;
    if (Array.isArray(sh)) {
      for (const entry of sh) {
        if (!isRecord(entry)) {
          warnings.push("dropped stageHistory entry (not an object)");
          continue;
        }
        pushChainEntry(entry.from, entry.to, atOf(entry, "stageHistory"));
      }
    }
  }

  if (shape === "stage-snapshot") {
    const stages = raw.stages as Record<string, unknown>;
    for (const [name, value] of Object.entries(stages)) {
      const status = isRecord(value) && typeof value.status === "string" ? value.status : undefined;
      eventOf(name, status);
    }
  }

  const runStatus = typeof raw.status === "string" ? raw.status : undefined;
  return { ok: true, shape, pipelineId, events, warnings, errors, ...(runStatus ? { runStatus } : {}) };
}
