// claw-graph v0.12.0 — regression propagation view: suspect-chain backward walk
// (T1) + first-divergence localization (T2) over imported run graphs.
//
// Design authority: docs/design/v0.12-detailed-design.md (APPROVED, rulings 4/4
// — §9). Evidence anchor: arXiv 2603.13428 v4 (SWE-Milestone) §5.5 + C.2;
// HarnessEvolve (arXiv 2609.00829) reference-trajectory contrast — mechanism
// citation only, no borrowed numbers.
//
// Boundary (charter + plan Non-Goals): the graph never decides success or
// failure. failedNodeId is a structural anchor carrying the CALLER's semantics;
// walk reads structure and provenance only.
//
// ── R3 SEMANTIC DIRECTION (cross-repo audit, design §6 — HARD WARNING) ──────
// suspicionScore is a RISK-flavored score: HIGHER = MORE SUSPICIOUS. Do NOT
// feed it into quality-score consumers without inversion — e.g. claw-rl
// OutcomePrecisionFace.contractRisk is a QUALITY score (higher = better,
// forward synthesis); feeding a risk score straight in would reward damage
// (mirror of the claw-eva v2.6.0 design-review ruling #2 direction crack).
// Same-direction consumers: claw-rl AttributionRecord.penalty (negative
// penalty, magnitude may scale with suspicionScore). Inverted consumers:
// claw-eva contractRiskScore (already 1 − risk inside eva; never re-invert).
//
// Licensed under the Apache License, Version 2.0

import type { Edge, EdgePredicate, Node, NodeId } from "./model";
import type { GraphStore } from "./store";
import type { LineageEdge } from "./lineage";

// ── Constants (design §7 — first-version values, 待校准 calibrate against
//    false-positive data later; same D2 stance as eva SEVERITY_WEIGHT) ──────

export const REGRESSION_MAX_DEPTH = 3;
export const REGRESSION_MAX_CANDIDATES = 16;
export const REGRESSION_MAX_FANOUT = 8;
export const COMPLETED_UPSTREAM_DEPTH = 2;
/**
 * devclaw ledger vocabulary for "done" — a word-level convention read from
 * task attrs.status, NOT a graph semantic (the graph never judges status).
 */
export const COMPLETED_STATUS = "completed";
/** Walk predicate default. `assigned-to` is rejected at entry (RangeError). */
export const WALK_PREDICATES_DEFAULT: readonly EdgePredicate[] = ["depends-on"];

/** Evidence-gap weights of the default criteria (design §3.3); Σ may reach 1. */
export const SUSPICION_WEIGHTS = {
  no_evidence_anchor: 0.35,
  completed_upstream: 0.3,
  status_missing: 0.2,
  executor_unassigned: 0.15,
} as const;

// ── Suspect criteria (injectable; design §3.3) ─────────────────────────────

export type SuspectBasis =
  | "no_evidence_anchor"
  | "status_missing"
  | "executor_unassigned"
  | "completed_upstream"
  | "custom";

export interface SuspectContext {
  g: GraphStore;
  nodeId: NodeId;
  /** Walk depth of the candidate (failed node itself = 0). */
  depth: number;
  failedNodeId: NodeId;
  /** The failed node's reference (caller's semantic anchor; may be absent). */
  failedNode: Node | undefined;
}

export interface SuspectVerdict {
  hit: boolean;
  /** Human-readable reason (English), surfaced via ChainLink.bases/evidenceRefs. */
  reason?: string;
  /** 0..1 contribution; default criteria use SUSPICION_WEIGHTS, injected ones self-report. */
  weight?: number;
}

export interface SuspectCriterion {
  basis: SuspectBasis;
  evaluate(ctx: SuspectContext): SuspectVerdict | SuspectVerdict[];
}

const hasActiveOutEdge = (g: GraphStore, id: NodeId, predicates: readonly EdgePredicate[]): boolean => {
  for (const e of g.outEdges(id)) {
    if (e.status === "active" && predicates.includes(e.predicate)) return true;
  }
  return false;
};

/**
 * Default criteria — all four are EVIDENCE-GAP shaped: they flag missing
 * support surfaces, never content-level guilt (gates/tests are not in the
 * graph). Order/score only; the caller decides (plan R1: heuristics inform,
 * humans judge).
 */
export const DEFAULT_SUSPECT_CRITERIA: readonly SuspectCriterion[] = [
  {
    basis: "no_evidence_anchor",
    evaluate: ({ g, nodeId }) =>
      hasActiveOutEdge(g, nodeId, ["produces", "evidenced-by"])
        ? { hit: false }
        : {
            hit: true,
            weight: SUSPICION_WEIGHTS.no_evidence_anchor,
            reason: "no active produces/evidenced-by edge (artifact has no evidence anchor)",
          },
  },
  {
    basis: "completed_upstream",
    evaluate: ({ g, nodeId, depth }) => {
      const node = g.getNode(nodeId);
      const status = node?.attrs.status;
      if (status !== COMPLETED_STATUS || depth > COMPLETED_UPSTREAM_DEPTH) return { hit: false };
      return {
        hit: true,
        weight: SUSPICION_WEIGHTS.completed_upstream,
        reason: `attrs.status=${COMPLETED_STATUS} on the failed chain within depth ${COMPLETED_UPSTREAM_DEPTH}`,
      };
    },
  },
  {
    basis: "status_missing",
    evaluate: ({ g, nodeId }) => {
      const status = g.getNode(nodeId)?.attrs.status;
      return typeof status === "string"
        ? { hit: false }
        : { hit: true, weight: SUSPICION_WEIGHTS.status_missing, reason: "attrs.status absent (state unrecorded)" };
    },
  },
  {
    basis: "executor_unassigned",
    evaluate: ({ g, nodeId }) =>
      hasActiveOutEdge(g, nodeId, ["assigned-to"])
        ? { hit: false }
        : {
            hit: true,
            weight: SUSPICION_WEIGHTS.executor_unassigned,
            reason: "no assigned-to edge (executor unresolvable)",
          },
  },
];

// ── Types (design §2) ──────────────────────────────────────────────────────

export interface TracePropagationOptions {
  failedNodeId: NodeId;
  /** Walk predicate set; default ["depends-on"]. `assigned-to` throws RangeError. */
  predicates?: readonly EdgePredicate[];
  maxDepth?: number;
  maxCandidates?: number;
  maxFanOut?: number;
  /** Whole-set replacement of DEFAULT_SUSPECT_CRITERIA. */
  suspectCriteria?: readonly SuspectCriterion[];
  includeProvenance?: boolean;
}

export interface ChainLink {
  nodeId: NodeId;
  depth: number;
  /** 0..1 weighted suspicion (R3: HIGHER = MORE SUSPICIOUS — see file header). */
  suspicionScore: number;
  bases: Array<{ basis: SuspectBasis; reason?: string }>;
  executor?: { persona: string };
  evidenceRefs?: string[];
  truncated?: boolean;
}

export interface PropagationChain {
  root: NodeId;
  chain: ChainLink[];
  mode: "first-divergence" | "cluster-fallback";
  /** Edges actually walked (from = downstream, to = upstream — lineage direction). */
  provenance: LineageEdge[];
  chainBroken?: {
    reason: "start-not-found" | "no-edges" | "candidate-cap";
    note: string;
  };
}

// ── Walk (design §3.4 — standalone BFS, deliberately NOT queryLineage) ─────

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

const executorOf = (g: GraphStore, id: NodeId): { persona: string } | undefined => {
  for (const e of g.outEdges(id)) {
    if (e.status === "active" && e.predicate === "assigned-to" && e.to.startsWith("persona:")) {
      return { persona: e.to.slice("persona:".length) };
    }
  }
  return undefined;
};

const refOf = (e: Edge): string => `${e.from}->${e.predicate}->${e.to}`;

/**
 * Backward suspect-chain walk from a failed node. Never throws for missing
 * resources (degrades via chainBroken — same discipline as
 * gatherRunEvidence); throws RangeError only for predicate misuse
 * (assigned-to is coordination, not a propagation path — design ruling #2).
 */
export function traceRegressionPropagation(
  g: GraphStore,
  opts: TracePropagationOptions
): PropagationChain {
  const walkPredicates = opts.predicates ?? WALK_PREDICATES_DEFAULT;
  if (walkPredicates.includes("assigned-to")) {
    throw new RangeError("assigned-to is a coordination edge, not a propagation path — exclude it from walk predicates");
  }
  const maxDepth = Math.max(1, opts.maxDepth ?? REGRESSION_MAX_DEPTH);
  const maxCandidates = Math.max(1, opts.maxCandidates ?? REGRESSION_MAX_CANDIDATES);
  const maxFanOut = Math.max(1, opts.maxFanOut ?? REGRESSION_MAX_FANOUT);
  const criteria = opts.suspectCriteria ?? DEFAULT_SUSPECT_CRITERIA;
  const includeProvenance = opts.includeProvenance ?? true;

  const root: NodeId = opts.failedNodeId;
  const failedNode = g.getNode(root);
  if (!failedNode) {
    return {
      root,
      chain: [],
      mode: "cluster-fallback",
      provenance: [],
      chainBroken: {
        reason: "start-not-found",
        note: `node ${root} absent from graph — nothing to walk`,
      },
    };
  }

  const visited = new Set<NodeId>([root]);
  const chain: ChainLink[] = [];
  const provenance: LineageEdge[] = [];
  let frontier: NodeId[] = [root];
  let capped = false;

  for (let depth = 1; depth <= maxDepth && frontier.length > 0; depth++) {
    if (chain.length >= maxCandidates) {
      capped = true;
      break;
    }
    const next: NodeId[] = [];
    for (const n of frontier) {
      let out = [...g.outEdges(n)].filter(
        (e) => e.status === "active" && walkPredicates.includes(e.predicate)
      );
      let truncated = false;
      if (out.length > maxFanOut) {
        out = out.slice(0, maxFanOut);
        truncated = true;
      }
      for (const e of out) {
        if (visited.has(e.to)) continue;
        visited.add(e.to);
        const ctx: SuspectContext = { g, nodeId: e.to, depth, failedNodeId: root, failedNode };
        const bases: ChainLink["bases"] = [];
        const evidenceRefs: string[] = [];
        let score = 0;
        for (const c of criteria) {
          const verdictsRaw = c.evaluate(ctx);
          const verdicts = Array.isArray(verdictsRaw) ? verdictsRaw : [verdictsRaw];
          for (const v of verdicts) {
            if (!v.hit) continue;
            const w = clamp01(Number.isFinite(v.weight) ? (v.weight as number) : 0);
            score += w;
            bases.push({ basis: c.basis, reason: v.reason });
            if (v.reason) evidenceRefs.push(v.reason);
          }
        }
        const node = g.getNode(e.to);
        const executor = node ? executorOf(g, e.to) : undefined;
        const link: ChainLink = {
          nodeId: e.to,
          depth,
          suspicionScore: round3(Math.min(1, score)),
          bases,
          ...(executor ? { executor } : {}),
          evidenceRefs: evidenceRefs.length > 0 ? evidenceRefs : undefined,
        };
        chain.push(link);
        provenance.push({
          subject: e.from,
          predicate: e.predicate,
          object: e.to,
          depth,
          ...(includeProvenance ? { provenance: e.provenance } : {}),
        });
        next.push(e.to);
      }
      // n's own link carries the truncation flag (its downstream expansion was cut)
      if (truncated) {
        const link = chain.find((l) => l.nodeId === n);
        if (link) link.truncated = true;
      }
    }
    frontier = next;
  }
  if (chain.length > maxCandidates) capped = true;

  // Final order: BFS layer first (depth asc), suspicion desc inside a layer,
  // nodeId asc as the stable tie-break (design §3.4 step 4).
  chain.sort(
    (a, b) =>
      a.depth - b.depth ||
      b.suspicionScore - a.suspicionScore ||
      (a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0)
  );
  const finalChain = capped ? chain.slice(0, maxCandidates) : chain;

  return {
    root,
    chain: finalChain,
    mode: "cluster-fallback",
    provenance,
    ...(capped
      ? {
          chainBroken: {
            reason: "candidate-cap" as const,
            note: `walk stopped at the ${maxCandidates}-candidate cap (snowball guard, design §3.4)`,
          },
        }
      : finalChain.length === 0
        ? {
            chainBroken: {
              reason: "no-edges" as const,
              note: "no active upstream edges — snapshot faces (executor-ledger/stage-snapshot) carry no chain (run_import D2)",
            },
          }
        : {}),
  };
}
