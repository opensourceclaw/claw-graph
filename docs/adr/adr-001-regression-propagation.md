# ADR-001: Regression Propagation Query & First-Divergence Localization

**Status**: Accepted (design-review APPROVED 2026-09-08, rulings 4/4)
**Design authority**: `docs/design/v0.12-detailed-design.md`
**Evidence anchor**: arXiv 2603.13428 v4 (SWE-Milestone) §5.5 + C.2; HarnessEvolve
(arXiv 2609.00829) — mechanism-level citation only.

## Context

Agents fail in chains: a broken design step poisons implementation, which
poisons testing, which surfaces as a distant regression. The SWE-Milestone
error-chain method (P0 root → induced → dependency-inherited → missing →
healed) reconstructs these chains with post-hoc scripts. claw-graph already
imports run histories as typed `depends-on` chains (run_import v0.9/v0.10)
and claw-rl consumes single-hop lineage for regression attribution (v6.6.0 T2)
— but nothing queries multi-hop propagation, and nothing localizes the first
structural divergence against a reference run.

## Decision

1. **Query-side, standalone BFS — `queryLineage` untouched.** Propagation
   needs per-layer suspect criteria, scoring, fan-out/candidate caps, and a
   richer result shape; none fit `LineageResult` without changing a frozen
   surface. Walk direction follows the same "out-edge object = upstream"
   semantics, so rl's single-hop view is exactly our depth-1 projection.
2. **Suspicion is weighted evidence-gap, injectable.** The default set (four
   criteria: no evidence anchor, completed-too-close-to-failure, status
   missing, executor unassigned) flags *missing support surfaces*, never
   content-level guilt. Callers replace the whole set for domain judgment.
   Scores are risk-flavored: HIGHER = MORE SUSPICIOUS — never fed to
   quality-score consumers without inversion (R3 cross-repo audit; cf. the
   claw-eva v2.6.0 ruling #2 direction crack).
3. **First divergence = caller-supplied reference.** `locateFirstDivergence`
   takes a runId pair (parameter named `referenceRunId`, never `successRunId`
   — the graph does not decide success). Alignment maps substage tails in
   registry order; three structural differences measured: node-missing,
   status-differ, upstream-differ. Isomorphic runs yield `root: null` — no
   guessed causes.
4. **Snowball guards are structural**: maxDepth 3, maxCandidates 16,
   maxFanOut 8, `truncated` flags, `chainBroken` degradation — the query
   never throws for missing resources and never invents edges for snapshot
   faces (executor-ledger/stage-snapshot carry no chain by design).
5. **Evidence-bundle integration is additive**: optional top-level
   `regression?` section, `schemaVersion` stays 1, caller passes the query
   result in (the bundle never runs queries). Absent field ⇒ byte-shaped
   v0.11 bundle with an unchanged hash path.

## Consequences

- Positive: pollution-source candidates are queryable with provenance; rl can
  upgrade to multi-hop attribution without an API break; audit bundles can
  answer "who polluted, where is the evidence".
- Negative: the default criteria are evidence-gap shaped and weak on content
  (gates/tests are not in the graph); snapshot-face runs have no chain to
  walk; artifact-content comparison awaits artifact edges in the data.
- Weights (0.35/0.3/0.2/0.15) and caps are first-version intuition — to be
  recalibrated against false-positive data (same D2 stance as eva's
  SEVERITY_WEIGHT; numbers are deliberately not shared across repos).

## Caveats

- `suspicionScore` is a risk score. Inverting it into a quality consumer
  (e.g. claw-rl `OutcomePrecisionFace.contractRisk`) would reward damage.
  Both export surfaces (`src/regression.ts`, `src/evidence_bundle.ts`) carry
  this warning in their headers, enforced by source-lock tests.
- Run-root nodes participate in walks (chain heads `depends-on` the run
  root) — consumers filtering to substage events should exclude
  `pipeline:<id>` themselves.
