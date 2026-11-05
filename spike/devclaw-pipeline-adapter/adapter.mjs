/**
 * devclaw-pipeline → claw-graph import adapter (SPIKE, not merged).
 *
 * Reads real devclaw `.devclaw/pipeline-state*.json` snapshots, normalizes each
 * to a face the frozen claw-graph import adapter recognizes, imports through
 * importRunLedger into an in-memory governed store, and emits:
 *   - graph-import-report.json
 *   - graph-sample.json
 *   - rsi-corpus.json
 *   - drift-baseline.json
 *
 * No source is fabricated: a record with only `currentStage`/`stage` becomes a
 * MINIMAL stage snapshot containing just that stage (no status invented when
 * absent); metadata-only records never become trajectories.
 *
 * Run: npm run build && node spike/devclaw-pipeline-adapter/adapter.mjs [devclawRoot]
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_INVARIANTS,
  DefaultPermissionChecker,
  GovernedWriteGate,
  InMemoryGraphStore,
  dumpGraph,
  importRunLedger,
  runImportPermissionRules,
} from "../../dist/src/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, "out");
const DEVCLAW_ROOT = path.resolve(process.argv[2] ?? path.join(HERE, "..", "..", "..", "devclaw"));
const DEVCLAW_DIR = path.join(DEVCLAW_ROOT, ".devclaw");
const TAG_RE = /^[A-Za-z0-9._-]+$/;

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function tagOf(raw, filename) {
  const version = typeof raw.version === "string" ? raw.version : null;
  const base = version ?? filename.replace(/^pipeline-state-?/, "").replace(/\.json$/, "");
  return base.startsWith("v") ? base : `v${base}`;
}

function normalize(raw, filename) {
  if (!isRecord(raw)) return null;
  const tag = tagOf(raw, filename);
  if (!TAG_RE.test(tag)) return { tag, invalid: "tag not filesystem/import safe" };

  if (isRecord(raw.stages) && Object.keys(raw.stages).length > 0) {
    return { tag, pipelineState: raw, shape: "stage-snapshot" };
  }
  if (Array.isArray(raw.stageHistory) && raw.stageHistory.length > 0) {
    return { tag, pipelineState: raw, shape: "stage-history" };
  }
  if (Array.isArray(raw.subStageHistory) && raw.subStageHistory.length > 0) {
    return { tag, pipelineState: raw, shape: "substage-chain" };
  }
  if (isRecord(raw.subStages) && Object.keys(raw.subStages).length > 0) {
    return { tag, pipelineState: raw, shape: "executor-ledger" };
  }

  const stage =
    typeof raw.currentStage === "string"
      ? raw.currentStage
      : typeof raw.stage === "string"
        ? raw.stage
        : null;
  if (stage !== null && stage.length > 0) {
    const status = typeof raw.status === "string" ? raw.status : undefined;
    return {
      tag,
      pipelineState: {
        ...raw,
        stages: { [stage]: status !== undefined ? { status } : {} },
        _adapter: {
          derivedFrom: "currentStage/status or stage/status",
          note: "minimal stage snapshot: only the recorded current stage; no other stages or history invented",
        },
      },
      shape: "stage-snapshot(derived)",
      derived: true,
    };
  }

  return { tag, pipelineState: raw, shape: "unknown" };
}

function semverKey(tag) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([A-Za-z0-9.-]+))?/.exec(tag);
  if (m === null) return [0, 0, 0, tag];
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ""];
}

function compareTags(a, b) {
  const ka = semverKey(a);
  const kb = semverKey(b);
  for (let i = 0; i < 3; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return String(ka[3]).localeCompare(String(kb[3]));
}

function gateDocsFor(tag, names) {
  return names
    .filter((name) => /gate.*\.md$/i.test(name) && name.includes(tag))
    .map((name) => ({ name, ref: path.relative(DEVCLAW_ROOT, path.join(DEVCLAW_DIR, name)) }));
}

function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const allFiles = fs.readdirSync(DEVCLAW_DIR);
  const names = allFiles
    .filter((name) => /^pipeline-state.*\.json$/.test(name))
    .sort();

  const normalized = [];
  const skipped = [];
  for (const name of names) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(path.join(DEVCLAW_DIR, name), "utf-8"));
    } catch (err) {
      skipped.push({
        file: name,
        reason: `unreadable JSON: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    const record = normalize(raw, name);
    if (record === null || record.invalid !== undefined) {
      skipped.push({ file: name, reason: record?.invalid ?? "not an object" });
      continue;
    }
    normalized.push({ ...record, file: name, original: raw, gateDocs: gateDocsFor(record.tag, allFiles) });
  }

  const byTag = new Map();
  for (const record of normalized) if (!byTag.has(record.tag)) byTag.set(record.tag, record);
  const entries = [...byTag.values()].sort((a, b) => compareTags(a.tag, b.tag));
  const tagSequence = entries.map((entry) => entry.tag);

  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(
    store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
  );
  const report = importRunLedger(
    store,
    gate,
    entries.map((entry) => ({
      tag: entry.tag,
      pipelineState: entry.pipelineState,
      ...(entry.gateDocs.length > 0 ? { gateDocs: entry.gateDocs } : {}),
    })),
    {
      tagSequence,
      sourcePrefix: "devclaw-spike",
      time: new Date("2026-10-20T00:00:00Z").toISOString(),
    },
  );
  const graphSample = dumpGraph(store);

  const rsiRecords = entries.map((entry) => {
    const raw = entry.pipelineState;
    const present = {
      runId: typeof raw.pipelineId === "string",
      stdout: Array.isArray(raw.stdout),
      files: isRecord(raw.files),
      errors: Array.isArray(raw.errors),
      config: isRecord(raw.config),
    };
    const missing = ["stdout", "files", "errors", "config"].filter((key) => !present[key]);
    return {
      runId: typeof raw.pipelineId === "string" ? raw.pipelineId : entry.tag,
      ledgerRef: path.relative(DEVCLAW_ROOT, path.join(DEVCLAW_DIR, entry.file)),
      tag: entry.tag,
      shape: entry.shape,
      derived: entry.derived === true,
      eligibleForCardLoop: missing.length === 0,
      missing,
      present,
      original: entry.original,
      note:
        missing.length === 0
          ? undefined
          : "devclaw pipeline-state is a stage snapshot; it carries no execution trajectory",
    };
  });

  const eligible = rsiRecords.filter((record) => record.eligibleForCardLoop);
  const gapSummary = {
    total: rsiRecords.length,
    eligible: eligible.length,
    ineligible: rsiRecords.length - eligible.length,
    missingFieldCounts: rsiRecords.reduce((acc, record) => {
      for (const field of record.missing) acc[field] = (acc[field] ?? 0) + 1;
      return acc;
    }, {}),
    verdict:
      eligible.length === 0
        ? "no devclaw pipeline-state record carries an execution trajectory; card loop has no source (not fabricated)"
        : "some records are eligible",
  };

  const corpus = {
    generatedAt: new Date().toISOString(),
    source: path.relative(process.cwd(), DEVCLAW_DIR),
    records: rsiRecords,
    eligibleCount: eligible.length,
    gapSummary,
  };
  const driftBaseline = {
    generatedAt: new Date().toISOString(),
    input: "devclaw pipeline-state records (no trajectory source)",
    samples: eligible.length,
    status: eligible.length === 0 ? "insufficient-data" : "baseline-ready",
    signals: [],
    note:
      eligible.length === 0
        ? "behavior drift needs task-run outcomes; devclaw records expose stages/gates, not run outcomes — baseline is explicitly empty, not zero-drift"
        : "eligible records available",
  };

  fs.writeFileSync(
    path.join(OUT, "graph-import-report.json"),
    `${JSON.stringify(
      {
        devclawRoot: DEVCLAW_ROOT,
        entries: entries.map((entry) => ({
          tag: entry.tag,
          file: entry.file,
          shape: entry.shape,
          derived: entry.derived === true,
          gateDocs: entry.gateDocs,
        })),
        skipped,
        report,
      },
      null,
      2,
    )}\n`,
  );
  fs.writeFileSync(path.join(OUT, "graph-sample.json"), `${JSON.stringify(graphSample, null, 2)}\n`);
  fs.writeFileSync(path.join(OUT, "rsi-corpus.json"), `${JSON.stringify(corpus, null, 2)}\n`);
  fs.writeFileSync(
    path.join(OUT, "drift-baseline.json"),
    `${JSON.stringify(driftBaseline, null, 2)}\n`,
  );

  console.log(
    JSON.stringify(
      {
        devclawRoot: DEVCLAW_ROOT,
        files: names.length,
        entries: entries.length,
        skipped: skipped.length,
        importStatuses: report.entries.map((entry) => ({
          tag: entry.tag,
          status: entry.status,
          shape: entry.shape,
        })),
        totals: report.totals,
        rsi: gapSummary,
        drift: driftBaseline.status,
        out: path.relative(process.cwd(), OUT),
      },
      null,
      2,
    ),
  );
}

main();
