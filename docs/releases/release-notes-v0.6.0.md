# claw-graph v0.6.0

## Release Highlights

v0.6 is the agent-tooling release: the v0.5 query capabilities move from the library onto both agent surfaces. `graph_query_multi` (multi-center subgraph sets) and `graph_community` (connected-component clusters) join the openclaw plugin and the pi `graphTools` — four read-only-plus-write tools become **six tools on each surface**, still one governed write tool and five pure reads. Purely additive: every v0.5 library API and all four existing tools on both surfaces are untouched (the new tools are appended after them), with no new dependencies.

**Multi-entity neighborhood queries in one tool call.** `graph_query_multi` takes `centers` (a required array of node ids) plus the same optional hops/predicates/view/maxTokens/includeArchived as the single-center tool, and returns one block per center in query order — so hop attribution stays with the center it belongs to, which is exactly the attribution a multi-entity question needs. Shared edges are deliberately kept in every block that reaches them; overlap is reported at the set level via `uniqueEdgesTraversed` (union) vs `totalEdgesTraversed` (sum), and the `maxTokens` budget truncates the concatenated per-center text globally in query order.

**"Which parts of the graph hang together."** `graph_community` takes an optional `minimumSize` and returns `{communities}` — connected-component clusters over active typed edges (archived edges disconnect, directionality is irrelevant, isolated nodes are size-1 components by default). Component and member ordering are deterministic, so the answer is stable across calls.

**Read-only by construction, proven by test.** Both tools wrap library functions that only iterate the store — there is no write path and the write gate is never in the loop. Each surface carries a hard assertion that executing the tools leaves the graph data plane and the audit trail byte-identical. The pi entry's header version legacy (0.4.0, untouched by the library-only v0.5) is fixed to 0.6.0 alongside the rest.

Quality baseline: 148 tests across 14 files (vitest), clean `tsc` build.

## Compatibility

- Purely additive: all v0.5 library APIs and the existing four tools on both surfaces are unchanged (new tools appended in order; tool list order before them intact)
- New agent tools on both surfaces: `graph_query_multi`, `graph_community` (names unique across the family)
- openclaw manifest `contracts.tools` now lists 6 tools; version 0.6.0 in package.json / openclaw.plugin.json / plugin entry headers (pi header legacy fixed to 0.6.0)
- Evolution propositions remain library-only (no agent tool this release)
- No new dependencies; both plugin surfaces version-consistent at 0.6.0

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.5.0...v0.6.0
