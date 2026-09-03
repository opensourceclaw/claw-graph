# claw-graph v0.5.0

## Release Highlights

v0.5 is a self-contained query enhancement + governed evolution-lite release: multi-center subgraph queries, connected-component cluster reads, and evolution propositions that are recorded — never auto-applied. Purely additive: both plugin surfaces (openclaw, pi) and every released library API are untouched, with no new dependencies.

**Multi-center subgraph queries.** `querySubgraphs` runs an independent undirected BFS around each center and returns a `subgraphSet`: one `PerCenterSubgraph` (triples + rendered text) per center, so hop attribution stays with the center it belongs to — which is exactly the attribution a multi-entity question needs. Shared edges are deliberately kept in every block that sees them (context, not waste); overlap is measured at the report level via `uniqueEdgesTraversed` (union of edge keys) versus `totalEdgesTraversed` (sum) — the gap is your redundancy metric. The `maxTokens` budget truncates the concatenated per-center text globally in query order (the LLM reads in the order you asked), not by equal per-center slices.

**Connected-component clusters.** `findCommunities` gives a coarse "which parts hang together" read over active typed edges with a native union-find (O(V+E α), no dependencies). Archived edges disconnect (soft retraction); directionality is irrelevant — one stored directed edge connects its endpoints. Isolated nodes are size-1 components by default so the read shows the full picture; callers filter with `minimumSize`. This is explicitly connected components, not graph-DB community detection.

**Governed evolution propositions (lite).** `EvolutionStore` is a channel alongside the graph and the audit trail — proposals are self-contained (spec + evidence refs + assessment + descriptive intended edits) with an accountability chain (`history`: proposed/accepted/rejected × principal × time, principal always explicit). Three states, no pending, no reopen: `open` → `accepted` | `rejected` (terminal). A proposal never touches the graph: the full lifecycle leaves `dumpGraph(store)` identical and the graph audit trail empty — **there is no apply method and `proposedEdits` is descriptive text, so the library cannot evolve the graph on its own** (structural, not just documented). Adoption stays external: read the accepted proposal, apply the intent through the governed write gate yourself. A sqlite twin shares the graph db handle via an IF NOT EXISTS `propositions` table — existing v0.4 databases upgrade in place with no migration.

Quality baseline: 143 tests across 14 files (vitest), clean `tsc` build.

## Compatibility

- Purely additive library API: `serializeSubgraph`, `queryLineage`, the gate, stores, audit, dump — all unchanged
- Both plugin surfaces (openclaw 4 tools, pi `graphTools`) are unchanged and version-consistent at 0.5.0 (package.json / openclaw.plugin.json / plugin entry header)
- New exports: `querySubgraphs` + set types, `findCommunities` + types, `InMemoryEvolutionStore` / `SqliteEvolutionStore` + proposition types
- No new dependencies; plugin manifest `version` bumped to 0.5.0

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.4.0...v0.5.0
