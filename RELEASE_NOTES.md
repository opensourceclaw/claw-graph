# claw-graph v0.2.0

## Release Highlights

v0.2 adds durability and accountability to the umbrella system-graph storage layer: a real sqlite backend behind the same `GraphStore` interface, a permanent audit trail wired into the governed write gate, backend-agnostic import/export primitives, and release hygiene (all peers optional, narrowed tarball).

**Durable graph backend, zero hard native dependency.** `SqliteGraphStore` (`./sqlite` subpath) implements the full `GraphStore` contract — same transaction semantics (`BEGIN IMMEDIATE` / commit / rollback), one open transaction at a time, commit-is-persist. WAL mode, `user_version` downgrade guard, and re-opening the same file restores the graph. better-sqlite3 ^12 is an optional peer: the core entry never touches native code, so consumers without sqlite can still use the in-memory core, audit, and dump/load — attempting to construct the sqlite store without the peer installed fails fast with an install hint rather than an obscure module error.

**Audit trail with accountability by construction.** Writes that pass the governed gate are staged and flushed to an append-only audit store (`AuditEntry{seq,time,principal,action,entity,before?,after?}`) on commit. Principals come from the write context, never inferred from node provenance; violations never leave a trail because no write happened. Ships both `InMemoryAuditStore` and `SqliteAuditStore` (sharing the graph store's sqlite connection).

**Migration made boring.** `dumpGraph` / `loadGraph` produce a backend-agnostic snapshot that survives JSON serialization for file archives; loading is all-or-nothing on conflict (full rollback), or incremental with `{upsert: true}`.

**Cleaner package.** All three peers (openclaw, pi-agent-core, better-sqlite3) are now optional with `peerDependenciesMeta`; `files` whitelists `dist/src/` + the `pi_plugin/` TS source; the sqlite entry is reachable via the `./sqlite` export.

Quality baseline: 104 tests across 11 files (vitest), clean `tsc` build. A clean-environment red-line suite proves the core remains usable without better-sqlite3 installed and the sqlite entry errors semantically without it.

## Compatibility

- TypeScript 5+, Node 20+
- Required runtime dependency: `@sinclair/typebox` only; better-sqlite3 ^12 is an optional peer needed solely for `SqliteGraphStore` / `SqliteAuditStore`
- Prior release notes (v0.1.0) below

---

# claw-graph v0.1.0

## Release Highlights

claw-graph is the umbrella system-graph storage layer for System Intelligence: one underlying typed graph, three projection views — task organization, agent coordination, and state/lineage — consumed as predicate-family query facets rather than partitions.

**One graph, many views.** A single Node/Edge store serves all three views. Task edges (`parents`, `depends-on`, `parallel-to`) describe decomposition and workflow; coordination edges (`supervises`, `delegates`, `assigned-to`, `verifies`, `reports-to`, `has-capability`, `can-access`) describe agent governance and access; state edges (`produces`, `derived-from`, `evidenced-by`, `recovery-frontier`) describe production lineage and evidence. Views are lightweight query filters — nothing is physically partitioned.

**Typed and validated at the edge.** A registry of 14 predicates carries domain/range constraints, inverses (`supervises` ⇄ `reports-to`) and symmetry (`parallel-to`). Node attributes are validated against per-type TypeBox schemas in strict mode; unregistered types, predicates, malformed attributes, and dangling endpoints are rejected before they enter the graph.

**Governed writes, not open writes.** Every mutation passes a four-stage write gate — schema → permission → invariant → conflict — with short-circuit rejection, rollback, and an immutable store on failure. The permission layer is a 5-line `PermissionChecker` interface with JSON rules aligned to claw-gov's `PermissionRule` shape (`allowed: boolean`), glob matching, and default-deny, keeping claw-graph dependency-free while leaving a documented adapter path for claw-gov in milestone 0.4.

**Audit-ready transactions.** The in-memory store keeps an undo log per transaction (one open transaction at a time); rollback replays in reverse, and the same log is the foundation for a future audit trail.

**Subgraph serialization with determinism.** `serializeSubgraph` walks an undirected BFS neighborhood from a center node (± hops), exports triples whose endpoints are both in range, and emits them in a stable order — byte-identical output across repeated calls — with hop and maxTokens truncation for LLM context budgets.

**Lineage primitives.** `queryLineage` walks forward (`produces`, `derived-from`) and backward (`derived-from`, `evidenced-by`) along from→to reference direction — no inverted edges are ever materialized — cycle-safe, depth-limited, skipping archived edges.

**Three import entries.** The core API surface re-exports from `src/index.ts`; an openclaw plugin scaffold (`kind: graph`) and a pi-agent adapter scaffold ship as separate entries, ready for tool wiring in later milestones.

Quality baseline: 76 tests across 6 files (vitest), clean `tsc` build. Includes an integration suite proving the "one graph, three views" property on a full acceptance sample.

## Compatibility

- TypeScript 5+, Node 20+
- Runtime dependency: `@sinclair/typebox` only
- Permission rules follow claw-gov v7.7.2 `PermissionRule` field shape (`allowed: boolean`)
