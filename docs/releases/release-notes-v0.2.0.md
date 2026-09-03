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

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.1.0...v0.2.0
