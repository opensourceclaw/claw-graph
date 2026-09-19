// claw-graph v0.9.0 — devclaw run-import adapter: tolerant raw run JSON → governed task graph
//
// Real devclaw run records are schema-drifted across ~20 historical files
// (surveyed 2026-09-04). This module owns the tolerant read side
// (parseDevclawRun, closed detector set) and the canonical render side
// (generateRunWrites): raw → canonical events → task-view writes. Fixtures
// (DEVCLAW_RUN_FIXTURES) mirror real samples as embedded raw JSON — the
// .devclaw file is an overwrite-per-run snapshot, so mirrors must be copies.
//
// Detector set (D1): substage-chain (subStageHistory) / executor-ledger
// (subStages — v9.8.0 mirror face; v0.10) / stage-snapshot (stages object of
// {status,...}) / stage-history (stageHistory) / unknown (pipelineId present
// but no recognized face — tolerated, no graph possible).
// Missing pipelineId → ok:false, skip the record. Unknown keys are silently
// ignored; explicit degradations go to warnings. Timeline order = the from
// sequence, never time-sorted.
//
// Render (D2): nodes are task-typed and pipeline-run scoped —
// `pipeline:<id>` (run root) / `pipeline:<id>:<name>` (events) — so stage
// names never collide with the v0.7 role-map anchors (stage:PLAN et al).
// Progression = `to depends-on from` edges + the chain head depends-on the
// run root. stage-snapshot carries no history → zero edges (no invented
// ordering). Import path (D4): writes go through GovernedWriteGate under
// RUN_IMPORT_PRINCIPAL's allow-list only (default-deny for everyone else);
// re-import of the same run is rejected (DuplicateWriteError → conflict),
// never upserted.
//
// Licensed under the Apache License, Version 2.0

import type { Edge, Node, Provenance, TaskAcceptanceCost, TaskLifecycleStats } from "./model";
import type { PermissionRule } from "./gate";

export type RunShape =
  | "stage-snapshot"
  | "stage-history"
  | "substage-chain"
  | "executor-ledger"
  | "unknown";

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
  /** executor-ledger only: responsible executor — devclaw registry role alias (friday/jarvis/test/karen/peter). */
  executor?: string;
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
  /** v0.14 host-writeback slots (run-level top-level raw keys; ADR-003): present only when carried. */
  lifecycle?: TaskLifecycleStats;
  acceptanceCost?: TaskAcceptanceCost;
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
  /** executor-ledger: `.devclaw` mirror face per devclaw v9.8.0 (90b0b38c) output semantics (see note below). */
  executorLedger: Record<string, unknown>;
  /** executor-ledger, v9.8.0 five-role closed loop through RELEASE (v0.11 F1 — see note below). */
  devclawRun980: Record<string, unknown>;
  /** executor-ledger, pre-L1b shape: same face, entries carry no executor → events still parse, zero coordination. */
  executorLedgerDegraded: Record<string, unknown>;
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
  // v9.8.0 mirror face (E2/E3): no in-the-wild v9.8.0 file exists — devclaw's
  // own .devclaw is a v9.7.0 artifact. Authoritative source = v9.8.0 output
  // semantics (StatePersistence.syncToProject conditional mirror + markSubStage
  // whole-stage seeding, asserted by devclaw L1b tests). Mirrored 2026-09-05.
  // SubStages carry {status, executor?, completedAt?}; executor = registry
  // static role alias; bucket/stage-entry order = definition order (serialized
  // object order, same rule-order philosophy as v0.9 stage-snapshot).
  executorLedger: {
    pipelineId: "pipeline-clawgraph-v0100",
    currentStage: "CODE",
    previousStage: "PLAN",
    stageHistory: [
      { from: "", to: "PLAN", timestamp: 1787018826481 },
      { from: "PLAN", to: "CODE", timestamp: 1787018826486 },
    ],
    currentSubStage: "design-review",
    subStages: {
      PLAN: {
        requirements: { status: "completed", executor: "friday", completedAt: 1787018826482 },
        architecture: { status: "completed", executor: "friday", completedAt: 1787018826484 },
        "iteration-planning": { status: "completed", executor: "friday", completedAt: 1787018826485 },
      },
      CODE: {
        "detailed-design": { status: "completed", executor: "jarvis", completedAt: 1787018826487 },
        "design-review": { status: "pending", executor: "friday" },
        implementation: { status: "pending", executor: "jarvis" },
        "code-review": { status: "pending", executor: "friday" },
        "unit-test": { status: "pending", executor: "jarvis" },
      },
    },
    updatedAt: 1787018826488,
  },
  // v0.11 F1 — devclaw v9.8.0 five-role closed-loop mirror (composite: no
  // in-the-wild file survives — .devclaw is overwrite-per-run). Timeline uses
  // real anchor times where available, all devclaw git log 2026-09-04 →
  // iteration-planning 8efb57df 21:04:07 / detailed-design 14ee8059 21:15:49 /
  // implementation 93347c60+4fbcd094+4fdf73a8 (21:22:32–21:28:12) / git-commit
  // 90b0b38c 23:43:59 / GH workflow 33898593446 (published 01:04:17 +0800);
  // release-approval 01:02 = plan-asserted value (Peter approval, no wild
  // file); PLAN/design-review/code-review/BUILD/TEST gaps = monotone estimates
  // (no commit rides them — tests write no commits). 19 events, registry
  // definition order; e2e-scenarios included (TEST 4 — source-of-truth audit,
  // Peter-ruled 2026-09-05).
  devclawRun980: {
    pipelineId: "devclawRun980",
    currentStage: "RELEASE",
    previousStage: "TEST",
    stageHistory: [
      { from: "", to: "PLAN", timestamp: 1788523800000 },
      { from: "PLAN", to: "CODE", timestamp: 1788527047000 },
      { from: "CODE", to: "BUILD", timestamp: 1788529800000 },
      { from: "BUILD", to: "TEST", timestamp: 1788531600000 },
      { from: "TEST", to: "RELEASE", timestamp: 1788536639000 },
    ],
    currentSubStage: "npm-publish",
    subStages: {
      PLAN: {
        requirements: { status: "completed", executor: "friday", completedAt: 1788523800000 },
        architecture: { status: "completed", executor: "friday", completedAt: 1788525000000 },
        "iteration-planning": { status: "completed", executor: "friday", completedAt: 1788527047000 },
      },
      CODE: {
        "detailed-design": { status: "completed", executor: "jarvis", completedAt: 1788527749000 },
        "design-review": { status: "completed", executor: "friday", completedAt: 1788528000000 },
        implementation: { status: "completed", executor: "jarvis", completedAt: 1788528492000 },
        "code-review": { status: "completed", executor: "friday", completedAt: 1788528900000 },
        "unit-test": { status: "completed", executor: "jarvis", completedAt: 1788529320000 },
      },
      BUILD: {
        "build-compile": { status: "completed", executor: "jarvis", completedAt: 1788529800000 },
        "integration-test": { status: "completed", executor: "jarvis", completedAt: 1788530280000 },
        "security-scan": { status: "completed", executor: "jarvis", completedAt: 1788530760000 },
      },
      TEST: {
        testing: { status: "completed", executor: "test", completedAt: 1788531600000 },
        "e2e-scenarios": { status: "completed", executor: "test", completedAt: 1788532800000 },
        "performance-test": { status: "completed", executor: "test", completedAt: 1788534300000 },
        acceptance: { status: "completed", executor: "test", completedAt: 1788535200000 },
      },
      RELEASE: {
        "git-commit": { status: "completed", executor: "friday", completedAt: 1788536639000 },
        "release-approval": { status: "completed", executor: "peter", completedAt: 1788541320000 },
        "github-release": { status: "completed", executor: "karen", completedAt: 1788541457000 },
        "npm-publish": { status: "completed", executor: "karen", completedAt: 1788541480000 },
      },
    },
    updatedAt: 1788541480000,
  },
  // Same mirror face without any executor field (half-L1b / legacy entries):
  // events still build, every entry warns, and no coordination can follow.
  executorLedgerDegraded: {
    pipelineId: "pipeline-clawgraph-v0100-degraded",
    currentStage: "CODE",
    previousStage: "PLAN",
    stageHistory: [
      { from: "", to: "PLAN", timestamp: 1787018826481 },
      { from: "PLAN", to: "CODE", timestamp: 1787018826486 },
    ],
    currentSubStage: "design-review",
    subStages: {
      PLAN: {
        requirements: { status: "completed", completedAt: 1787018826482 },
        architecture: { status: "completed", completedAt: 1787018826484 },
        "iteration-planning": { status: "completed", completedAt: 1787018826485 },
      },
      CODE: {
        "detailed-design": { status: "completed", completedAt: 1787018826487 },
        "design-review": { status: "pending" },
        implementation: { status: "pending" },
        "code-review": { status: "pending" },
        "unit-test": { status: "pending" },
      },
    },
    updatedAt: 1787018826488,
  },
};

// ── Executor → persona bridge (D3, single table — review minor #1) ───────
// Mirrors devclaw permissions/role.ts PERSONA_TO_ROLE semantics; the executor
// domain (process Role, types.ts L79) has "test" where role-map personas have
// "edith" — legacyToCanonical declares test ≡ edith ≡ Tester, so the executor
// endpoint resolves to the role-map persona the combined graph already knows.
// Display = persona proper name (role-map persona attrs {name}). Unknown
// executors get no persona: fail-closed warning in the render layer.

const EXECUTOR_PERSONAS: Record<string, { persona: string; display: string }> = {
  friday: { persona: "friday", display: "Friday" },
  jarvis: { persona: "jarvis", display: "Jarvis" },
  test: { persona: "edith", display: "Edith" },
  karen: { persona: "karen", display: "Karen" },
  peter: { persona: "peter", display: "Peter" },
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
  // executor-ledger sits after substage-chain (E2: the processesDir full file
  // carries BOTH keys → substage-chain keeps v0.9 behavior byte-identical);
  // before stage-snapshot/stage-history (the .devclaw mirror may keep legacy
  // stages/stageHistory keys alongside the new subStages → ledger wins).
  if (isRecord(raw.subStages)) {
    const buckets = Object.values(raw.subStages);
    const ledgerish = buckets.some(
      (bucket) =>
        isRecord(bucket) &&
        Object.values(bucket).some((entry) => isRecord(entry) && typeof entry.status === "string")
    );
    if (ledgerish) return "executor-ledger";
  }
  if (isRecord(raw.stages)) return "stage-snapshot";
  if (Array.isArray(raw.stageHistory) && raw.stageHistory.some((e) => isRecord(e) && typeof e.from === "string")) {
    return "stage-history";
  }
  return "unknown";
}

/**
 * v0.14 host-writeback slots (design §2.4): tolerant FIELD-LEVEL read of the
 * run-level top-level `lifecycle` / `acceptanceCost` raw keys. The parse layer
 * only ever emits schema-conforming values — a malformed value is dropped with
 * a warning (never thrown, never passed through), so a bad slot can never
 * reach the write gate and roll an import batch back. A malformed block
 * (non-object, incl. null) is dropped whole; fields inside are filtered
 * individually; a block that exists but filters to `{}` is kept (faithful
 * projection of a declared block, still schema-valid).
 */
function readHostSlots(
  raw: Record<string, unknown>,
  warnings: string[]
): { lifecycle?: TaskLifecycleStats; acceptanceCost?: TaskAcceptanceCost } {
  const out: { lifecycle?: TaskLifecycleStats; acceptanceCost?: TaskAcceptanceCost } = {};

  const blockOf = (key: string): Record<string, unknown> | undefined => {
    const value = raw[key];
    if (value === undefined) return undefined;
    if (!isRecord(value)) {
      warnings.push(`dropped ${key} (not an object)`);
      return undefined;
    }
    return value;
  };
  const countOf = (block: Record<string, unknown>, key: string, field: string): number | undefined => {
    const value = block[field];
    if (value === undefined) return undefined;
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
    warnings.push(`${key}.${field} dropped (invalid value)`);
    return undefined;
  };

  const lifecycleBlock = blockOf("lifecycle");
  if (lifecycleBlock) {
    const lifecycle: TaskLifecycleStats = {};
    const stableRuns = countOf(lifecycleBlock, "lifecycle", "stableRuns");
    const backwardRetention = countOf(lifecycleBlock, "lifecycle", "backwardRetention");
    if (stableRuns !== undefined) lifecycle.stableRuns = stableRuns;
    if (backwardRetention !== undefined) lifecycle.backwardRetention = backwardRetention;
    if (typeof lifecycleBlock.pathAttribution === "string") {
      lifecycle.pathAttribution = lifecycleBlock.pathAttribution;
    } else if (lifecycleBlock.pathAttribution !== undefined) {
      warnings.push("lifecycle.pathAttribution dropped (invalid value)");
    }
    for (const key of Object.keys(lifecycleBlock)) {
      if (key !== "stableRuns" && key !== "backwardRetention" && key !== "pathAttribution") {
        warnings.push(`lifecycle.${key} dropped (unknown key)`);
      }
    }
    out.lifecycle = lifecycle;
  }

  const costBlock = blockOf("acceptanceCost");
  if (costBlock) {
    const acceptanceCost: TaskAcceptanceCost = {};
    // number | null per the devclaw rc.3 contract: null = explicit "no source".
    for (const field of ["tokens", "wallClockMs"] as const) {
      const value = costBlock[field];
      if (value === undefined) continue;
      if (value === null) {
        acceptanceCost[field] = null;
      } else if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
        acceptanceCost[field] = value;
      } else {
        warnings.push(`acceptanceCost.${field} dropped (invalid value)`);
      }
    }
    for (const key of Object.keys(costBlock)) {
      if (key !== "tokens" && key !== "wallClockMs") {
        warnings.push(`acceptanceCost.${key} dropped (unknown key)`);
      }
    }
    out.acceptanceCost = acceptanceCost;
  }

  return out;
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

  if (shape === "executor-ledger") {
    // One event per substage entry; order = stage-bucket key order, then
    // entry key order — serialized definition order (D2 rule-order, same
    // philosophy as stage-snapshot). No precedes: a subStages ledger is a
    // status snapshot, not a transition history.
    const subStages = raw.subStages as Record<string, unknown>;
    for (const [bucket, entries] of Object.entries(subStages)) {
      if (!isRecord(entries)) {
        warnings.push(`dropped executor-ledger stage ${bucket} (not an object)`);
        continue;
      }
      for (const [name, value] of Object.entries(entries)) {
        if (!isRecord(value)) {
          warnings.push(`dropped executor-ledger entry ${bucket}/${name} (not an object)`);
          continue;
        }
        const status = typeof value.status === "string" ? value.status : undefined;
        let executor: string | undefined;
        if (value.executor !== undefined) {
          if (typeof value.executor === "string") {
            executor = value.executor;
            // Unknown executor → fail-closed: the render layer has no persona
            // to point at (parse owns the only warning channel — generateRunWrites
            // stays a pure {nodes, edges} producer, v0.9 signature untouched).
            if (!EXECUTOR_PERSONAS[executor]) {
              warnings.push(`unsupported executor ${executor}; coordination edge omitted`);
            }
          } else warnings.push(`executor missing for ${name} (non-string value)`);
        } else {
          warnings.push(`executor missing for ${name}`);
        }
        let at: string | undefined;
        if (value.completedAt !== undefined) {
          at = epochToIso(value.completedAt);
          if (at === undefined) warnings.push(`executor-ledger ${name} completedAt conversion failed; at omitted`);
        }
        const event: RunEvent = { name, ...(status !== undefined ? { status } : {}) };
        if (executor !== undefined) event.executor = executor;
        if (at !== undefined) event.at = at;
        // substage ids are globally unique across stages (devclaw registry);
        // duplicate event names would surface as a write conflict downstream.
        events.push(event);
      }
    }
  }

  const runStatus = typeof raw.status === "string" ? raw.status : undefined;
  const slots = readHostSlots(raw, warnings);
  return {
    ok: true,
    shape,
    pipelineId,
    events,
    warnings,
    errors,
    ...(runStatus ? { runStatus } : {}),
    ...slots,
  };
}

// ── Render: canonical events → governed writes (D2, D4) ─────────────────

/** Trusted writer identity for run imports. Module constant — never read from params or raw run fields. */
export const RUN_IMPORT_PRINCIPAL = "role:run-import-adapter";

/**
 * Allow-list for run imports: add-* (v0.9) plus update-node (v0.13 additive —
 * batch ledger re-imports update differing attrs in place; single-run imports
 * only ever add, so the extra rule never fires for them). Every other
 * principal is default-deny (no rule matches).
 */
export function runImportPermissionRules(): PermissionRule[] {
  return [
    { id: "run-import-add", principal: RUN_IMPORT_PRINCIPAL, subject: "*", action: "add-*", allowed: true },
    { id: "run-import-update", principal: RUN_IMPORT_PRINCIPAL, subject: "*", action: "update-node", allowed: true },
  ];
}

const runRootId = (pipelineId: string): string => `pipeline:${pipelineId}`;
const eventId = (pipelineId: string, name: string): string => `pipeline:${pipelineId}:${name}`;

/**
 * Pure render: parsed run → task-view nodes/edges. No store/gate dependency.
 * - run root `pipeline:<id>` (task) + one task node per event `pipeline:<id>:<name>`
 * - chain faces: progression edges `to depends-on from`, plus the chain head
 *   `depends-on` the run root; single-event chain heads also attach to the root
 * - stage-snapshot: nodes only — zero edges (no history to order on, D2 honesty)
 * - executor-ledger: zero chain edges (snapshot, D2); one `assigned-to`
 *   coordination edge per event with an executor → persona agent node
 *   (`persona:<persona>`, attrs {name} only — no role: the executor face has no
 *   canonical role source, role-map owns that in combined imports, D3). Persona
 *   nodes are self-produced by default so a single run-import stands alone;
 *   `opts.personaNodes: false` emits edges only — for combined repos where
 *   role-map already owns `persona:<id>` (duplicate adds are conflicts, never
 *   upserts, so a second producer must opt out). Unknown executors were
 *   warned at parse time and produce neither node nor edge here.
 * Deterministic: nodes in event order (run root first, personas in first-use
 * order), edges in event order.
 * `opts.time` is injectable for deterministic replay/tests; defaults to now.
 * `opts.source` names the input (fixture/file); defaults to `devclaw-run:<id>`.
 */
export function generateRunWrites(
  parsed: RunParseResult,
  opts?: { time?: string; source?: string; personaNodes?: boolean }
): { nodes: Node[]; edges: Edge[] } {
  // ok:false (missing pipelineId) or unknown face → nothing graphable, honest empty
  if (!parsed.ok || parsed.shape === "unknown") return { nodes: [], edges: [] };
  const provenance: Provenance = {
    actor: RUN_IMPORT_PRINCIPAL,
    action: "import",
    time: opts?.time ?? new Date().toISOString(),
    source: opts?.source ?? `devclaw-run:${parsed.pipelineId}`,
  };
  const nodes: Node[] = [
    {
      id: runRootId(parsed.pipelineId),
      type: "task",
      // v0.14: run-level host-writeback slots ride the run root only (never
      // event nodes); fixed key order keeps dumps stable. graph stores these,
      // never interprets them (ADR-003).
      attrs: {
        name: parsed.pipelineId,
        ...(parsed.runStatus ? { status: parsed.runStatus } : {}),
        ...(parsed.lifecycle ? { lifecycle: parsed.lifecycle } : {}),
        ...(parsed.acceptanceCost ? { acceptanceCost: parsed.acceptanceCost } : {}),
      },
      provenance,
    },
  ];
  for (const e of parsed.events) {
    nodes.push({
      id: eventId(parsed.pipelineId, e.name),
      type: "task",
      attrs: { name: e.name, ...(e.status ? { status: e.status } : {}) },
      provenance,
    });
  }

  const chain = parsed.shape === "substage-chain" || parsed.shape === "stage-history";
  const edges: Edge[] = [];
  if (chain && parsed.events.length > 0) {
    // chain head attaches to the run root (run initiation precedes everything)
    edges.push({
      from: eventId(parsed.pipelineId, parsed.events[0].name),
      to: runRootId(parsed.pipelineId),
      predicate: "depends-on",
      status: "active",
      provenance,
    });
    for (const e of parsed.events) {
      for (const next of e.precedes ?? []) {
        edges.push({
          from: eventId(parsed.pipelineId, next),
          to: eventId(parsed.pipelineId, e.name),
          predicate: "depends-on",
          status: "active",
          provenance,
        });
      }
    }
  }

  if (parsed.shape === "executor-ledger") {
    // coordination edges ride every event that carries an executor; persona
    // nodes are self-produced on first use (default) or left to role-map
    // (`personaNodes: false`). Deterministic: first-use event order.
    const withPersonas = opts?.personaNodes !== false;
    const personaId = (executor: string): string => `persona:${EXECUTOR_PERSONAS[executor].persona}`;
    const used: { id: string; name: string }[] = [];
    const seen = new Set<string>();
    for (const e of parsed.events) {
      if (e.executor === undefined || !EXECUTOR_PERSONAS[e.executor]) continue;
      const id = personaId(e.executor);
      edges.push({
        from: eventId(parsed.pipelineId, e.name),
        to: id,
        predicate: "assigned-to",
        status: "active",
        provenance,
      });
      if (withPersonas && !seen.has(id)) {
        seen.add(id);
        used.push({ id, name: EXECUTOR_PERSONAS[e.executor].display });
      }
    }
    for (const p of used) {
      nodes.push({ id: p.id, type: "agent", attrs: { name: p.name }, provenance });
    }
  }
  return { nodes, edges };
}
