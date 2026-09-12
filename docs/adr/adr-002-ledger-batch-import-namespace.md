# ADR-002: Batch Ledger Import & Multi-Run Namespaces

**Status**: Accepted (design-review APPROVED 2026-09-12, rulings 7/7 — `docs/design-review-v013.md`)
**Design authority**: `docs/design/v0.13-detailed-design.md`
**Module**: `src/ledger_import.ts` (sole new module; `src/run_import.ts` gains one additive permission rule only)

## Context

devclaw has accumulated a multi-version run ledger: 42 candidate records were
measured across the workspace on 2026-09-12 (devclaw `.devclaw/` 10,
`~/.openclaw/processes/` 20, other project `.devclaw/` 12), of which 17 parse
under the frozen v0.9 detector set; devclaw's own directory contributes 1
parseable face and 9 unknown-face snapshots (schema drift is face-level, not
field-level — appendix A of the design). Until now the graph could hold one
run per pipeline id: single-run import is governed but **rejects re-imports**
(`DuplicateWriteError`, never upsert), ids are un-namespaced, and there is no
batch entry. Meanwhile v0.12 recorded an explicit data-side gap: cross-run
regression propagation "depends on a host writing the edges — not invented
here". This ADR records how v0.13 turns the ledger into a queryable asset:
batch import, multi-run namespaces, idempotent re-import, transparent failure
lists — without touching the frozen v0.9 parse/render semantics or the
v0.11/v0.12 evidence surfaces.

## Decision

1. **Batch processing is a separate module; parse/render stay frozen.**
   `importRunLedger` composes `parseDevclawRun` → `generateRunWrites` (v0.9,
   untouched) → a new post-render rewrite pass. The rewrite layer lives after
   render because parse emits bare names (no ids to rewrite) and render owns
   the frozen id grammar.
2. **Namespaces are `run:<tag>:` id prefixes applied by a pure pass.**
   `namespaceRunWrites(writes, tag)` prefixes `pipeline:*` node ids and edge
   endpoints; `persona:*` stays global (agent identity is not run data);
   attrs are untouched (the root keeps the raw pipelineId as its readable
   name); output is fresh, input never mutated. Tags are caller-declared,
   colon-free (`/^[A-Za-z0-9._-]+$/`), and `(tag, pipelineId)` is unique per
   batch. Same-named events/docs under different tags coexist; there is no
   global namespace option (per-entry tags are the namespace — YAGNI).
3. **Cross-run edges reuse `depends-on` (ruling #2, B case).** The caller
   supplies `tagSequence` (old → new); each importable entry gets an edge to
   its nearest importable predecessor (`run:<new>:pipeline:A depends-on
   run:<old>:pipeline:B`, bridged over missing tags with a note). Zero
   registry changes, zero test-lock breaks, and — uniquely among the three
   considered options — `traceRegressionPropagation` reaches across runs with
   its default predicate set. `derived-from` is artifact→artifact only and the
   run root is a task node, so the plan's literal wording was technically
   impossible (measured, not assumed). The graph never infers version order.
4. **Idempotency = deterministic ids + structural diff; `contentHash` is a
   report-level fingerprint only.** Re-import diffs planned nodes/edges
   against the store: missing → add, same attrs → skip, differing attrs →
   in-place `update-node` (attrs replaced wholesale, provenance preserved;
   change history lives in the audit trail — before/after snapshots), type
   clash → entry error. Existing edges are never re-asserted and archived
   edges are never resurrected (archiving is downstream governance). No
   parallel version nodes: the semantics converge to the source file's
   current state. `contentHash` (sha256 over the graph-visible projection,
   provenance/time excluded) never lands in the graph and never drives
   decisions — timestamps and uncovered fields are honestly invisible.
5. **Gate docs are artifact nodes, nodes-only (ruling #6).** `kind:
   "gate-doc"`, namespaced id, provenance from the caller's `ref`. No
   task↔artifact predicate exists in the registry and none is invented;
   each doc is an isolated size-1 community by design.
6. **One governed transaction per batch (ruling #5).** All foreseeable
   failures are pre-validated in the plan phase and reported per entry
   (scan → parse → face → validation layers; one bad record never blocks the
   batch). A write-stage rejection is an environment fault: the whole batch
   rolls back atomically — half an imported history is worse than none.
   `dryRun` runs the plan only: no tx, no gate call, no writes, no audit.
7. **The graph never judges run success/quality (v0.12 R1 boundary holds);
   nothing is ever deleted.** Unknown-face files produce no placeholder run
   root (ruling #7 — honest-empty, visible through the report's `unsupported`
   status + `rawKeys` diagnosis); nodes present in the store but absent from
   a re-imported render are reported as `orphans`, never removed.

### Rule table (design §6 — normative)

| # | Rule | Definition |
|---|------|-----------|
| 1 | Namespace segment | entry.tag; `/^[A-Za-z0-9._-]+$/` (no `:`); (tag, pipelineId) unique per batch |
| 2 | Prefix rewrite | `run:<tag>:` on rendered `pipeline:*` ids and edge endpoints; `persona:*` untouched; pure pass |
| 3 | Id templates | root `run:<tag>:pipeline:<pid>`; event `…:<name>`; gate doc `run:<tag>:artifact:gate:<slug>` |
| 4 | Node idempotency | missing → add; same type + equal attrs → skip; attrs differ → update (in place); type clash → entry error |
| 5 | Edge idempotency | edgeKey missing → add; present → skip (archived edges never resurrect) |
| 6 | Update semantics | update-node replaces attrs wholesale; provenance preserved; history in audit (before/after) |
| 7 | Deletion semantics | none; in-store but not-in-render (same namespace) → `orphans` report |
| 8 | Cross-run edges | caller tagSequence, nearest-importable-predecessor chain, `depends-on`, new → old; missing tags bridged with a note |
| 9 | Content fingerprint | per-entry sha256 over the graph-visible projection (provenance/time excluded); report-level, never in the graph |
| 10 | Semantic boundary | the graph never judges run success/quality; tag order belongs to the caller; evidence_bundle / locateFirstDivergence are namespace-unaware (not adapted) |
| 11 | Failure tiers | scan / parse / face / validation never block the batch; a write-stage exception rolls the whole batch back |
| 12 | dryRun | pure plan; zero tx / writes / audit; report flagged, statuses `planned`/`unchanged` |
| 13 | Principal | `RUN_IMPORT_PRINCIPAL` module constant; allow-list = add-* + update-node (additive v0.13); never read from params |

## Status

Accepted. Implementation: `src/ledger_import.ts` (+ `runImportPermissionRules`
additive update-node rule), tests `tests/ledger-import.test.ts` /
`tests/ledger-idempotency.test.ts`, smoke `scripts/ledger-smoke.mjs`.

## Consequences

**Positive**

- The full reachable history lands in one graph and stays queryable: lineage
  (injected `depends-on`), regression propagation (default predicates — the
  v0.12 data-side gap closes), and communities all traverse run boundaries.
- Re-import is a no-op; single-file changes update exactly the differing
  nodes; the failure list (errors / unsupported + rawKeys / orphans) is
  transparent and stable.
- v0.9/v0.11/v0.12 frozen surfaces are untouched: existing tests run
  unmodified (the single additive permission rule never fires on single-run
  imports).

**Negative**

- 25/42 measured files import as `unsupported` (legacy faces uncovered); the
  detector set stays frozen this version — recovery is a separate, scoped
  effort (candidates: `subTasks` / `completedSubStages`, design appendix A).
- `gatherRunEvidence` and `locateFirstDivergence` cannot address namespaced
  runs (they construct `pipeline:<id>` prefixes); consumers keep working on
  un-namespaced graphs only until a follow-up adapts them.
- The fully linked chain makes the whole history one large community
  component; size-1 gate-doc components ride along as isolated vertices.
  Callers filter with `minimumSize`.

## Caveats

- Tag semantics belong entirely to the caller; the graph never infers version
  order or run quality from content.
- `contentHash` fingerprints the graph-visible projection, not file bytes:
  timestamp-only edits and uncovered fields do not change it.
- Only graph-visible differences are detectable (`at` timestamps never enter
  node attrs — v0.9 behavior).
- A write-stage exception (environment fault) abandons the whole batch by
  design; callers should not partially retry after one.
- Acceptance is stated against reachable corpus reality (30 files / 16 runs
  in the two read-only smoke sources), not the plan's estimated "≥40 runs" —
  corrected by review ruling #1.

## Appendix: namespace-unaware consumers (design appendix C — boundary declaration)

| Consumer | Prefix assumption | Location | Disposition |
|----------|-------------------|----------|-------------|
| `gatherRunEvidence` | `pipeline:${pipelineId}:` | `evidence_bundle.ts:175-176` | not adapted; namespaced evidence bundles deferred |
| `locateFirstDivergence` | `pipeline:${runId}:` / root `pipeline:${runId}` | `regression.ts` | not adapted; same as above |
| `traceRegressionPropagation` | none (node-id anchored) | `regression.ts` | works over namespaced graphs (smoke check 2) |
| `queryLineage` / `querySubgraphs` / `findCommunities` | none | `lineage.ts` / `query.ts` / `community.ts` | work over namespaced graphs |
