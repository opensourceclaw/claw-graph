# claw-graph v0.8.0

## Release Highlights

v0.8 is the evidence-trace release: one entity's **who/when/what now has a direct query**. A new `traceEvidence` primitive answers it in a single read — the entity's resident provenance (its birth certificate: who created or imported it) plus, on request, its full audit history (every add and update with before/after images). The graph query faces gain **gated provenance carry** (`includeProvenance`, default off), and a new `graph_trace` agent tool exposes evidence tracing on both plugin surfaces (openclaw + pi, 6→7 tools). Everything is additive: default output stays byte-identical with v0.7, the model registry is untouched, and core gains no dependencies.

**Ask one entity: who wrote it, when, from where — and what happened since.** `traceEvidence(g, target)` takes a structured target — `{node: id}` or `{edge: {from, to, predicate}}` (never a colon-joined string: `persona:`/`role:`/`stage:` ids embed colons, so single-string parsing would be ambiguous). It returns the entity's resident provenance (actor/action/time/source) and current state. A missing target never throws: `found: false` comes back with a reason narrative (no such node / no such edge / dangling edge endpoint / unregistered predicate). The design locks the division of labor: **provenance is the birth certificate** — updates never rewrite it — so "who last changed this and what changed?" is answered only by the **audit résumé**, included via `includeAudit` (exact-entity read, seq-ascending, with update before/after pre/post images; `auditLimit` and `maxTokens` cap the response).

**Provenance on demand, zero break by default.** `SubgraphQuery`, `SubgraphSetQuery` and `LineageQuery` accept `includeProvenance` (default `false`). When off — the default — every output row keeps exactly its v0.7 key shape, so named-object assertions and text rendering are untouched. When on, each triple or lineage edge carries its source edge's provenance value, attached in the existing traversal with zero extra passes. Provenance never enters the rendered narrative (`renderLines` untouched), preserving the token-budget semantics byte for byte.

**The role map, traceable end to end.** Trace the role-map fixture (governed import of the devclaw v9.0.0-rc.25 snapshot): the edge `persona:friday -has-capability-> role:Architect` reports its importer identity and, with `includeAudit`, its add-edge audit entry — and an update performed by a second principal demonstrably leaves the entity's provenance untouched while the audit grows one entry (the E5 division-of-labor proof, covered by tests).

**A new read-only tool on both surfaces.** `graph_trace` (`{kind:"node", id}` / `{kind:"edge", from, to, predicate}` — a TypeBox discriminated union narrowed on `kind`) plus `includeAudit`/`auditLimit`/`maxTokens` wraps `traceEvidence` with the runtime's audit store. Unregistered predicates return `{error}` (family tool shape), never a bare throw; appending it last keeps the six existing tool names, order and semantics untouched. Read-only hardening holds: executing `graph_trace` leaves the full-graph snapshot identical and the audit at zero growth (asserted with relative counts on the shared pi module singleton).

Quality baseline: 225 tests across 19 files (vitest), clean `tsc` build — the v0.7 baseline of 190 stayed green throughout, with 35 new tests covering the gated on/off shapes, found:false semantics, the E5 proof, deterministic text rendering, and both tool faces.

## Compatibility

- Purely additive: default query/text output is byte-identical with v0.7; NODE_TYPES / NodeTypeSchemas / PREDICATE_DEFS / provenance semantics / audit channel untouched; both plugin surfaces move 6→7 tools with old names and order preserved (graph_trace appended)
- New library exports (index umbrella only — no new subpaths): `traceEvidence`, `serializeEvidenceText` + `EvidenceTarget`, `TraceOptions`, `EntityEvidence` (and the render-input type) — verified against the built `dist`
- `includeProvenance` defaults to `false`; turning it on attaches source-edge provenance values only — no new dependency, no extra traversal
- Division of labor (documented, not changed): entity provenance answers "who created/imported this" and is never rewritten by updates (E5); "who last changed it and what changed" lives in the audit history (`includeAudit`)
- `traceEvidence` is pure read: missing targets return `found: false` with a reason narrative, never throw
- Version 0.8.0 across package.json / openclaw.plugin.json / plugin entry headers; no new dependencies

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.7.0...v0.8.0
