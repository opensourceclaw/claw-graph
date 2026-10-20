# Release Notes: claw-graph v0.15.0

**claw-graph 0.15.0 — Gate Predicate & Pipeline Adapter Promotion.** Two measured
gaps close in this release: gate-document artifacts stop being isolated nodes and
gain a typed `gated-by` edge to their run root, and the devclaw-pipeline directory
composition leaves the spike to become a formal governed import surface. **Purely
additive: the predicate registry grows by one, artifact attrs gain four optional
registered slots, and every pre-v0.15 report stays byte-identical (gate counters
are omitted when an entry carries no gate docs).**

Compare: https://github.com/opensourceclaw/claw-graph/compare/v0.14.0...v0.15.0

### What this release delivers

- **`gated-by` predicate (ADR-004):** `task → artifact`, state view. Direction is
  subject-first (`run root -gated-by-> gate artifact`), matching `assigned-to`;
  `inEdges(gate)` answers "which runs did this gate check?" with no query-engine
  change. `evidenced-by` was rejected — it is artifact→artifact and cannot carry
  the relation without widening validation for every producer.
- **Gate verdict slots on `artifact.attrs`:** optional `gate`, `verdict`
  (`passed|failed|blocked|pending`), `verdictSource` (`structured|markdown-normalized`),
  `checkedAt`. Unknown keys remain rejected; absent means "no reliable verdict",
  never fabricated.
- **Formal devclaw pipeline importer:** `scanDevclawPipeline` / `importDevclawPipeline`
  in `src/devclaw_pipeline_import.ts`. Composition only — the frozen v0.9
  parse/render and the v0.13 batch engine are untouched. It scans
  `pipeline-state*.json`, derives the spike's minimal one-stage snapshot for
  stage-only records, attributes gate docs, reads structured events, and issues
  one governed transaction.
- **Attribution is exact and explicit:** explicit caller mapping wins; otherwise
  exact tag boundaries (`rc.1` no longer swallows `rc.10/11/12/19`); ambiguous
  docs are excluded and reported. The spike's substring count of **62** was a
  measurement error; the 16-run corpus yields **46** exact-boundary attachments.
  Seven runs (v9.7.0 and all v10.x) have no gate docs and stay edge-free.
- **Structured gate events v1:** `.devclaw/gate-events.jsonl` (append-only) with
  `schemaVersion/eventId/runId/pipelineId/gate/verdict/actor/timestamp`; malformed
  lines are skipped with warnings and never interrupt the batch. Structured
  events override markdown; events without a matching doc create a
  `kind: "gate-event"` node. Legacy markdown verdicts use a strict allowlist and
  are labelled `verdictSource: "markdown-normalized"`; `attribution:
  "explicit-only"` disables the bridge entirely.
- **Measured import (real devclaw corpus):** 16 runs / 53 run nodes / 46 gate
  nodes / 15 run edges / 46 `gated-by` edges; verdicts 45 passed + 1 pending.
  Re-import: 16 `unchanged`, `opsIssued: 0`.
- **Demo query:** `v9.0.0-rc.1 -gated-by-> plan-approval-gate-v9.0.0-rc.1.md`
  with `verdict: "pending"` is queryable forward and in reverse. The originally
  requested v10.2.3/acceptance sample has no gate document in the corpus and
  remains honestly empty until devclaw exports structured events.

### Compatibility

- Additive predicate + four optional artifact attrs; strict schema closure
  maintained; no store/gate/query contract change.
- Legacy `importRunLedger` reports are byte-identical: `gateEdgesAdded` /
  `gateEdgesSkipped` are omitted when no gate docs are present.
- No devclaw repository change and no new dependencies. The structured event
  schema is a consumer-side proposal; the devclaw-side writer is a separate ticket.
- Existing persisted v0.13/v0.14 graphs need no migration: a re-import adds the
  new edges/attrs via the normal structural diff, and a second import is a no-op.
- Version 0.15.0 across `package.json` / `package-lock.json` / `openclaw.plugin.json`.

### Validation

- `tsc --noEmit` clean.
- Full vitest suite: 31 files, **448 passed**.
- New T1–T8 coverage: predicate domain/range, rc.1 negative attribution,
  ambiguity exclusion, explicit-only mode, strict markdown normalization,
  structured override + bad-line tolerance, gate-event node creation,
  idempotent re-import, demo query, and minimal-snapshot parity.
