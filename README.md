# claw-graph

Umbrella system-graph storage for agent.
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

## Core Features

- **One store, three coupled views** — task organization, agent coordination, and runtime state/lineage stay consistent in a single typed graph (14 predicates), not three divergent silos.
- **Governed writes only** — every write passes the gate chain (schema → permission → invariant → conflict check), is atomic, and lands in the audit log (who/action/entity/when). Principals never come from tool parameters.
- **Provenance & evidence trace** — `graph_trace` answers "where did this come from and who wrote it"; lineage walks follow `derived-from` / `evidenced-by` causal chains.
- **Regression propagation** — cross-run suspect-chain walks with suspicion scoring and evidence-gap criteria, for fault localization across pipeline runs.
- **Audit evidence packages** — rule-driven cross-checks rendered as self-hashing markdown + canonical JSON bundles, ready for release review.
- **Dual plugin surfaces** — same 7-tool capability set exposed to OpenClaw agents (TypeBox schemas, startup activation) and pi agent hosts (`graphTools`, zero runtime host dependency).
- **Pluggable backends** — in-memory by default; sqlite persistence via the optional `better-sqlite3` peer. No native module required to get started.

## Status

- ✅ **0.13.0 — batch ledger import & multi-run namespaces** (2026-09-12). `importRunLedger` (batch parse → render → `run:<tag>:` namespace rewrite → structural diff → one governed transaction), idempotent re-import (in-place `update-node` with provenance preserved, orphans reported, archived edges never resurrected), cross-run `depends-on` chains from a caller-supplied `tagSequence` (regression propagation reaches predecessor runs on default predicates), per-entry failure reports that never block the batch, gate-doc artifact nodes (nodes-only), `scanLedgerDir` / `listLedgerNamespaces` helpers. The v0.9 parse/render layer stays frozen; ADR-002 records the decisions and the namespace-unaware consumer boundary. Purely additive.
- ✅ **0.12.0 — regression propagation view** (2026-09-09). `traceRegressionPropagation` (backward suspect-chain walk: injectable evidence-gap criteria, suspicion-scored, snowball-capped, provenance-carried) + `locateFirstDivergence` (caller-supplied reference run, registry-ordered substage alignment, three structural difference kinds) + optional `EvidenceBundle.regression?` (schemaVersion stays 1, v0.11 consumers unbroken). claw-rl single-hop equivalence locked. suspicionScore is RISK-flavored (higher = more suspicious) — never feed quality-score consumers without inversion. Purely additive.
- ✅ **0.11.0 — audit evidence package** (2026-09-05). `collectPipelineEvidence` (graph aggregation + GitHub anchors + raw-mirror corroboration → self-hashing evidence bundle), rule-driven crossCheck (R1 release existence / R2 executor corroboration / R3 present-never-judge), two-layer markdown + canonical JSON renderers. Library-only: plugin surfaces and the model untouched. Purely additive.
- ✅ **0.8.0 — evidence trace** (2026-09-04). `traceEvidence` (single-entity provenance + audit history), gated `includeProvenance` carry on subgraph/lineage reads (default off — output shape untouched), and `graph_trace` joins both agent surfaces (7 tools each). Purely additive.
- ✅ **0.7.0 — governance bridging** (2026-09-04). Role-map **export adapter** (`generateRoleMapWrites` + `DEVCLAW_ROLE_MAP_SNAPSHOT` — devclaw personas/roles/stages import as governed C2 anchor nodes under `ROLE_MAP_PRINCIPAL`, re-import rejected not upserted) and claw-gov **matrix adapter** (`govPermissionChecker` — structural, duck-typed `GovMatrixLike`, zero claw-* imports, grep-guarded). Pure library addition: both surfaces (6 tools each) and the model untouched.
- ✅ **0.6.0 — agent tooling** (2026-09-04). `graph_query_multi` (multi-center subgraph sets) and `graph_community` (connected-component clusters) join **both agent surfaces** — openclaw plugin 6 tools + pi `graphTools` 6, both appended read-only (five pure reads + one governed write); manifest `contracts.tools` 6. Purely additive; evolution propositions stay library-only.
- ✅ **0.5.0 — query enhance + evolution lite** (2026-09-03). `querySubgraphs` multi-center sets (per-center attribution, report-level dedup), `findCommunities` active-edge connected components (coarse cluster read), `EvolutionStore` governed propositions (own channel, three-state, structurally no auto-apply). Purely additive library API.
- ✅ **0.4.0 — pi agent plugin real** (2026-09-03). `graphTools: AgentTool[4]` for pi aggregation hosts via the `./pi` subpath — the same capability surface as the OpenClaw plugin's four tools, direct library calls (no bridge), zero host runtime dependency (type-only imports), write principal a module constant (`role:AgentUser`).
- ✅ **0.3.0 — plugin-first** (2026-09-03). `openclaw` plugin entry (`definePluginEntry`, CJS→ESM SDK boundary), 4 governed agent tools with TypeBox parameter schemas (`graph_write` / `graph_query_subgraph` / `graph_lineage_walk` / `graph_audit_read`), manifest `activation.onStartup` + `contracts.tools`, verified end-to-end against a real `openclaw` runtime in a profile-isolated install.
- ✅ **0.2.0 — governed store core** (2026-09-03). Graph model runtime with typed nodes/edges (14 predicates), one store three views, subgraph serialization, lineage walks, provenance-carrying writes, governed evolution gate (schema → permission → invariant → conflict), sqlite persistence + audit store (optional peer), public TS entry points (`src/index.ts`, `src/plugin.ts`, `src/sqlite_store.ts`, `pi_plugin/index.ts`).
- ✅ **0.1.0 — scaffolded** (2026-09-03). Founding charter at `docs/plan/claw-graph-charter.md`.

## Installation

### Prerequisites

- **Node.js**: 20 or higher
- **npm**: latest version
- `better-sqlite3` (**optional**): only if you want sqlite persistence — the default memory backend has no native dependency

### Quick Install (from source)

```bash
git clone https://github.com/opensourceclaw/claw-graph.git
cd claw-graph
npm install
npm run build
```

### As an OpenClaw plugin (agents get the 7 graph tools)

**The plugin entry (`openclaw.plugin.json`) points at built output — run `npm run build` first. A bare git clone without a build cannot be loaded.**

```sh
npm pack
openclaw --profile <name> plugins install claw-graph-<version>.tgz \
  --force --accept-capabilities
```

- `activation.onStartup: true` in `openclaw.plugin.json` makes the plugin load at gateway startup —
  no per-run tool registration needed. Verify with `openclaw --profile <name> plugins inspect claw-graph --runtime --json`
  (expect `status: "loaded"` and the 7 `toolNames` listed).
- The manifest also declares `contracts.tools` (exact tool-name contract) and `configSchema`.

### Plugin configuration

| Key | Type | Default | Meaning |
|---|---|---|---|
| `storage` | `"memory" \| "sqlite" \| "json" \| "log"` | `"memory"` | Graph backend. `sqlite` requires the optional peer `better-sqlite3`; `json` is a zero-dependency versioned snapshot (**no longer actively maintained**); `log` is a zero-dependency append-log backend with atomic graph+audit commits (**recommended durable backend**, v0.18) |
| `jsonPath` | `string` | `<workspaceDir>/.claw-graph/graph.json` | Snapshot file for `storage: "json"`. Required if `workspaceDir` is unavailable |
| `logPath` | `string` | `<workspaceDir>/.claw-graph/log/` | Log directory for `storage: "log"` (`graph.log` + `graph.snapshot.json`). Required if `workspaceDir` is unavailable |
| `sqlitePath` | `string` | `<workspaceDir>/.claw-graph/graph.db` | sqlite db file path (`:memory:` supported) |
| `defaultPrincipal` | `string` | `"role:AgentUser"` | Write identity for the governed gate, provenance and audit — never taken from tool parameters |
| `permissionRules` | `array` | `[]` | Extra rules evaluated in front of the built-in allow base (can tighten) |

### Choosing a storage backend (v0.18)

| Your situation | Choose | Why |
|---|---|---|
| Development / tests / throwaway state | `memory` (default) | Zero setup; everything dies on restart |
| Need durability, zero native deps, **audit atomic with the graph** | **`log`** (recommended) | Append-only NDJSON log; graph ops + audit entries share one record and one fsync; O(1) commits independent of graph size |
| Already ship `better-sqlite3`, want SQL-side tooling | `sqlite` | Mature; audit lives in the same db file (two statements — not atomic with the graph tx) |
| Existing `graph.json` on disk | `json` | **No longer actively maintained.** fsync now defaults on (v0.18); migrate to `log` or `sqlite` — `loadGraph(logStore, dumpGraph(jsonStore))` is the one-shot import |

### Tools (contracts)

| Tool | Purpose |
|---|---|
| `graph_write` | governed writes — add/update node, add/update edge; per-op schema/permission/invariant checks, atomic tx, audit log |
| `graph_query_subgraph` | serialize a neighborhood (`center` ± `hops`, optional `view`) to subject/predicate/object triples |
| `graph_lineage_walk` | walk causal lineage (forward/backward) over `derived-from` / `evidenced-by` style predicates |
| `graph_audit_read` | read the audit log (who/action/entity/when), optionally filtered by action/entity |
| `graph_query_multi` | read-only, multi-center: serialize a subgraph **set** around `centers: string[]` (required) — one block per center in query order (hop attribution per center, shared edges kept per block), report-level dedup via `uniqueEdgesTraversed` vs `totalEdgesTraversed`, global `maxTokens` budget |
| `graph_community` | read-only, coarse cluster read: connected components over active edges — archived edges disconnect, directionality irrelevant, isolated nodes are size-1; optional `minimumSize` filter |
| `graph_trace` | evidence trace of one entity: resident provenance + (with `includeAudit`) full write history incl. before/after — `{kind:"node", id}` or `{kind:"edge", from, to, predicate}`; absent targets return `found:false`, never throw |

The graph is exposed through these seven tools only; there is no dump/load surface.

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

### Build artifact ownership (`dist/`)

`main` / `openclaw.extensions` point at `dist/src/*` — **dist is a gitignored build artifact, not source**. Two ownership points keep it in sync:

- **After a source change**: whoever changes runtime behavior runs `npm run build` (tsc) as part of that change. dist is how the change *takes effect* — OpenClaw loads `dist/src/plugin.js`, so a src change without a rebuild leaves the runtime on old code (this exact gap was caught by code-review in v0.18.0: three review signatures passed, but the artifact was never rebuilt).
- **At release**: the release flow rebuilds dist before packaging. Version-bump commits do not include dist — it is untracked.

An `npm run prepare` hook does **not** cover this gap: the failure mode is "source edited without rebuild", not "npm install was skipped".

### As a pi agent plugin (matrix-pi style aggregation hosts)

The `./pi` subpath exposes `graphTools: AgentTool[]` — the same capability surface as the OpenClaw
plugin's seven tools (`graph_write` / `graph_query_subgraph` / `graph_lineage_walk` / `graph_audit_read`
/ `graph_query_multi` / `graph_community` / `graph_trace`), calling the `src` facades directly (no bridge).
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

### Verify Installation

```bash
# Run the test suite
npm test

# Check version
node -p "require('./package.json').version"

# Library smoke check (memory backend, no native deps needed)
node -e "import('@opensourceclaw/claw-graph').then(m => console.log('exports:', Object.keys(m).length))"
```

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

### Role-map import adapter (v0.7)

Devclaw's canonical role map (PERSONA_TO_ROLE / STAGE_TO_ROLE) imports into the graph as
**C2 anchor nodes — the model is untouched** (no new NodeType): personas become `agent`
nodes (`persona:friday` attrs `{name, role}`), roles become `agent` placeholders
(`role:Architect`), stages become `artifact` anchors (`stage:PLAN` kind `"stage"`), and
`has-capability` chains persona → role → stage (a coordination-view query at hops 2 from
`persona:friday` sees the whole chain).

```ts
import { generateRoleMapWrites, roleMapPermissionRules, ROLE_MAP_PRINCIPAL,
         DEVCLAW_ROLE_MAP_SNAPSHOT } from "@opensourceclaw/claw-graph";

const { nodes, edges } = generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT);
// governed import: role-map rules allow-list ROLE_MAP_PRINCIPAL only (default-deny for all others)
const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS, audit);
const g = gate.guarded({ principal: ROLE_MAP_PRINCIPAL }); // "role:graph-gov-adapter" — module constant
for (const n of nodes) g.addNode(n);
for (const e of edges) g.addEdge(e);
g.commit(); // provenance: {actor: ROLE_MAP_PRINCIPAL, action: "import", source: snapshot.version}
```

- **Snapshot refresh path**: `DEVCLAW_ROLE_MAP_SNAPSHOT` hand-mirrors
  `devclaw/src/permissions/role.ts` (source version in the file header). When devclaw's
  `role.ts` changes → refresh the fixture (`src/role_map/devclaw-snapshot.ts`) → run the
  role-map smoke tests (fixture key assertions: 5 personas / 9 stages + value spot-checks).
  The bundled fixture mirrors `v9.0.0-rc.25` (ADR-008); personas currently map to exactly
  one role each (single-element `roles[]` — future multi-role needs a schema change).
- **Re-import is NOT an upsert**: importing the same snapshot onto a graph that already
  holds it is rejected at the gate's conflict stage (`DuplicateWriteError`), leaving the
  first import intact. Refresh semantics = new snapshot → new graph (or document the
  conflict); deletions/sync are out of scope.

### claw-gov gate integration (v0.7)

`govPermissionChecker` plugs any claw-gov-style permission matrix into the write gate as its
permission backend — **structurally, with zero claw-* imports** (`GovMatrixLike` is duck-typed;
a grep-guard test keeps core and devDependencies free of claw-gov, the shape contract is
locked by a local fake-matrix test).

```ts
import { govPermissionChecker } from "@opensourceclaw/claw-graph";

const matrix = new PermissionMatrix().addRule(
  { id: "gov-add-node", role: "ArchitectAgent", resource: "graph:node", action: "add-node", allowed: true }
  // PermissionConfig JSON shape: {id, role, resource, action, allowed} — loadFromConfig works too
);
const gate = new GovernedWriteGate(store, govPermissionChecker(matrix), DEFAULT_INVARIANTS, audit);
```

Mapping: `role:` prefixes are stripped (→ claw-gov AgentRole namespace), subjects reduce to
**type-level resources** (`node:*` → `graph:node`, `edge:*` → `graph:edge`) because the gov
matrix has **no globs** — the matrix acts as a type-level gate (which roles may write which
entity kinds), while fine-grained rules stay with `DefaultPermissionChecker`. The gate takes
a single checker, so the two styles are alternatives, not chained.

**E9 — default principal caveat**: the graph's default write principal is `role:AgentUser`,
which is **not** in the claw-gov AgentRole namespace (ArchitectAgent/CodeAgent/TestAgent/
ProductOwner/Releaser/System). Under the default `roleFor` it exact-matches nothing and is
safely denied. A host using the gov backend should write as a real AgentRole principal
(`role:ArchitectAgent` …) or supply `opts.roleFor` to translate (e.g. devclaw canonical
family: `Architect`/`Coder`…). Note the two lanes stay separate: role-map imports go through
`roleMapPermissionRules` under `ROLE_MAP_PRINCIPAL`; the gov checker is a host-chosen
alternative backend with its own default-deny closure.

### Evidence trace (v0.8)

One entity's **who/when/what** in a single read: `traceEvidence(g, target)` returns the
entity's resident provenance — its **birth certificate** (who created or imported it) — plus,
with `includeAudit`, its full write history (every add and update with before/after images).

```ts
import { traceEvidence, serializeEvidenceText } from "@opensourceclaw/claw-graph";

// structured target — never a colon-joined string (persona:/role:/stage: ids embed colons)
const ev = traceEvidence(store, { node: "task-1" });
ev.found;                                      // false if absent — never throws
ev.reason;                                     // narrative: "no such node in graph" / "no such edge" / ...

const edgeEv = traceEvidence(store, {
  edge: { from: "persona:friday", to: "role:Architect", predicate: "has-capability" },
});
edgeEv.provenance;                             // {actor, action: "import", time, source: "v9.0.0-rc.25"}

// audit history via the runtime's audit store (the gate writes there; inject it when
// constructing the query on the library face):
const full = traceEvidence(store, { edge: { ... } }, { includeAudit: true, audit: auditStore });
full.audit;                                    // seq-ascending entries: adds + updates with before/after
```

- **Division of labor (E5)**: entity provenance is the birth certificate — updates **never
  rewrite it** (an edge update patches only status/confidence; its provenance keeps the
  original importer). "Who last changed this and what changed" lives exclusively in the
  **audit résumé** (`includeAudit`), which grows one entry per update while provenance stands.
- `serializeEvidenceText(input, {maxTokens})` renders a deterministic narrative (created-by
  line + `#seq` audit lines, chars/4 per-line budget, truncated flag); the plugin tool
  (`graph_trace`) wraps both, injecting the runtime audit channel for `includeAudit`.
- Graph query faces gain gated provenance carry: `includeProvenance` on `SubgraphQuery` /
  `SubgraphSetQuery` / `LineageQuery` attaches each triple/lineage edge's source-edge
  provenance. **Default off** — output rows stay byte-identical with the pre-v0.8 shape;
  text rendering is untouched.

### Devclaw run-record import (v0.9 → v0.10)

Real devclaw run records (schema-drifted across historical samples) import into the graph as
**task progressions scoped to one pipeline run** — raw run JSON → tolerant parse → canonical
task-view writes → governed commit. Four schema faces are supported (the first three
below; the v0.10 executor-ledger face is described in the executor-attribution bullet):

| Raw face | Detected by | Imported as |
|---|---|---|
| **substage-chain** | `subStageHistory` transitions | run root + per-substage task nodes, `to depends-on from` chain + head depends-on root |
| **stage-history** | `stageHistory` (incl. `from:""` start) | run root + per-stage task nodes, same chain shape |
| **stage-snapshot** | `stages` object of `{status,...}` | run root + per-stage task nodes, **zero edges** (status only — no invented ordering) |

Anything else carrying a `pipelineId` is tolerated as an unknown face (no graph); a record
missing `pipelineId` is the one hard error (`ok:false`). Degradations (bad transitions,
unconvertible ms-epoch timestamps, missing gate booleans, unknown top-level keys) never throw.

```ts
import { parseDevclawRun, generateRunWrites, runImportPermissionRules,
         RUN_IMPORT_PRINCIPAL, DEVCLAW_RUN_FIXTURES } from "@opensourceclaw/claw-graph";

const parsed = parseDevclawRun(rawRunJson);      // {ok, shape, events, warnings, ...}
if (!parsed.ok) return;                          // missing pipelineId — skip the record
const { nodes, edges } = generateRunWrites(parsed); // provenance {actor, action: "import", time, source}
const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), DEFAULT_INVARIANTS, audit);
const g = gate.guarded({ principal: RUN_IMPORT_PRINCIPAL }); // "role:run-import-adapter" — module constant
for (const n of nodes) g.addNode(n);
for (const e of edges) g.addEdge(e);
g.commit();                                      // single transaction; every write audited
```

- **Scope**: ids are pipeline-run namespaced (`pipeline:<id>` run root / `pipeline:<id>:<name>`
  events) — they can never collide with the role-map `stage:`/`role:`/`persona:` anchors.
  Deterministic render with injectable `time`/`source` for replay and tests.
- **Governed import**: the rules allow-list `RUN_IMPORT_PRINCIPAL` only — every other
  principal is default-deny. Re-import of the same `pipelineId` is rejected as a conflict
  (`DuplicateWriteError`), never upserted; the first import stays intact.
- **Model-honest limits**: `note`/`version`/gate booleans have no `attrs` slot (task schema
  `additionalProperties:false`) and are dropped tolerantly; stage-snapshot imports nodes only.
  Prove: `querySubgraphs view:task` from the run root sees the whole chain; `traceEvidence`
  on any event answers who imported it and from where.
- **Executor attribution (v0.10)**: the `.devclaw` mirror's `subStages` ledger (devclaw v9.8.0
  `SubStageOrchestrator` output — `{stage: {substage: {status, executor?, completedAt?}}}`) is
  a fifth raw face. `executor` rides the canonical event as `RunEvent.executor` and renders as
  one `assigned-to` coordination edge per executor-carrying event, pointing at the persona
  agent node (`persona:<id>`). Personas are resolved through the merged
  `{id → persona + display}` table — `test` maps to `persona:edith`, bridging the devclaw
  executor namespace to the role-map persona namespace. Persona nodes are self-produced by a
  single import (`opts.personaNodes`, default true, attrs `{name}` only — no role: no canonical
  role source lives in a run record); combined repos import role-map first and run-import with
  `personaNodes: false` (edges only) so role-map stays the persona authority — duplicate node
  adds are conflicts, never upserts. An executor outside the table is warned at parse
  (`unsupported executor <v>; coordination edge omitted`) and renders fail-closed: no node,
  no edge.
- **Honest boundary (v0.10)**: `executor` is the **authorized** performer — the permission
  matrix's allowed executor per substage, not a runtime measurement of who actually ran the
  step. devclaw's permissions hard-block non-authorized runs, so the record's executor is the
  rule, not the observed fact; degraded ledger entries without an executor still import as
  events (with a warning) and simply carry no coordination edge.
- **Coordination prove (v0.10)**: with role-map imported first in the same store,
  `querySubgraphs view:"coordination" hops:2` centered on a ledger **event** node (the
  executor-ledger face has no `depends-on` edges, so the run root is isolated — centers sit on
  events) returns the task→persona `assigned-to` edge and the persona→role delegation edge
  (`persona:jarvis has-capability role:Coder`) in one view; `traceEvidence` on the event or
  its assigned-to edge answers who imported it, from where.
- **L1b (outstanding, unchanged)**: commit artifacts and authorization provenance still aren't
  carried by devclaw run records; the evidence-driven gap list lives in
  `docs/design/claw-graph-v0.9-run-field-gap-report.md` and feeds the next devclaw
  record-enhancement iteration, not this adapter. Full-drive `processesDir` imports keep the
  v0.9 substage-chain behavior — the executor-consuming face is the `.devclaw` mirror file
  (the v9.8.0 conditional-mirror output of the main chain).
- **Fixture refresh**: `DEVCLAW_RUN_FIXTURES` embeds raw JSON mirrors of real run records
  (`.devclaw` is overwritten per run — mirrors must be embedded copies). When a source file
  drifts → re-copy the mirror + bump the "mirrored at" note in `src/run_import.ts`.

### Batch ledger import (v0.13)

Many runs, one store, idempotent: `importRunLedger` wraps the frozen single-run
adapter with `run:<tag>:` namespaces, a structural idempotency diff, and a
per-entry failure report. Re-imports are no-ops; a changed file updates exactly
the differing nodes (in place, provenance preserved, history in the audit
trail); unknown-face files are reported `unsupported` with a rawKeys diagnosis
and never block the batch. Cross-run version edges reuse `depends-on`
(new → old, caller-supplied `tagSequence`), so lineage and
`traceRegressionPropagation` traverse run boundaries. `evidence_bundle` /
`locateFirstDivergence` remain namespace-unaware (see ADR-002).

```ts
import { importRunLedger, importRunLedgerFromDir, scanLedgerDir, listLedgerNamespaces,
         InMemoryGraphStore, GovernedWriteGate, DefaultPermissionChecker,
         runImportPermissionRules } from "@opensourceclaw/claw-graph";

const store = new InMemoryGraphStore();
const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()));
const entries = [
  { tag: "v9.0.0-rc.8", pipelineState: rawRunJson },            // tag = namespace segment (no ":")
  { tag: "v9.0.0-rc.9", pipelineState: rawJson2, gateDocs: [{ name: "build-gate-rc9.md" }] },
];
const report = importRunLedger(store, gate, entries, {
  tagSequence: ["v9.0.0-rc.8", "v9.0.0-rc.9"], // caller-declared order, old → new
  dryRun: false,                                // plan-only pre-flight available
});
report.totals;                                  // {imported, unchanged, unsupported, errors, opsIssued, ...}
// re-running the same batch issues zero ops (idempotent); nodes present in the
// store but absent from a re-imported file are reported as `orphans`.
```

### Audit evidence package (v0.11)

One call turns an imported run into a self-describing, cross-checked evidence bundle:

```ts
import { collectPipelineEvidence, serializeEvidenceMarkdown } from "@opensourceclaw/claw-graph";
import { githubHttpAnchors } from "@opensourceclaw/claw-graph"; // REST adapter (node 18+ fetch)

const bundle = await collectPipelineEvidence(store, {
  pipelineId: "devclawRun980",
  audit,                            // gate's AuditStore → graph.auditSeq
  repo: { owner: "opensourceclaw", name: "devclaw" },
  releaseTag: "v9.8.0",             // triggers the GitHub reads
  github: githubHttpAnchors({ owner: "opensourceclaw", repo: "devclaw", token: process.env.GITHUB_TOKEN }),
  raw: devclawRunMirrorJson,        // optional corroboration face
  now: "2026-09-05T03:00:00.000Z",  // deterministic output
});
const { text, truncated } = serializeEvidenceMarkdown(bundle, { maxTokens: 2000 });
```

- **What the bundle answers**: the five evidence roles (design / implement / accept / approve /
  release), each with its registry-closing substage, executor + persona, raw-mirror
  `completedAt` (never synthesized from the graph — E2/E3 honesty), and graph/audit anchors.
  Stage buckets and event order come from a **static registry snapshot** of devclaw v9.8.0
  (27 substages, machine-parsed at tag `90b0b38c`; TEST carries 4 incl. `e2e-scenarios`).
- **crossCheck**: R1 owns the `github-release` event (tag exists on GitHub? completed×404 =
  `mismatch`, pending×404 = ok, adapter unreachable = `missing`); R2 corroborates the graph
  executor against the raw mirror (raw absent = `missing`, never a mismatch); R3 presents the
  tag deref sha, never judges (claw-graph v0.10.0 derefs to `fb3d041` ≠ its release-bump
  commit — reported, not "fixed"). Mismatches render as `!!! MISMATCH !!!`; nothing is ever
  rewritten — the graph is read-only to this package.
- **Integrity**: `contentHash` = sha256 over the canonical JSON minus the hash field itself;
  same store + same `now` → byte-identical bundles and markdown. GitHub 404 means a *determined*
  absence; 5xx/network errors degrade the github face to `unavailable` — the bundle still
  builds from the graph.
- Renderers: `serializeEvidenceMarkdown` (executive summary + full appendix, maxTokens budget)
  and `serializeEvidenceJson` (canonical key order, no budget). Test fixtures embed real
  GitHub response copies (2026-09-05) — the test suite runs zero-network.

## Roles (devclaw inbox protocol)

Friday (Architect/plan-commit) · Jarvis (Code) · Edith (Test) · Karen (Release) · Peter (Owner)

## License

Apache-2.0

## Known limits

- **`storage: "json"` persists the graph only.** The audit trail keeps using the in-memory audit store, so `graph_audit_read` history is lost on restart in that mode. Use `storage: "log"` (atomic graph+audit, zero deps) or `storage: "sqlite"` when durable audit is required.
- **The JSON backend is no longer actively maintained.** Since v0.18.0 it fsyncs its snapshot before the rename by default (`fsync: false` restores the v0.17 behavior — you then accept that a power loss may lose recent commits; the old code comment claiming "Disk is durable" was wrong). Migrate to `log` or `sqlite`.
- The JSON backend writes a whole-file snapshot on every commit (`tmp` + atomic rename). It is sized for the low thousands of nodes; beyond that, prefer `log` or `sqlite`.
- **`storage: "log"` is single-writer.** Two processes on one log directory will corrupt it — no cross-process locking (the "single gateway, single writer" assumption inherited from v0.16).
- **Log backend durability boundary**: every commit fsyncs, so committed writes survive **process crashes**; power loss depends on the OS flush window — no absolute durability claim is made.
- **Startup asymmetry (json vs log)**: a corrupt JSON snapshot is quarantined and the store starts empty; a corrupt or version-mismatched log snapshot **refuses startup** (log `seq` semantics make a partial start unsafe), and mid-log corruption quarantines the file and refuses startup too.
- **`COMPACT_FAIL_LIMIT = 3`**: after 3 consecutive compaction failures the log backend refuses further writes (reads are unaffected; reopening resets the counter). This is an engineering judgment value, not a measured one.
