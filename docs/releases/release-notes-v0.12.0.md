# claw-graph v0.12.0 Release Notes

**Theme**: Error-chain tracing as a query — suspect-chain backward walks and
first-divergence localization over imported run graphs.

## What's new

### Regression propagation query (`traceRegressionPropagation`)
Given a failed node (a structural anchor carrying the caller's semantics —
the graph never judges success or failure), the walk climbs the `depends-on`
chain layer by layer, scoring every upstream candidate with injectable
suspect criteria and ordering the result by suspicion. Defaults are
evidence-gap shaped (no evidence anchor, completed-too-close-to-failure,
status missing, executor unassigned) and the whole set is replaceable —
heuristics inform, humans judge. Snowball guards (maxDepth 3, candidate cap
16, fan-out cap 8 with `truncated` flags) keep hot graphs bounded; missing
resources degrade explicitly (`start-not-found` / `no-edges` /
`candidate-cap`) instead of throwing, while misusing `assigned-to` as a walk
predicate fails fast with a `RangeError`.

### First-divergence localization (`locateFirstDivergence`)
With a caller-supplied reference run, the failed and reference event
sequences align by substage (27-item devclaw registry order) and the first
structural difference wins: a step present on one side only, a status
mismatch, or a diverged upstream set. Fully isomorphic runs honestly return
`root: null` — the failure then has graph-external causes, and the graph
refuses to guess. Reference-only registered steps are measured at their
registry position, so a missing step is caught where it belongs rather than
masked by a later upstream mismatch.

### claw-rl compatibility
At depth 1 with rl's own predicate set, the walk's nodes and edges equal
`queryLineage` exactly, and every claw-rl `AttributionRecord` field is
derivable from the chain output — rl can upgrade to multi-hop attribution
without an API break (equivalence locked by tests).

### Audit-bundle integration
`EvidenceBundle` gains an optional top-level `regression?` section — the
caller passes the query result in; the bundle never runs queries itself.
`schemaVersion` stays 1: bundles without the section are byte-shaped
identical to v0.11 output with an unchanged content-hash path.

### Semantic direction (read before consuming)
`suspicionScore` is a RISK-flavored score: higher = more suspicious. Do NOT
feed it into quality-score consumers without inversion (claw-rl's
`OutcomePrecisionFace.contractRisk` is a quality score — straight feeding
would reward damage). Both export surfaces carry this warning and source-lock
tests enforce it.

References: arXiv 2603.13428 v4 (SWE-Milestone) §5.5 + C.2 and arXiv
2609.00829 (HarnessEvolve) — mechanism-level citation only.

## Quality gates
- 35 new tests (walk order, criteria, caps/degradation, rl equivalence,
  divergence kinds, bundle integration, R3 source locks); full suite 373
  passing, 0 failed; `tsc` clean.
- Design: `docs/design/v0.12-detailed-design.md` (APPROVED, rulings 4/4).
- ADR: `docs/adr/adr-001-regression-propagation.md`.
- Frozen surface: run_import / queryLineage / evidence_bundle behavior
  untouched; zero modifications to existing tests.

## Known limits (by design)
Snapshot faces (executor-ledger, stage-snapshot) carry no chain edges, so
propagation walks on them honestly return an empty chain; artifact-content
comparison awaits artifact edges in the data; the default criteria see only
missing support surfaces, not content-level guilt.
