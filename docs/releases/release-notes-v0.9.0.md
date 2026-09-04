# claw-graph v0.9.0

## Release Highlights

v0.9 is the devclaw run-import release: **real devclaw run records now land in the graph as governed, queryable task progressions**. A new adapter (`src/run_import.ts`) reads schema-drifted raw run JSON tolerantly, renders it into a canonical task graph under a pipeline-run-scoped namespace, and commits the result through the existing write gate under a dedicated import principal — default-deny for everyone else. The prove face is all reuse: `querySubgraphs` / `traceEvidence` / audit answer what was imported, where it came from, and how the chain is ordered. Core gains zero new dependencies; the model registry is untouched.

**Tolerant parsing of drifted records (four-face detector set).** Real devclaw run files span ~20 historical samples with drifting schema, surveyed 2026-09-04. `parseDevclawRun` recognizes exactly four faces: `subStageHistory` → **substage-chain**, a `stages` object of `{status,...}` → **stage-snapshot**, `stageHistory` (with `from:""` run start) → **stage-history**, and anything else that still carries a `pipelineId` → **unknown** (tolerated, no graph). Missing `pipelineId` is the one hard error — the record is skipped with `ok:false`. Degradation never throws: bad transitions are dropped with a warning, absent or unconvertible ms-epoch timestamps omit `at` (converted to ISO-8601 on success), missing gate booleans and unknown top-level keys degrade silently. Chain order is the `from` sequence — never time-sorted.

**Honest canonical render.** Events become task nodes scoped `pipeline:<id>` (the run root) and `pipeline:<id>:<name>` — a namespace that can never collide with the v0.7 role-map anchors (`stage:PLAN` etc.). Progression renders as `to depends-on from` edges with the chain head depending on the run root; a stage-snapshot carries status but no history, so it imports **zero edges** — no invented ordering (a fixture test asserts this explicitly). `note`/gate booleans/`version` have no model slot (task schema `additionalProperties:false`), so they are dropped tolerantly and the gap is owned by a field-gap report — not papered over.

**Governed import with a dedicated identity.** All writes commit through `GovernedWriteGate` under `role:run-import-adapter` (`RUN_IMPORT_PRINCIPAL`) — a single allow-list rule — and every write is audited with that principal and provenance `{actor, action:"import", time, source}`. Every other principal is denied for the same operations (default-deny test). Re-importing the same run is rejected as a conflict (DuplicateWriteError), never upserted, and the first import stays intact. Determinism is test-locked with injectable time.

**Proof by reuse, gaps by report.** The demo narrative is a fixed shape (design D5, test-locked): 13 events + 12 chain edges + the run root, reachable by `querySubgraphs view:task` from the root outward (hops 1 → head edge only, growing to the full chain), with `traceEvidence` answering who imported a given event and from where. What v0.9 deliberately does *not* model — executor/codeAgent attribution, `note`/`reason` narrative slots, commit artifacts, authorization records, snapshot overwrite history — is itemized in `docs/design/claw-graph-v0.9-run-field-gap-report.md`, an evidence-driven input for the L1b decision (most items map to devclaw-side record enhancements, not claw-graph model changes).

Quality baseline: 258 tests across 21 files (vitest), clean `tsc` build — the v0.8 baseline of 225 stayed green throughout, with 33 new tests covering detector faces, tolerant degradation, ms-epoch → ISO conversion, governed import (audit principal / conflict re-import / default-deny), the zero-edge stage-snapshot guard, determinism, and the D5 narrative locks. Three of the three run faces import through the gate and query back end to end.

## Compatibility

- Purely additive: NODE_TYPES / NodeTypeSchemas / PREDICATE_DEFS / store / gate / query semantics untouched; both plugin surfaces stay at their v0.8 tool sets (7 tools); no new dependencies
- New library exports (index umbrella only — no new subpaths): `parseDevclawRun`, `generateRunWrites`, `runImportPermissionRules`, `RUN_IMPORT_PRINCIPAL`, `DEVCLAW_RUN_FIXTURES` + types `RunShape` / `RunEvent` / `RunParseResult` — verified against the built `dist` (`RunParseResult` gains an optional `runStatus` carry-over used by the run-root node attrs, a documented implementation addition)
- Runs are single-transaction imports under `role:run-import-adapter`; re-import of the same `pipelineId` is rejected as a conflict — no upsert, no side-channel writes
- Model-honest exclusions: `note`/`version`/gate booleans do not enter `attrs` (no slot — see field-gap report); stage-snapshot imports nodes only, zero edges
- New file `docs/design/claw-graph-v0.9-run-field-gap-report.md` documents the L1b-facing gaps (executor/codeAgent, note/reason slots, commit-artifact, authorization, snapshot overwrite history)
- Version 0.9.0 across package.json / openclaw.plugin.json / plugin entry headers

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.8.0...v0.9.0
