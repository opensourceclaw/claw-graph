// claw-graph v0.11.0 — audit evidence package: registry snapshot + graph-side
// run aggregation (T2) + bundle assembly / crossCheck / contentHash (T4)
//
// Division of labor (v0.11 design D1): the imported graph authoritatively
// answers "who (assigned-to persona) + when imported (provenance/audit) +
// anchor (nodeId/auditSeq)"; stage, definition order and the five-question
// roles come from a STATIC registry snapshot — the graph never recorded
// completion stage/time (run_import E2/E3: event attrs are {name, status}
// only; store iteration order is not an interface promise), so no ordering
// is invented from graph state. The registry snapshot here = devclaw
// SubStageRegistry v9.8.0 (tag 90b0b38c), machine-parsed 2026-09-05:
// 27 items — TEST carries 4 (testing/e2e-scenarios/performance-test/
// acceptance). The v0.11 review erratum counted 26 and dropped
// e2e-scenarios; source-of-truth audit at tag 90b0b38c found the full entry
// (in-chain: security-scan → testing → e2e-scenarios → performance-test →
// acceptance → git-commit), Peter-ruled 2026-09-05: registry keeps all 27
// (F1 = 19 events, 20 of 27 carry no evidence role).
//
// Assembly (T4, design D2/D3): collectPipelineEvidence(store, pipelineId,
// opts) — graph aggregation, then GitHub anchors (injected adapter) and the
// optional raw mirror as cross-check sources. crossCheck is rule-driven
// (design D3): R1 release existence (github-release event status × tag deref
// presence — 404 is a determined absence), R2 executor corroboration
// (graph assigned-to persona × raw mirror executor; raw missing = "missing",
// never a mismatch), R3 anchor presentation (tag deref commitSha is shown,
// never judged — E5 deviation is a reportable fact). A mismatch never
// rewrites anything: it lands in cross.state with a rule-scoped note.
// contentHash = sha256 over the canonical JSON minus the hash field itself.
// generatedAt honors opts.now for deterministic output.
//
// SUBSTAGE_REGISTRY is exported for the deep-equal test locks (counts,
// order, stage buckets) but is NOT re-exported from index.ts — the registry
// is an internal adapter detail; bundles carry the derived facts
// (substage → stage → role), not the snapshot itself.
//
// Licensed under the Apache License, Version 2.0

import { createHash } from "node:crypto";
import type { AuditStore } from "./audit";
import type { GithubAnchors } from "./github_anchors";
import type { NodeId } from "./model";
import type { RunParseResult } from "./run_import";
import { parseDevclawRun } from "./run_import";
import type { DivergenceReport, PropagationChain } from "./regression";
import type { GraphStore } from "./store";

// ── Registry snapshot (devclaw v9.8.0, tag 90b0b38c — see header) ────────

/** The five evidence questions (executive summary rows); 7 of 27 substages map to one. */
export type EvidenceRole = "design" | "implement" | "accept" | "approve" | "release";

export interface SubStageSnapshot {
  /** devclaw registry id — the canonical substage name. */
  id: string;
  /** devclaw stage bucket (PLAN … GOVERN). */
  stage: string;
  /** Evidence role this substage answers (7 of 27 carry one). */
  role?: EvidenceRole;
}

/** Definition order = array order (devclaw registry id order, machine-parsed). */
export const SUBSTAGE_REGISTRY: readonly SubStageSnapshot[] = [
  // PLAN ×3 (PlanAgent / friday)
  { id: "requirements", stage: "PLAN" },
  { id: "architecture", stage: "PLAN" },
  { id: "iteration-planning", stage: "PLAN" },
  // CODE ×5 (CodeAgent / jarvis; design-review + code-review are Friday's)
  { id: "detailed-design", stage: "CODE", role: "design" },
  { id: "design-review", stage: "CODE" },
  { id: "implementation", stage: "CODE", role: "implement" },
  { id: "code-review", stage: "CODE" },
  { id: "unit-test", stage: "CODE" },
  // BUILD ×3 (CodeAgent / jarvis)
  { id: "build-compile", stage: "BUILD" },
  { id: "integration-test", stage: "BUILD" },
  { id: "security-scan", stage: "BUILD" },
  // TEST ×4 (TestAgent / edith — e2e-scenarios kept per source-of-truth audit)
  { id: "testing", stage: "TEST", role: "accept" },
  { id: "e2e-scenarios", stage: "TEST" },
  { id: "performance-test", stage: "TEST" },
  { id: "acceptance", stage: "TEST", role: "accept" },
  // RELEASE ×4 (git-commit=friday, release-approval=peter, release=karen — ADR-008)
  { id: "git-commit", stage: "RELEASE" },
  { id: "release-approval", stage: "RELEASE", role: "approve" },
  { id: "github-release", stage: "RELEASE", role: "release" },
  { id: "npm-publish", stage: "RELEASE", role: "release" },
  // DEPLOY ×2 / OPERATE ×2 / OBSERVE ×2 / GOVERN ×2
  { id: "deploy", stage: "DEPLOY" },
  { id: "deploy-verify", stage: "DEPLOY" },
  { id: "operate", stage: "OPERATE" },
  { id: "health-check", stage: "OPERATE" },
  { id: "observe", stage: "OBSERVE" },
  { id: "metrics-collect", stage: "OBSERVE" },
  { id: "govern", stage: "GOVERN" },
  { id: "rsi-trigger", stage: "GOVERN" },
];

interface RegistryEntry extends SubStageSnapshot {
  order: number;
}

const registryBySubstage = new Map<string, RegistryEntry>(
  SUBSTAGE_REGISTRY.map((s, order) => [s.id, { ...s, order }])
);

/**
 * persona id (assigned-to endpoint suffix) → devclaw executor role alias —
 * the inverse of run_import's EXECUTOR_PERSONAS, same source (devclaw
 * permissions/role.ts: "test" ≡ "edith" bijection). No edge → executor is
 * omitted at aggregation time, never guessed from elsewhere.
 */
const PERSONA_TO_EXECUTOR: Readonly<Record<string, string>> = {
  friday: "friday",
  jarvis: "jarvis",
  edith: "test",
  karen: "karen",
  peter: "peter",
};

// ── Graph-side run aggregation (design D1, T2) ───────────────────────────

/** One run event as the imported graph can evidence it (registry definition order). */
export interface GraphEventEvidence {
  /** Registry id (definition order); unregistered names surface verbatim. */
  substage: string;
  /** Registry stage bucket; "unknown" for unregistered names. */
  stage: string;
  /** Evidence role this substage answers (registry coverage only). */
  role?: EvidenceRole;
  /** Event node attrs.status (the graph's own record — parse-time value). */
  status?: string;
  /** Executor alias resolved from the assigned-to persona endpoint; omitted when no edge exists. */
  executor?: string;
  /** assigned-to persona id (endpoint suffix, e.g. "edith"). */
  persona?: string;
  /** Import facts resident on the node. */
  graph: {
    nodeId: string;
    /** node.provenance.time — import time, the only time the graph knows (E2). */
    importedAt: string;
    /** Seq of the entity's first add-node audit record; omitted when audit is not injected. */
    auditSeq?: number;
  };
}

export interface RunGraphEvidence {
  pipelineId: string;
  /** Run root import time (same batch as every event node). Empty when the run is absent from the graph. */
  importedAt: string;
  /** Registry definition order; unregistered names trail in graph iteration order. */
  events: GraphEventEvidence[];
  /** Unregistered substage names the graph carries (registry does not know them). */
  unknownSubstages: string[];
}

export interface GatherEvidenceOptions {
  /** Audit read source — the graph carries no audit channel; inject the gate's AuditStore. */
  audit?: AuditStore;
}

/**
 * Aggregate one run's evidence from the imported graph. Pure read, never
 * throws, never invents: stage/order from the static registry snapshot
 * (never insertion order), executor from assigned-to persona endpoints only,
 * no completion times (the graph has none — E2/E3 honesty).
 * Precondition: the run's import wrote `pipeline:<id>` + `pipeline:<id>:<name>`
 * nodes (any run-import shape); a graph without those nodes yields empty
 * evidence, not an error.
 */
export function gatherRunEvidence(
  store: GraphStore,
  pipelineId: string,
  opts?: GatherEvidenceOptions
): RunGraphEvidence {
  const prefix = `pipeline:${pipelineId}:`;
  const rootId = `pipeline:${pipelineId}`;
  const root = store.getNode(rootId);

  const known: GraphEventEvidence[] = [];
  const unknown: GraphEventEvidence[] = [];
  for (const node of store.nodes()) {
    if (!node.id.startsWith(prefix)) continue;
    const substage = node.id.slice(prefix.length);
    const registry = registryBySubstage.get(substage);
    const evidence: GraphEventEvidence = {
      substage,
      stage: registry?.stage ?? "unknown",
      ...(registry?.role !== undefined ? { role: registry.role } : {}),
      ...(typeof node.attrs.status === "string" ? { status: node.attrs.status } : {}),
      ...executorOf(store, node.id),
      graph: {
        nodeId: node.id,
        importedAt: node.provenance.time,
        ...(opts?.audit !== undefined ? { auditSeq: auditSeqOf(opts.audit, node.id) } : {}),
      },
    };
    (registry ? known : unknown).push(evidence);
  }

  // Deterministic: known events in registry definition order, unregistered
  // names trail in store iteration order (no other ordering exists for them).
  known.sort((a, b) => registryBySubstage.get(a.substage)!.order - registryBySubstage.get(b.substage)!.order);
  const events = [...known, ...unknown];

  return {
    pipelineId,
    importedAt: root?.provenance.time ?? events[0]?.graph.importedAt ?? "",
    events,
    unknownSubstages: unknown.map((e) => e.substage),
  };
}

/** assigned-to persona endpoint → executor alias; no matching edge → omitted. */
function executorOf(store: GraphStore, nodeId: string): { executor?: string; persona?: string } {
  for (const edge of store.outEdges(nodeId)) {
    if (edge.predicate !== "assigned-to") continue;
    const persona = edge.to.startsWith("persona:") ? edge.to.slice("persona:".length) : undefined;
    if (persona !== undefined && PERSONA_TO_EXECUTOR[persona] !== undefined) {
      return { executor: PERSONA_TO_EXECUTOR[persona], persona };
    }
  }
  return {};
}

/** First add-node audit record for the entity (readAudit is seq-ascending). */
function auditSeqOf(audit: AuditStore, nodeId: string): number | undefined {
  const entries = audit.readAudit({ entity: `node:${nodeId}`, action: "add-node" });
  return entries.length > 0 ? entries[0].seq : undefined;
}

// ── Bundle types (design D2 — schema draft mirrored as types; tests
//    deep-lock field presence/absence, no TypeBox double-shape) ────────────

export type CrossState = "ok" | "missing" | "mismatch";

/** One event as the bundle carries it. Absent optional fields = honest "missing". */
export interface EventEvidence {
  substage: string;
  stage: string;
  role?: EvidenceRole;
  /** Event node attrs.status — the graph's own record. */
  status?: string;
  /** Executor alias from the graph (assigned-to persona inversion); absent when the graph has no edge. */
  executor?: string;
  /** Persona display name (persona node attrs.name; falls back to the persona id). */
  persona?: string;
  /** Raw-mirror completion time (parse of the raw run JSON — the ONLY completion-time source, E2). */
  completedAt?: string;
  /** Import facts resident on the graph node. */
  graph: { nodeId: string; importedAt: string; auditSeq?: number };
  /** Verified anchors (design D2): only github-release/npm-publish can anchor in v0.11 (release face). */
  anchors?: { releaseTag?: string; releaseUrl?: string };
  /** Rule outcome. `note` carries the two-source detail for every non-ok state (render prints it verbatim). */
  cross: { state: CrossState; note?: string };
}

export interface EvidenceSummaryRow {
  /** The role's closing substage in registry order (accept → acceptance when present). */
  substage: string;
  executor: string;
  persona: string;
}

/** Five-question answer keyed by role; an unanswered question is absent (rendered "missing"). */
export type EvidenceSummary = Partial<Record<EvidenceRole, EvidenceSummaryRow>>;

export type TagRefState = "ok" | "absent" | "unavailable";

export interface ReleaseEvidence {
  /** Tag deref measurement (R1 input + R3 presentation). "absent" = 404 — determined. */
  tagRef: { state: TagRefState; note?: string };
  /** R3: deref commitSha — presented, never judged (E5: tag ≠ release-bump commit). */
  commitSha?: string;
  /** GitHub Release measured for the tag. */
  githubRelease?: {
    releaseId: number;
    htmlUrl: string;
    publishedAt: string;
    authorLogin: string;
    name?: string;
  };
}

/**
 * v0.12.0 — caller-supplied regression-propagation evidence (design §5, ruling
 * #4: the bundle NEVER runs the query itself — assembly stays pure aggregation;
 * the caller traces propagation first and hands the result in).
 *
 * R3 SEMANTIC DIRECTION (hard warning, mirrors src/regression.ts): every
 * suspicionScore carried here is RISK-flavored — HIGHER = MORE SUSPICIOUS.
 * Do NOT feed it into quality-score consumers without inversion (claw-rl
 * OutcomePrecisionFace.contractRisk is a QUALITY score, higher = better;
 * straight feeding would reward damage — cf. claw-eva v2.6.0 ruling #2).
 */
export interface RegressionEvidence {
  mode: "first-divergence" | "cluster-fallback";
  root: NodeId | null;
  /** ChainLink projection: score + basis ids (reasons stay in the query output). */
  chain: Array<{
    nodeId: NodeId;
    depth: number;
    suspicionScore: number;
    bases: string[];
    executor?: string;
  }>;
  divergence?: DivergenceReport["divergence"];
  chainBroken?: { reason: string; note: string };
}

export interface EvidenceBundle {
  schema: "claw-graph.evidence-bundle";
  schemaVersion: 1;
  /** opts.now when injected — deterministic bundles for tests; defaults to now. */
  generatedAt: string;
  /** sha256 over the canonical JSON of this bundle minus the contentHash field itself. */
  contentHash: { alg: "sha256"; value: string };
  target: { kind: "run"; pipelineId: string };
  repo?: { owner: string; name: string };
  /** The release tag the caller wants checked (e.g. "v9.8.0"). */
  releaseTag?: string;
  summary: EvidenceSummary;
  /** Registry definition order. */
  events: EventEvidence[];
  release?: ReleaseEvidence;
  /** GitHub adapter reachability. */
  github: { state: "ok" | "unavailable"; note?: string };
  /**
   * v0.12 optional additive section — schemaVersion STAYS 1 (JSON-evolution
   * rule: optional added fields are the same schema; bumping would break
   * strict ===1 consumers, violating the v0.11 zero-break hard item).
   * Absent when the caller passes no regression result — old bundles are
   * byte-shaped identical (contentHash path unchanged).
   */
  regression?: RegressionEvidence;
}

// ── Assembly inputs ───────────────────────────────────────────────────────

export interface CollectEvidenceOptions {
  pipelineId: string;
  /** Audit read source (gate's AuditStore) — enables graph.auditSeq. */
  audit?: AuditStore;
  /** Injected time for deterministic output. */
  now?: string;
  /** Repo identity the bundle was produced for (metadata only — anchors carry their own endpoints). */
  repo?: { owner: string; name: string };
  /** Release tag to verify/present (drives the GitHub reads). */
  releaseTag?: string;
  /** Injected GitHub adapter — tests fake it, zero network. */
  github?: GithubAnchors;
  /** Raw run mirror (optional corroboration: completedAt + R2 executor values). */
  raw?: Record<string, unknown>;
  /**
   * v0.12 — caller-traced propagation result (traceRegressionPropagation or
   * locateFirstDivergence) to carry into the bundle. The bundle never runs
   * the query itself (ruling #4).
   */
  regression?: PropagationChain | DivergenceReport;
}

// ── Assembly (design D2/D3, T4) ──────────────────────────────────────────

const BUNDLE_SCHEMA = "claw-graph.evidence-bundle" as const;

type EvidenceBundleNoHash = Omit<EvidenceBundle, "contentHash">;

/**
 * Assemble the audit evidence bundle for one imported run: graph aggregation
 * (synchronous), then GitHub anchors + raw-mirror corroboration (async —
 * the injected adapter may do network I/O). Never rewrites the graph; a
 * mismatch lands in cross.state with a rule note. Deterministic given the
 * same store + opts.now.
 */
export async function collectPipelineEvidence(
  store: GraphStore,
  opts: CollectEvidenceOptions
): Promise<EvidenceBundle> {
  const gathered = gatherRunEvidence(store, opts.pipelineId, { audit: opts.audit });
  const raw = opts.raw !== undefined ? parseRawEvents(opts.raw) : undefined;

  // GitHub reads: tag deref drives R1 + R3; the release read is presentational.
  let release: ReleaseEvidence | undefined;
  let githubState: "ok" | "unavailable" = "ok";
  let githubNote: string | undefined;
  if (opts.releaseTag !== undefined) {
    if (opts.github === undefined) {
      githubState = "unavailable";
      githubNote = "no GithubAnchors injected; release anchors not fetched";
    } else {
      try {
        const tagRef = await opts.github.getTagRef(opts.releaseTag);
        const ghRelease = tagRef !== undefined ? await opts.github.getRelease(opts.releaseTag) : undefined;
        release = {
          tagRef: tagRef
            ? { state: "ok" }
            : { state: "absent", note: `tag ${opts.releaseTag} not found on GitHub (404 — determined absence)` },
          ...(tagRef !== undefined ? { commitSha: tagRef.commitSha } : {}),
          ...(ghRelease !== undefined
            ? {
                githubRelease: {
                  releaseId: ghRelease.releaseId,
                  htmlUrl: ghRelease.htmlUrl,
                  publishedAt: ghRelease.publishedAt,
                  authorLogin: ghRelease.authorLogin,
                  ...(ghRelease.name !== undefined ? { name: ghRelease.name } : {}),
                },
              }
            : {}),
        };
      } catch (err) {
        githubState = "unavailable";
        githubNote = err instanceof Error ? err.message : String(err);
      }
    }
  } else {
    githubState = "unavailable";
    githubNote = "no releaseTag requested; no GitHub anchors read";
  }

  const releaseAnchors =
    release !== undefined && release.githubRelease !== undefined
      ? { releaseTag: opts.releaseTag!, releaseUrl: release.githubRelease.htmlUrl }
      : undefined;

  // Events: registry order; raw corroboration fills completedAt + R2 inputs.
  const events: EventEvidence[] = gathered.events.map((g) => {
    const rawEvt = raw?.bySubstage.get(g.substage);
    const personaName = personaOf(store, g);
    const base: Omit<EventEvidence, "cross"> = {
      substage: g.substage,
      stage: g.stage,
      ...(g.role !== undefined ? { role: g.role } : {}),
      ...(g.status !== undefined ? { status: g.status } : {}),
      ...(g.executor !== undefined ? { executor: g.executor } : {}),
      ...(personaName !== undefined ? { persona: personaName } : {}),
      ...(rawEvt?.at !== undefined ? { completedAt: rawEvt.at } : {}),
      graph: g.graph,
      ...(releaseAnchors !== undefined && (g.substage === "github-release" || g.substage === "npm-publish")
        ? { anchors: releaseAnchors }
        : {}),
    };
    const cross = crossCheckEvent(g, rawEvt, release);
    return { ...base, cross };
  });

  const summary = summarize(events);
  const github =
    githubState === "ok" ? { state: "ok" as const } : { state: "unavailable" as const, note: githubNote };

  const inner: EvidenceBundleNoHash = {
    schema: BUNDLE_SCHEMA,
    schemaVersion: 1,
    generatedAt: opts.now ?? new Date().toISOString(),
    target: { kind: "run", pipelineId: opts.pipelineId },
    ...(opts.repo !== undefined ? { repo: opts.repo } : {}),
    ...(opts.releaseTag !== undefined ? { releaseTag: opts.releaseTag } : {}),
    summary,
    events,
    ...(release !== undefined ? { release } : {}),
    github,
    ...(opts.regression !== undefined ? { regression: regressionEvidenceOf(opts.regression) } : {}),
  };
  return { ...inner, contentHash: { alg: "sha256", value: hashOf(inner) } };
}

/** Project the caller's query output into the bundle-carried shape (design §5.1). */
function regressionEvidenceOf(r: PropagationChain | DivergenceReport): RegressionEvidence {
  const chain: PropagationChain =
    r.mode === "first-divergence" ? (r as DivergenceReport).chain : (r as PropagationChain);
  const topBroken = (r as { chainBroken?: { reason: string; note: string } }).chainBroken;
  const chainBroken = chain.chainBroken ?? topBroken;
  return {
    mode: r.mode,
    root: r.root,
    chain: chain.chain.map((l) => ({
      nodeId: l.nodeId,
      depth: l.depth,
      suspicionScore: l.suspicionScore,
      bases: l.bases.map((b) => b.basis),
      ...(l.executor ? { executor: l.executor.persona } : {}),
    })),
    ...(r.mode === "first-divergence" && "divergence" in r && r.divergence
      ? { divergence: r.divergence }
      : {}),
    ...(chainBroken ? { chainBroken } : {}),
  };
}

/** sha256 over the canonical JSON (fixed key order = construction order; no hash self-reference). */
function hashOf(bundle: EvidenceBundleNoHash): string {
  return createHash("sha256").update(JSON.stringify(bundle)).digest("hex");
}

function parseRawEvents(
  raw: Record<string, unknown>
): { bySubstage: Map<string, { at?: string; executor?: string }> } | undefined {
  const parsed: RunParseResult = parseDevclawRun(raw);
  if (!parsed.ok) return undefined;
  const bySubstage = new Map<string, { at?: string; executor?: string }>();
  for (const e of parsed.events) {
    bySubstage.set(e.name, {
      ...(e.at !== undefined ? { at: e.at } : {}),
      ...(e.executor !== undefined ? { executor: e.executor } : {}),
    });
  }
  return { bySubstage };
}

/** Persona display name from the persona node (attrs.name); falls back to the persona id. */
function personaOf(store: GraphStore, g: GraphEventEvidence): string | undefined {
  if (g.persona === undefined) return undefined;
  const node = store.getNode(`persona:${g.persona}`);
  const name = node?.attrs.name;
  return typeof name === "string" && name.length > 0 ? name : g.persona;
}

/**
 * crossCheck (design D3, rule-driven): R1 applies to github-release —
 * completed×present=ok / completed×absent=mismatch / pending×absent=ok /
 * pending×present=mismatch; tag unreachable (5xx/network or no adapter) =
 * missing. R2 applies to every event that has a graph executor (raw mirror
 * corroboration — raw absent = missing, never a mismatch). R3 never judges.
 * For the release event R1 is the event's own verification and dominates:
 * an unchecked R1 (missing) is NOT upgraded to ok by a corroborated R2 —
 * "cannot know" must read missing, not ok. R2 mismatch still surfaces when
 * R1 is ok.
 */
function crossCheckEvent(
  g: GraphEventEvidence,
  rawEvt: { at?: string; executor?: string } | undefined,
  release: ReleaseEvidence | undefined
): { state: CrossState; note?: string } {
  const r2 = r2Verdict(g, rawEvt);

  if (g.substage !== "github-release") return r2;

  if (release === undefined || release.tagRef.state === "unavailable") {
    return { state: "missing", note: "R1: GitHub adapter unavailable — release existence not checked" };
  }
  if (release.tagRef.state === "absent") {
    return g.status === "pending"
      ? { state: "ok" }
      : { state: "mismatch", note: `R1: graph github-release status=${g.status ?? "?"} but GitHub tag absent (404)` };
  }
  if (g.status === "pending") {
    return { state: "mismatch", note: "R1: graph github-release status=pending but GitHub tag already present" };
  }
  // R1 ok — a mismatched R2 still surfaces; a missing R2 (no raw) stays ok on R1.
  return r2.state === "mismatch" ? r2 : { state: "ok" };
}

/** R2 verdict alone: executor corroboration between graph and raw mirror. */
function r2Verdict(
  g: GraphEventEvidence,
  rawEvt: { at?: string; executor?: string } | undefined
): { state: CrossState; note?: string } {
  if (g.executor === undefined) {
    return { state: "missing", note: "R2: graph has no assigned-to executor" };
  }
  if (rawEvt?.executor === undefined) {
    return { state: "missing", note: "R2: raw mirror absent — executor corroboration not checked" };
  }
  if (graphExecutorToRaw(g.executor) !== rawEvt.executor) {
    return { state: "mismatch", note: `R2: graph executor=${g.executor} (persona) vs raw mirror executor=${rawEvt.executor}` };
  }
  return { state: "ok" };
}

/** graph executor alias → raw mirror executor alias (registry static domain; identity save). */
function graphExecutorToRaw(executor: string): string {
  return executor;
}

/** Five-question answers: per role, the LAST present candidate in registry order (closing substage). */
function summarize(events: EventEvidence[]): EvidenceSummary {
  const summary: EvidenceSummary = {};
  for (const e of events) {
    if (e.role === undefined || e.executor === undefined || e.persona === undefined) continue;
    summary[e.role] = { substage: e.substage, executor: e.executor, persona: e.persona };
  }
  return summary;
}
