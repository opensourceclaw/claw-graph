// claw-graph v0.13.0 — real-corpus ledger smoke (read-only over devclaw).
//
// Boundary: this script only READS devclaw's `.devclaw/` and
// `~/.openclaw/processes/` (readdir/readFile/stat). Zero writes, zero git
// operations, zero devclaw repo mutation — the graph lives in memory.
//
// Runs the four review-mandated checks (design §5.2 + review follow-up #2):
//   1. cross-run lineage walk (injected depends-on predicates)
//   2. cross-run regression propagation (default predicates — B-case payoff)
//   3. community shape over the linked chain
//   4. namespace directory (per-run scale proof)
// plus the idempotency assertion (immediate re-import issues zero ops).
//
// Usage: node scripts/ledger-smoke.mjs   (requires a prior `npm run build`)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  DefaultPermissionChecker,
  GovernedWriteGate,
  InMemoryAuditStore,
  InMemoryGraphStore,
  findCommunities,
  importRunLedger,
  listLedgerNamespaces,
  queryLineage,
  runImportPermissionRules,
  scanLedgerDir,
  traceRegressionPropagation,
} from "../dist/src/index.js";

const REPO = fileURLToPath(new URL("../", import.meta.url));
const DEVCLAW_DIR = process.env.DEVCLAW_DIR ?? new URL("../devclaw/.devclaw/", `file://${REPO}`).pathname;
const PROCESSES_DIR = join(homedir(), ".openclaw", "processes");
const SOURCE_PREFIX = "smoke";

// ── corpus assembly (caller side: file ↔ run attribution is explicit here) ──

function scanProcessesDir(dir) {
  const entries = [];
  const skipped = [];
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith(".json"));
  } catch (e) {
    return { entries, skipped: [{ file: dir, reason: String(e) }] };
  }
  for (const name of names) {
    const file = join(dir, name);
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      const version = typeof raw?.version === "string" && raw.version.length > 0 ? raw.version : undefined;
      const tag = (version ?? name.replace(/\.json$/, "")).replace(/:/g, "_");
      entries.push({ tag, file, pipelineState: raw, mtime: statSync(file).mtimeMs });
    } catch (e) {
      skipped.push({ file, reason: String(e) });
    }
  }
  return { entries, skipped };
}

function scanDevclawDir(dir) {
  const { entries, skipped } = scanLedgerDir(dir);
  const withMeta = entries.map((e) => ({ ...e, mtime: statSync(e.file).mtimeMs }));
  // gate docs: devclaw drops build-gate-<version>.md next to the snapshots
  const gateNames = (() => {
    try {
      return readdirSync(dir).filter((n) => n.startsWith("build-gate-") && n.endsWith(".md"));
    } catch {
      return [];
    }
  })();
  const withDocs = withMeta.map((e) => ({
    ...e,
    gateDocs: gateNames
      .filter((n) => n === `build-gate-${e.tag}.md`)
      .map((n) => ({ name: n, ref: `devclaw:.devclaw/${n}` })),
  }));
  return { entries: withDocs, skipped };
}

// ── smoke ────────────────────────────────────────────────────────────────────

const devclaw = scanDevclawDir(DEVCLAW_DIR);
const processes = scanProcessesDir(PROCESSES_DIR);
const all = [...devclaw.entries, ...processes.entries].sort((a, b) => a.mtime - b.mtime); // caller-supplied order: mtime ascending
const tagSequence = all.map((e) => e.tag);

console.log(`corpus: ${all.length} entries (devclaw ${devclaw.entries.length}, processes ${processes.entries.length}); skipped: ${devclaw.skipped.length + processes.skipped.length}`);

const store = new InMemoryGraphStore();
const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), [], new InMemoryAuditStore());
const entries = all.map(({ tag, pipelineState, gateDocs }) => ({ tag, pipelineState, ...(gateDocs?.length ? { gateDocs } : {}) }));

// pre-flight: would-write plan (zero side effects)
const dry = importRunLedger(store, gate, entries, { tagSequence, dryRun: true, sourcePrefix: SOURCE_PREFIX });
console.log(`dryRun: ${JSON.stringify(dry.totals)}`);
console.log(`  unsupported sample: ${dry.entries.filter((e) => e.status === "unsupported").slice(0, 3).map((e) => `${e.tag} rawKeys=[${(e.rawKeys ?? []).slice(0, 5).join(",")}]`).join(" | ")}`);

// real import
const first = importRunLedger(store, gate, entries, { tagSequence, sourcePrefix: SOURCE_PREFIX });
console.log(`import: ${JSON.stringify(first.totals)}`);
console.log(`  cross-run edges added: ${first.crossRunEdges.filter((e) => e.added).length} / planned ${first.crossRunEdges.length}`);

// idempotency: immediate re-import must be a no-op
const second = importRunLedger(store, gate, entries, { tagSequence, sourcePrefix: SOURCE_PREFIX });
if (second.totals.opsIssued !== 0) {
  console.error(`FAIL: re-import issued ${second.totals.opsIssued} ops (expected 0)`);
  process.exit(1);
}
console.log(`re-import: opsIssued=0 ✓ (idempotent)`);

// ── query integration (four checks) ─────────────────────────────────────────

let failures = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures += 1;
};

// 1. lineage: injected depends-on predicates walk backward across run roots
const newestNamespace = listLedgerNamespaces(store).at(-1);
const newestRoot = newestNamespace?.rootIds[0];
const lineage = newestRoot
  ? queryLineage(store, { start: newestRoot, direction: "backward", predicates: ["depends-on"], maxDepth: 1000 })
  : { nodes: [] };
const crossRunRoots = lineage.nodes.filter((n) => n.startsWith("run:") && !n.startsWith(`${newestNamespace.namespace}:`));
check("lineage walk crosses run roots (injected depends-on)", crossRunRoots.length > 0, `${crossRunRoots.length} predecessor roots reached of ${listLedgerNamespaces(store).length - 1} earlier runs`);

// 2. regression propagation on the caller-chosen chain (default predicates)
const importedTags = first.entries.filter((e) => e.status === "imported");
const anchorReport = importedTags.at(-1);
const anchorRoot = anchorReport ? `run:${anchorReport.tag}:pipeline:${anchorReport.pipelineId}` : undefined;
const propagation = anchorRoot
  ? traceRegressionPropagation(store, { failedNodeId: anchorRoot, maxDepth: 500 })
  : { chain: [] };
const propagationCross = propagation.chain.filter((l) => l.nodeId.startsWith("run:") && anchorRoot && !l.nodeId.startsWith(`run:${anchorReport.tag}:`));
check("traceRegressionPropagation crosses into predecessor runs (default predicates)", propagationCross.length > 0, `${propagation.chain.length} chain links, ${propagationCross.length} cross-run nodes`);

// 3. community: the linked chain forms one big component
const communities = findCommunities(store, { minimumSize: 1 });
const big = communities.filter((c) => c.size > 1);
check("community shows a single large linked component", big.length === 1, `components=${communities.length}, largest size=${big[0]?.size ?? 0}`);

// 4. namespace directory: per-run scale proof
const namespaces = listLedgerNamespaces(store);
check("listLedgerNamespaces reports per-run scale", namespaces.length > 0, `${namespaces.length} namespaces, total ${namespaces.reduce((n, x) => n + x.nodeCount, 0)} nodes`);
for (const ns of namespaces.slice(0, 8)) console.log(`  ${ns.namespace}: ${ns.nodeCount} nodes`);

console.log(failures === 0 ? "\nSMOKE OK (4/4 checks + idempotency)" : `\nSMOKE FAILED (${failures} check(s))`);
process.exit(failures === 0 ? 0 : 1);
