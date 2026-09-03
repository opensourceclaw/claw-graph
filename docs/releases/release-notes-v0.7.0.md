# claw-graph v0.7.0

## Release Highlights

v0.7 is the governance-bridging release: devclaw's canonical role map becomes an **export adapter** (roles/stages import into the graph as governed anchor nodes), and a **claw-gov permission-matrix adapter** makes the write gate's permission backend host-pluggable — while the core stays dependency-free and the model is untouched. Purely additive: both plugin surfaces (6 tools each), the NODE_TYPES/schema/predicate registry, and every released library API are unchanged, with no new dependencies and zero `claw-*` imports in core.

**The devclaw role map, one import away.** `generateRoleMapWrites` turns a contractual `RoleMapSnapshot` (hand-mirroring devclaw's PERSONA_TO_ROLE / STAGE_TO_ROLE) into a C2 anchor graph with zero model changes: personas become agent nodes (`persona:friday` with `attrs.role`), roles become agent placeholders (`role:Architect`), stages become artifact anchors (`stage:PLAN`, `kind:"stage"`), and `has-capability` chains persona → role → stage. Every element carries import provenance under the trusted `ROLE_MAP_PRINCIPAL` (`role:graph-gov-adapter`), writes flow through the existing governed gate (schema → permission → conflict → audit — nothing new), and every other principal is default-denied. Re-importing the same snapshot is rejected at the conflict stage — this is deliberately not an upsert. The bundled `DEVCLAW_ROLE_MAP_SNAPSHOT` fixture mirrors devclaw role.ts v9.0.0-rc.25 (ADR-008) with smoke key assertions as the drift guard.

**Governance-reachable by query.** The imported chain is visible through the coordination view at two hops — `persona:friday → role:Architect → stage anchors` — proven on the library face (`serializeSubgraph` / `querySubgraphs`) and on the tool face (`graph_query_subgraph`, coordination view, hops 2). Read-only regression holds: any number of queries leaves `dumpGraph` identical and the audit trail untouched.

**A gov matrix as your permission backend — with no hard dependency.** `govPermissionChecker(matrix, opts?)` adapts any claw-gov-style matrix (duck-typed `GovMatrixLike`, zero imports) into the gate's `PermissionChecker`. Roles strip their `role:` prefix into the AgentRole namespace; unknown principals (`role:AgentUser` is NOT an AgentRole) exact-match nothing and deny safely. Because the gov matrix has no globs, subjects reduce to type-level resources — `node:*` → `graph:node`, `edge:*` → `graph:edge` — making the matrix a type-level gate while fine-grained rules stay with `DefaultPermissionChecker`. The adapter and the role-map import path are separate authorization lanes, each with its own default-deny closure, and a grep-guard test keeps core free of claw-gov import literals (dependencies and devDependencies alike — the shape contract is locked by a local fake-matrix test).

Quality baseline: 190 tests across 18 files (vitest), clean `tsc` build, umbrella exports verified against the built `dist`.

## Compatibility

- Purely additive: both plugin surfaces (6 tools) and all released library APIs are unchanged; model schema/predicate registry untouched
- New library exports (index umbrella only — no `./gov` / `./role-map` subpaths): `generateRoleMapWrites`, `roleMapPermissionRules`, `ROLE_MAP_PRINCIPAL`, `DEVCLAW_ROLE_MAP_SNAPSHOT`, `govPermissionChecker` + their types
- role-map import is one-shot per graph: re-import of the same snapshot is rejected (conflict, not upsert); refresh path = new snapshot → new graph / documented re-import
- claw-gov stays out of dependencies (core, devDependencies): the matrix shape contract is covered by the local fake-matrix tests; grep guard prevents import-literal regressions
- E9 note: the default principal `role:AgentUser` is not in the claw-gov AgentRole namespace — hosts using the gov backend should configure real AgentRole principals or an `opts.roleFor` translation (README shows both examples)
- Version 0.7.0 across package.json / openclaw.plugin.json / plugin entry headers; no new dependencies

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.6.0...v0.7.0
