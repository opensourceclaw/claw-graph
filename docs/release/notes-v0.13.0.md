# claw-graph v0.13.0 — Batch Ledger Import Pipeline

Release Highlights

- **Batch ledger import**: `importRunLedger` / `importRunLedgerFromDir` bulk-import DevClaw run ledgers (pipeline-state JSON) into the graph — the full 40+ version history becomes a queryable, provenance-tracked process-evidence corpus.
- **Multi-run namespaces**: per-run node/edge isolation via `run:<tag>:` id prefixes; agent personas stay global; cross-run `depends-on` edges follow caller-provided tag order (the graph never judges run semantics — ADR-002).
- **Idempotent re-import**: deterministic ids + structured compare + per-entry contentHash fingerprints; re-importing the same corpus issues zero writes; changed files produce minimal diffs with audit before/after provenance preservation.
- **Atomic batches**: parse/validation errors never block the batch (per-entry report with rawKeys diagnostics); the write phase is a single atomic transaction — full rollback, no half-writes (permission failures included).
- **Cross-run regression tracing by default**: reusing `depends-on` means `traceRegressionPropagation` reaches predecessor runs with its default predicates — validated on the real DevClaw corpus (17 cross-run edges).

## Validation

- 409 tests passed / 0 failed (36 new); `tsc --noEmit` clean
- Real-corpus smoke: 30 files → 16 runs imported / 14 unsupported transparently listed; re-import opsIssued = 0; lineage, regression propagation, community, and namespace listing all verified on the multi-run graph (scripts/ledger-smoke.mjs)

## Notes

- DevClaw-side process-metrics queries (queryProcessMetrics) are intentionally out of scope (consumer lands with the DevClaw roadmap revival).
- evidence_bundle / locateFirstDivergence remain namespace-unaware in this release (frozen surfaces; boundary documented in ADR-002 and the design annex).
- See `docs/adr/adr-002-ledger-batch-import-namespace.md` for normative rules and `docs/design/v0.13-detailed-design.md` for the corpus schema-drift survey.

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.12.0...v0.13.0
