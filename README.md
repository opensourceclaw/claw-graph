# claw-graph

Umbrella system-graph storage/runtime for **System Intelligence** — the claw-* graph foundation.

The 10th member of the `claw-*` family. Turns the implicit relations of multi-agent collaboration into
**explicit, queryable, traceable, typed-edge, governed-evolving graph structures** across three coupled views:

| View | Nodes represent | Edges encode |
|---|---|---|
| **Task Organization Graph** | subtasks / intermediate goals / workflows | precedence · data · logic (parallel/branch/depend) |
| **Agent Coordination Graph** | agents · roles · capabilities · tools | assignment · delegation · supervision · verification · reporting · capability access |
| **Runtime State & Lineage Graph** | actual runtime states / artifacts / commits | causal lineage · dependency · provenance → fault localization & recovery |

Conceptually grounded in *Graph Engineering in the Era of LLM Agents* (systems survey), Anthropic's knowledge-graph cookbook (shared-memory pattern), and Karpathy's agent-DAG lineage (AgentHub).

**Governance stance (inherited from devclaw):** shared-state updates pass a *governed update gate*
(schema → permission → invariant → conflict check) before commit; evolution is evidence-driven,
provenance-carrying, and reversible. The graph is a structured substrate — not a decision-maker.

## Status

- ✅ **0.6.0 — agent tooling** (2026-09-04). `graph_query_multi` (multi-center subgraph sets) and `graph_community` (connected-component clusters) join **both agent surfaces** — openclaw plugin 6 tools + pi `graphTools` 6, both appended read-only (five pure reads + one governed write); manifest `contracts.tools` 6. Purely additive; evolution propositions stay library-only.
- ✅ **0.5.0 — query enhance + evolution lite** (2026-09-03). `querySubgraphs` multi-center sets (per-center attribution, report-level dedup), `findCommunities` active-edge connected components (coarse cluster read), `EvolutionStore` governed propositions (own channel, three-state, structurally no auto-apply). Purely additive library API.
- ✅ **0.4.0 — pi agent plugin real** (2026-09-03). `graphTools: AgentTool[4]` for pi aggregation hosts via the `./pi` subpath — the same capability surface as the OpenClaw plugin's four tools, direct library calls (no bridge), zero host runtime dependency (type-only imports), write principal a module constant (`role:AgentUser`).
- ✅ **0.3.0 — plugin-first** (2026-09-03). `openclaw` plugin entry (`definePluginEntry`, CJS→ESM SDK boundary), 4 governed agent tools with TypeBox parameter schemas (`graph_write` / `graph_query_subgraph` / `graph_lineage_walk` / `graph_audit_read`), manifest `activation.onStartup` + `contracts.tools`, verified end-to-end against a real `openclaw` runtime in a profile-isolated install.
- ✅ **0.2.0 — governed store core** (2026-09-03). Graph model runtime with typed nodes/edges (14 predicates), one store three views, subgraph serialization, lineage walks, provenance-carrying writes, governed evolution gate (schema → permission → invariant → conflict), sqlite persistence + audit store (optional peer), public TS entry points (`src/index.ts`, `src/plugin.ts`, `src/sqlite_store.ts`, `pi_plugin/index.ts`).
- ✅ **0.1.0 — scaffolded** (2026-09-03). Founding charter at `docs/plan/claw-graph-charter.md`.

## Consumption

### As an OpenClaw plugin (agents get the 6 graph tools)

```sh
# build, then install the tarball into a profile (isolated runtime; zero pollution of other configs)
npm run build
npm pack
openclaw --profile <name> plugins install claw-graph-0.6.0.tgz \
  --force --accept-capabilities
```

- `activation.onStartup: true` in `openclaw.plugin.json` makes the plugin load at gateway startup —
  no per-run tool registration needed. Verify with `openclaw --profile <name> plugins inspect claw-graph --runtime --json`
  (expect `status: "loaded"` and the 6 `toolNames` listed).
- The manifest also declares `contracts.tools` (exact tool-name contract) and `configSchema`.

### Plugin configuration

| Key | Type | Default | Meaning |
|---|---|---|---|
| `storage` | `"memory" \| "sqlite"` | `"memory"` | Graph backend. `sqlite` requires the optional peer `better-sqlite3` |
| `sqlitePath` | `string` | `<workspaceDir>/.claw-graph/graph.db` | sqlite db file path (`:memory:` supported) |
| `defaultPrincipal` | `string` | `"role:AgentUser"` | Write identity for the governed gate, provenance and audit — never taken from tool parameters |
| `permissionRules` | `array` | `[]` | Extra rules evaluated in front of the built-in allow base (can tighten) |

### Tools (contracts)

| Tool | Purpose |
|---|---|
| `graph_write` | governed writes — add/update node, add/update edge; per-op schema/permission/invariant checks, atomic tx, audit log |
| `graph_query_subgraph` | serialize a neighborhood (`center` ± `hops`, optional `view`) to subject/predicate/object triples |
| `graph_lineage_walk` | walk causal lineage (forward/backward) over `derived-from` / `evidenced-by` style predicates |
| `graph_audit_read` | read the audit log (who/action/entity/when), optionally filtered by action/entity |
| `graph_query_multi` | read-only, multi-center: serialize a subgraph **set** around `centers: string[]` (required) — one block per center in query order (hop attribution per center, shared edges kept per block), report-level dedup via `uniqueEdgesTraversed` vs `totalEdgesTraversed`, global `maxTokens` budget |
| `graph_community` | read-only, coarse cluster read: connected components over active edges — archived edges disconnect, directionality irrelevant, isolated nodes are size-1; optional `minimumSize` filter |

The graph is exposed through these six tools only; there is no dump/load surface.

### As a TypeScript library

```sh
npm i @opensourceclaw/claw-graph    # peer deps are optional; if npm resolves them anyway:
npm i --legacy-peer-deps            # or: npm i --omit=peer
```

```ts
import { GovernedWriteGate, DefaultPermissionChecker, serializeSubgraph, queryLineage } from "@opensourceclaw/claw-graph";
```

- Memory backend needs no native module; `better-sqlite3` is an **optional peer** — install it only when you need sqlite persistence (`SqliteGraphStore` throws a hint-laden error if it is absent).
- Runtime artifacts live in `dist/src/`; the pi agent runtime entry lives in `pi_plugin/` (the `./pi` subpath — next section).

### As a pi agent plugin (matrix-pi style aggregation hosts)

The `./pi` subpath exposes `graphTools: AgentTool[]` — the same capability surface as the OpenClaw
plugin's six tools (`graph_write` / `graph_query_subgraph` / `graph_lineage_walk` / `graph_audit_read`
/ `graph_query_multi` / `graph_community`), calling the `src` facades directly (no bridge).
Write identity is the module constant `role:AgentUser`
(the pi runtime has no config channel; principals never come from tool parameters).

```sh
# file: dependency on the cloned repo — the TS loader (vite-node/tsx) transpiles on the fly
npm i -D claw-graph@file:../../../claw-graph
```

```ts
const { graphTools } = await import("claw-graph/pi"); // spread into your host's ALL_TOOLS
```

- **file: consumption is the supported path** — it ships the full source tree including `pi_plugin/`;
  the pi tool list carries zero runtime host dependency (all `@earendil-works/pi-agent-core` imports are
  type-only).
- **Registry tarballs do not ship `src/`** (narrowed `files` whitelist), so `./pi` is out of scope for
  registry consumers — this matches the claw-mem/claw-ctx family convention.

### Query & evolution APIs (v0.5, library-only)

```ts
import { querySubgraphs, findCommunities, InMemoryEvolutionStore } from "@opensourceclaw/claw-graph";

// multi-center subgraph set — one block per center, hop attribution per center
const set = querySubgraphs(store, { centers: ["task-1", "agent-a"], hops: 1 });
set.subgraphs[0].center;                       // "task-1"
set.uniqueEdgesTraversed;                      // union of edges (shared counted once)
set.totalEdgesTraversed;                       // sum (diff = overlap across centers)

// connected-component clusters over active edges (coarse read, not graph-DB
// community detection); isolated nodes are size-1 components by default
findCommunities(store, { minimumSize: 2 });

// governed evolution propositions — recorded, never auto-applied
const evo = new InMemoryEvolutionStore();
const p = evo.propose({ title, summary, evidence, proposedEdits }, { principal: "role:AgentUser" });
evo.accept(p.id, { principal: "role:ArchitectAgent" });
```

- `querySubgraphs`: shared edges deliberately appear in **every** block that
  reaches them (context for multi-entity queries); `uniqueEdgesTraversed` vs
  `totalEdgesTraversed` measures that overlap. `maxTokens` truncates the
  concatenated blocks globally in query order.
- `findCommunities`: archived edges disconnect; directionality is irrelevant
  (one stored edge connects its endpoints). Explicit connected components —
  not LPA/spectral community detection.
- `EvolutionStore` (with a sqlite twin over the graph db handle): proposals
  live in their **own channel** — never graph entities, never audit records,
  never in `dumpGraph`. Three states (`open` → `accepted`/`rejected`,
  terminal), full `history` accountability chain with explicit principals.
  **No apply path exists** and `proposedEdits` is descriptive text — adopting
  an accepted proposal means executing its intent yourself through the
  governed write gate (`GovernedWriteGate`). The library cannot evolve the
  graph on its own (charter Non-Goal).

## Roles (devclaw inbox protocol)

Friday (Architect/plan-commit) · Jarvis (Code) · Edith (Test) · Karen (Release) · Peter (Owner)

## License

Apache-2.0
