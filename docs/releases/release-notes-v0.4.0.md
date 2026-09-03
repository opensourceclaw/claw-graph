# claw-graph v0.4.0

## Release Highlights

v0.4 turns the pi agent plugin surface from a placeholder scaffold into a real implementation: `graphTools: AgentTool[4]` following the family `<name>Tools` contract, with the same capability surface as the OpenClaw plugin's four tools. The library core is untouched, and the pi surface carries zero host runtime dependency.

**`graphTools` for pi hosts.** `pi_plugin/index.ts` (exposed via the `./pi` subpath) exports four AgentTool-shaped tools: `graph_write` (governed add/update node/edge under the four-stage gate — schema → permission → invariant → conflict — with full rollback on violation, audited), plus the three read-only tools `graph_query_subgraph`, `graph_lineage_walk`, `graph_audit_read`. Matrix-pi-style aggregation hosts consume it the family way: `const { graphTools } = await import("claw-graph/pi")`.

**Direct library calls, no bridge.** Unlike claw-mem (JSON-RPC bridge), the pi tools call the same `src` facades as the OpenClaw plugin (`GovernedWriteGate` / `serializeSubgraph` / `queryLineage` / `readAudit`) directly; the entry never imports `src/plugin.ts` (that entry pulls in the OpenClaw SDK at runtime).

**Zero host runtime dependency.** All imports from `@earendil-works/pi-agent-core` are type-only (`AgentTool`, `AgentToolResult`), so after transpile the pi entry carries no runtime reference to the pi host — the red line that keeps claw-graph consumable from a pi runtime without declaring pi as a dependency.

**Write identity is a module constant.** With no config channel on the pi runtime, the write principal is `role:AgentUser` — the same value as the OpenClaw plugin's `defaultPrincipal` default. Principals never come from tool parameters.

**Consumption verified.** The `./pi` subpath was consumed from a fresh `file:`-linked consumer project through vite-node (the matrix-pi loader): dynamic import of `claw-graph/pi` resolves to real `AgentTool[]` and the full write → subgraph → audit chain executes end to end.

Quality baseline: 118 tests across 11 files (vitest), clean `tsc` build.

## Breaking Change

- `createPiAdapter()` / `PiGraphAdapterStub` removed from `pi_plugin/` — the scaffold's placeholder adapter is gone with zero external consumers (tests now assert on `graphTools`). Consumers on the scaffold API should switch to `graphTools`.

## Compatibility

- New devDependency `@earendil-works/pi-agent-core ^0.84.4` (type-only use; peer optional `^0.84.2` already declared)
- `claw-graph/pi` exports the TypeScript source of `pi_plugin/` for file:-linked consumers running a TS loader (family pattern); a registry tarball does not ship `src/`, so the `./pi` subpath is for workspace/file consumption
- Plugin manifest `version` bumped to 0.4.0 (package.json / openclaw.plugin.json / plugin entry header consistent)

**Full Changelog**: https://github.com/opensourceclaw/claw-graph/compare/v0.3.0...v0.4.0
