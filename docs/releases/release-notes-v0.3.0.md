# claw-graph v0.3.0

## Release Highlights

v0.3 graduates the plugin surface from scaffold to an SDK-conformant, runtime-verified OpenClaw plugin: four governed agent tools registered via `definePluginEntry`, a completed manifest (`activation.onStartup` + `contracts.tools` + `configSchema`), and clean consumption docs. The library core is untouched.

**Four tools, one entry.** `src/plugin.ts` now registers through `definePluginEntry` (the claw-mem/claw-ctx pattern; the CJS→ESM SDK boundary runs on Node ≥22.12 `require(esm)`). Every tool carries a TypeBox parameter schema: `graph_write` (governed add/update node/edge under the same four-stage gate as the library — schema → permission → invariant → conflict, atomic, audited; the write principal always comes from plugin config, never from tool parameters), plus three read-only tools `graph_query_subgraph`, `graph_lineage_walk`, `graph_audit_read`. The runtime is built lazily from plugin config: `storage` (`memory` | `sqlite`), `sqlitePath`, `defaultPrincipal`, `permissionRules`.

**Manifest completed.** `openclaw.plugin.json` now sets `activation.onStartup: true` (the plugin loads at gateway startup on the independent pack-install path — verified, not assumed), `contracts.tools` with the exact four tool names, and a `configSchema`.

**Verified against a real runtime.** The tarball was installed into a profile-isolated `openclaw` runtime (`plugins install --force --accept-capabilities`) and `plugins inspect claw-graph --runtime --json` confirms `status: loaded` with the four `toolNames` registered. This proof caught a real packaging bug on the way: the narrowed `files` whitelist was shipping without `openclaw.plugin.json`, which made the tarball uninstallable — fixed and re-verified.

**Clean consumption story.** README now documents the pure plugin-install path (no workspace path needed), the per-key configuration table, and the library path with the optional-peers caveat.

Quality baseline: 116 tests across 11 files (vitest), clean `tsc` build.

## Compatibility

- TypeScript 5+, Node 20+ (plugin runtime: Node ≥22.12 for `require(esm)`; verified against openclaw ^2026.8)
- `files` whitelist now ships `dist/src/`, `pi_plugin/`, and `openclaw.plugin.json`
- Plugin manifest `version` bumped to 0.3.0 (package.json / openclaw.plugin.json / plugin entry header consistent)

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.2.0...v0.3.0
