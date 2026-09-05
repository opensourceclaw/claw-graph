// claw-graph v0.11.0 — audit evidence package (T2): devclaw SubStageRegistry
// snapshot + graph-side run aggregation
//
// Division of labor (v0.11 design D1): the imported graph authoritatively
// answers "who (assigned-to persona) + when imported (provenance/audit) +
// anchor (nodeId/auditSeq)"; stage and definition order come from a STATIC
// registry snapshot — the graph never recorded completion stage/time
// (run_import E2/E3: event attrs are {name, status} only, store iteration
// order is not an interface promise), so no ordering is invented from graph
// state. The registry snapshot here = devclaw SubStageRegistry v9.8.0
// (tag 90b0b38c), machine-parsed 2026-09-05: 27 items — TEST carries 4
// (testing/e2e-scenarios/performance-test/acceptance). The v0.11 review
// erratum counted 26 and dropped e2e-scenarios; source-of-truth audit at tag
// 90b0b38c found the full entry (in-chain: security-scan → testing →
// e2e-scenarios → performance-test → acceptance → git-commit), Peter-ruled
// 2026-09-05: registry keeps all 27 (F1 = 19 events, 20 of 27 carry no
// evidence-question role).
//
// SUBSTAGE_REGISTRY is exported for the deep-equal test locks (counts,
// order, stage buckets) but is NOT re-exported from index.ts — the registry
// is an internal adapter detail; bundles carry the derived facts
// (substage → stage → question), not the snapshot itself.
//
// Licensed under the Apache License, Version 2.0

import type { AuditStore } from "./audit";
import type { GraphStore } from "./store";

// ── Registry snapshot (devclaw v9.8.0, tag 90b0b38c — see header) ────────

/** The five evidence questions (executive summary rows); 7 of 27 substages map to one. */
export type EvidenceQuestion = "design" | "implement" | "accept" | "approve" | "release";

export interface SubStageSnapshot {
  /** devclaw registry id — the canonical substage name. */
  id: string;
  /** devclaw stage bucket (PLAN … GOVERN). */
  stage: string;
  /** Evidence-question this substage answers (7 of 27 carry one). */
  question?: EvidenceQuestion;
}

/** Definition order = array order (devclaw registry id order, machine-parsed). */
export const SUBSTAGE_REGISTRY: readonly SubStageSnapshot[] = [
  // PLAN ×3 (PlanAgent / friday)
  { id: "requirements", stage: "PLAN" },
  { id: "architecture", stage: "PLAN" },
  { id: "iteration-planning", stage: "PLAN" },
  // CODE ×5 (CodeAgent / jarvis; design-review + code-review are Friday's)
  { id: "detailed-design", stage: "CODE", question: "design" },
  { id: "design-review", stage: "CODE" },
  { id: "implementation", stage: "CODE", question: "implement" },
  { id: "code-review", stage: "CODE" },
  { id: "unit-test", stage: "CODE" },
  // BUILD ×3 (CodeAgent / jarvis)
  { id: "build-compile", stage: "BUILD" },
  { id: "integration-test", stage: "BUILD" },
  { id: "security-scan", stage: "BUILD" },
  // TEST ×4 (TestAgent / edith — e2e-scenarios kept per source-of-truth audit)
  { id: "testing", stage: "TEST", question: "accept" },
  { id: "e2e-scenarios", stage: "TEST" },
  { id: "performance-test", stage: "TEST" },
  { id: "acceptance", stage: "TEST", question: "accept" },
  // RELEASE ×4 (git-commit=friday, release-approval=peter, release=karen — ADR-008)
  { id: "git-commit", stage: "RELEASE" },
  { id: "release-approval", stage: "RELEASE", question: "approve" },
  { id: "github-release", stage: "RELEASE", question: "release" },
  { id: "npm-publish", stage: "RELEASE", question: "release" },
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
  /** Evidence question this substage answers (registry coverage only). */
  question?: EvidenceQuestion;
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
      ...(registry?.question !== undefined ? { question: registry.question } : {}),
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
