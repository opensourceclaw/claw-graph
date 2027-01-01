# claw-graph

<div align="center">

**System Graph for Agent**

*Explicit, queryable, governed-evolving graph storage for multi-agent collaboration*

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/Version-0.17.0-blue.svg)](https://github.com/opensourceclaw/claw-graph/releases/tag/v0.17.0)
[![CI](https://github.com/opensourceclaw/claw-graph/actions/workflows/ci.yml/badge.svg)](https://github.com/opensourceclaw/claw-graph/actions/workflows/ci.yml)

</div>

---

## Project Overview

claw-graph is the **system graph** for Agent. It turns the implicit relations of multi-agent
collaboration into **explicit, queryable, traceable, typed-edge, governed-evolving graph
structures** across three coupled views:

| View | Nodes represent | Edges encode |
|---|---|---|
| **Task Organization Graph** | subtasks / intermediate goals / workflows | precedence · data · logic (parallel/branch/depend) |
| **Agent Coordination Graph** | agents · roles · capabilities · tools | assignment · delegation · supervision · verification · reporting · capability access |
| **Runtime State & Lineage Graph** | actual runtime states / artifacts / commits | causal lineage · dependency · provenance → fault localization & recovery |

Conceptually grounded in *Graph Engineering in the Era of LLM Agents* (systems survey), Anthropic's
knowledge-graph cookbook (shared-memory pattern), and Karpathy's agent-DAG lineage (AgentHub).

**Governance stance:** shared-state updates pass a *governed update gate* (schema → permission →
invariant → conflict check) before commit; evolution is evidence-driven, provenance-carrying, and
reversible. The graph is a structured substrate — not a decision-maker.

### Core Features

| Feature | Description |
|---------|-------------|
| **One store, three coupled views** | Task organization, agent coordination, and runtime state/lineage stay consistent in a single typed graph (15 predicates), not three divergent silos |
| **Governed writes only** | Every write passes the gate chain (schema → permission → invariant → conflict check), is atomic, and lands in the audit log (who / action / entity / when). Principals never come from tool parameters |
| **Provenance & evidence trace** | `graph_trace` answers "where did this come from and who wrote it"; lineage walks follow `derived-from` / `evidenced-by` causal chains |
| **Regression propagation** | Cross-run suspect-chain walks with suspicion scoring and evidence-gap criteria, for fault localization across pipeline runs |
| **Audit evidence packages** | Rule-driven cross-checks rendered as self-hashing markdown + canonical JSON bundles, ready for release review |
| **Dual plugin surfaces** | The same 7-tool capability set exposed to OpenClaw agents (TypeBox schemas, startup activation) and pi agent hosts (`graphTools`, zero runtime host dependency) |
| **Pluggable backends** | In-memory by default; sqlite persistence via the optional `better-sqlite3` peer; `json` is a zero-dependency versioned snapshot. No native module required to get started |

### Why claw-graph?

Agent stacks usually keep tasks, assignments, and artifacts in separate places, and the links
between them live only in prompt text. claw-graph makes those links first-class:

- **Structure without a database** — the default backend has no dependencies; sqlite is an optional peer; the json backend needs nothing at all
- **Every write is accountable** — principal, provenance, and an audit trail are part of the write, not an afterthought
- **One graph, three questions** — what depends on what, who is responsible for what, and where did this thing come from
- **Agent-native surfaces** — OpenClaw plugin + pi agent plugin expose the same 7 tools
- **Auditable by construction** — self-hashing evidence bundles, deterministic renderers, reproducible reads

---

## Milestones and Progress

| Version | Date | Theme | Status |
|---------|------|-------|--------|
| v0.17.0 | 2026-12-02 | Zero-dependency JSON file backend | Current |
| v0.16.0 | 2026-11-30 | `reload.turnHandover` + first PR CI workflow | |
| v0.15.0 | 2026-10-20 | `gated-by` predicate + gate-event nodes + pipeline directory import | |
| v0.14.0 | 2026-09-19 | Host-writeback slots (`task.attrs.lifecycle` / `acceptanceCost`) | |
| v0.13.0 | 2026-09-12 | Batch ledger import & multi-run namespaces | |
| v0.12.0 | 2026-09-09 | Regression propagation view | |
| v0.11.0 | 2026-09-05 | Audit evidence package | |
| v0.10.0 | 2026-09-05 | Executor attribution | |
| v0.9.0 | 2026-09-04 | Run-record import | |
| v0.8.0 | 2026-09-04 | Evidence trace | |
| v0.7.0 | 2026-09-04 | Governance bridging (role-map + permission-matrix adapter) | |
| v0.6.0 | 2026-09-04 | Agent tooling (`graph_query_multi` + `graph_community`) | |
| v0.5.0 | 2026-09-03 | Query enhance + evolution lite | |
| v0.4.0 | 2026-09-03 | Pi agent plugin | |
| v0.3.0 | 2026-09-03 | Plugin-first (OpenClaw) | |
| v0.2.0 | 2026-09-03 | Governed store core | |
| v0.1.0 | 2026-09-03 | Scaffolded | |

---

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
| `storage` | `"memory" \| "sqlite" \| "json" \| "log"` | `"memory"` | Graph backend. `sqlite` requires the optional peer `better-sqlite3`; `json` is a zero-dependency versioned snapshot (**no longer actively maintained**); `log` is a zero-dependency append-log backend with atomic graph+audit commits (**recommended durable backend**, v0.19) |
| `jsonPath` | `string` | `<workspaceDir>/.claw-graph/graph.json` | Snapshot file for `storage: "json"`. Required if `workspaceDir` is unavailable |
| `logPath` | `string` | `<workspaceDir>/.claw-graph/log/` | Log directory for `storage: "log"` (`graph.log` + `graph.snapshot.json`). Required if `workspaceDir` is unavailable |
| `sqlitePath` | `string` | `<workspaceDir>/.claw-graph/graph.db` | sqlite db file path (`:memory:` supported) |
| `defaultPrincipal` | `string` | `"role:AgentUser"` | Write identity for the governed gate, provenance and audit — never taken from tool parameters |
| `permissionRules` | `array` | `[]` | Extra rules evaluated in front of the built-in allow base (can tighten) |

### Choosing a storage backend (v0.19)

| Your situation | Choose | Why |
|---|---|---|
| Development / tests / throwaway state | `memory` (default) | Zero setup; everything dies on restart |
| Need durability, zero native deps, **audit atomic with the graph** | **`log`** (recommended) | Append-only NDJSON log; graph ops + audit entries share one record and one fsync; O(1) commits independent of graph size |
| Already ship `better-sqlite3`, want SQL-side tooling | `sqlite` | Mature; audit lives in the same db file (two statements — not atomic with the graph tx) |
| Existing `graph.json` on disk | `json` | **No longer actively maintained.** fsync now defaults on (v0.19); migrate to `log` or `sqlite` — `loadGraph(logStore, dumpGraph(jsonStore))` is the one-shot import |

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
- Runtime artifacts live in `dist/src/` (library) and `dist/openclaw_plugin/` (plugin entry); the pi agent runtime entry lives in `pi_plugin/` (the `./pi` subpath — next section).

### Build artifact ownership (`dist/`)

`main` points at `dist/src/index.js` and `openclaw.extensions` at `dist/openclaw_plugin/index.js` — **dist is a gitignored build artifact, not source**. Two ownership points keep it in sync:

- **After a source change**: whoever changes runtime behavior runs `npm run build` (tsc) as part of that change. dist is how the change *takes effect* — OpenClaw loads `dist/openclaw_plugin/index.js`, so a src change without a rebuild leaves the runtime on old code (this exact gap was caught by code-review: three review signatures passed, but the artifact was never rebuilt).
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

---

## Architecture

```
+----------------------------------------------------------------------------------+
|                                    claw-graph                                    |
|             one typed store · three coupled views · 15 typed predicates           |
+----------------------------------------------------------------------------------+
|                                                                                  |
|    Task Organization        Agent Coordination        Runtime State & Lineage   |
|    ─────────────────        ──────────────────        ───────────────────────   |
|    task nodes               agent · role nodes         artifact nodes             |
|    depends-on               assigned-to               produces                   |
|    parents                  delegates · supervises    derived-from               |
|    parallel-to              verifies · reports-to     evidenced-by               |
|                             has-capability            recovery-frontier          |
|                             can-access                gated-by                   |
|                                                                                  |
+----------------------------------------------------------------------------------+
|  GovernedWriteGate:  schema → permission → invariant → conflict check            |
|                      → atomic commit → audit trail (who / action / entity / when)|
+----------------------------------------------------------------------------------+
|  Backends:  memory (default) · sqlite (optional peer) · json (zero-dependency)    |
+----------------------------------------------------------------------------------+
```

- **Node types**: `task`, `agent`, `artifact` — validated against per-type TypeBox schemas; unknown
  attributes are rejected.
- **Views**: `task`, `coordination`, `state` — a predicate-family facet over one store
  (`VIEWS[view]` = the predicate set of that view).
- **Typed edges**: 15 predicates. `gated-by` (v0.15) is `task → artifact`, state view — the run root
  to its gate artifact.

---

## Usage

### Basic API

```ts
import {
  InMemoryGraphStore, InMemoryAuditStore, GovernedWriteGate, DefaultPermissionChecker,
  DEFAULT_INVARIANTS, serializeSubgraph,
} from "@opensourceclaw/claw-graph";

const store = new InMemoryGraphStore();
const audit = new InMemoryAuditStore();
const rules = [{ id: "allow-agent", principal: "role:AgentUser", subject: "*", action: "*", allowed: true }];
const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(rules), DEFAULT_INVARIANTS, audit);

const g = gate.guarded({ principal: "role:AgentUser" });
g.addNode({ id: "task-a", type: "task", attrs: { name: "task a" },
            provenance: { actor: "role:AgentUser", action: "add", time: new Date().toISOString() } });
g.addNode({ id: "task-b", type: "task", attrs: { name: "task b" },
            provenance: { actor: "role:AgentUser", action: "add", time: new Date().toISOString() } });
g.addEdge({ from: "task-a", to: "task-b", predicate: "depends-on", status: "active",
            provenance: { actor: "role:AgentUser", action: "add", time: new Date().toISOString() } });
g.commit();                                   // atomic tx + audit trail

serializeSubgraph(store, { center: "task-a", hops: 1 }).text;
```

### Queries & evolution (v0.5, library-only)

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

A canonical role map — personas → roles, stages → roles — imports into the graph as
**C2 anchor nodes — the model is untouched** (no new NodeType): personas become `agent`
nodes (`persona:friday` attrs `{name, role}`), roles become `agent` placeholders
(`role:Architect`), stages become `artifact` anchors (`stage:PLAN` kind `"stage"`), and
`has-capability` chains persona → role → stage (a coordination-view query at hops 2 from
`persona:friday` sees the whole chain).

```ts
import { generateRoleMapWrites, roleMapPermissionRules, ROLE_MAP_PRINCIPAL } from "@opensourceclaw/claw-graph";

const { nodes, edges } = generateRoleMapWrites(snapshot); // snapshot: { version, personas[], stageRoles[] }
// governed import: role-map rules allow-list ROLE_MAP_PRINCIPAL only (default-deny for all others)
const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(roleMapPermissionRules()), DEFAULT_INVARIANTS, audit);
const g = gate.guarded({ principal: ROLE_MAP_PRINCIPAL }); // "role:graph-gov-adapter" — module constant
for (const n of nodes) g.addNode(n);
for (const e of edges) g.addEdge(e);
g.commit(); // provenance: {actor: ROLE_MAP_PRINCIPAL, action: "import", source: snapshot.version}
```

- **Snapshot contract**: `RoleMapSnapshot` = `{ version: string; personas: { id, name, roles[] }[]; stageRoles: { stage, role }[] }`.
  A bundled snapshot fixture ships in `src/role_map/` (its `version` is written into
  `provenance.source`); personas currently map to exactly one role each (single-element `roles[]` —
  future multi-role needs a schema change).
- **Re-import is NOT an upsert**: importing the same snapshot onto a graph that already
  holds it is rejected at the gate's conflict stage (`DuplicateWriteError`), leaving the
  first import intact. Refresh semantics = new snapshot → new graph (or document the
  conflict); deletions/sync are out of scope.

### Permission-matrix gate integration (v0.7)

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
(`role:ArchitectAgent` …) or supply `opts.roleFor` to translate (e.g. `Architect` / `Coder` …).
Note the two lanes stay separate: role-map imports go through `roleMapPermissionRules` under
`ROLE_MAP_PRINCIPAL`; the gov checker is a host-chosen alternative backend with its own
default-deny closure.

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

### Run-record import (v0.9 → v0.10)

Pipeline run records (schema-drifted across historical samples) import into the graph as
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
// The tolerant parser, write generator, permission rules and fixture set are exported
// from the package root (src/run_import.ts) — see src/index.ts for exact names.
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
- **Executor attribution (v0.10)**: a `subStages` ledger (per-stage buckets of
  `{status, executor?, completedAt?}`) is a fifth raw face. `executor` rides the canonical
  event as `RunEvent.executor` and renders as one `assigned-to` coordination edge per
  executor-carrying event, pointing at the persona agent node (`persona:<id>`). Personas are
  resolved through a merged `{id → persona + display}` table. Persona nodes are self-produced
  by a single import (`opts.personaNodes`, default true, attrs `{name}` only — no role: no
  canonical role source lives in a run record); combined repos import role-map first and
  run-import with `personaNodes: false` (edges only) so role-map stays the persona authority —
  duplicate node adds are conflicts, never upserts. An executor outside the table is warned at
  parse (`unsupported executor <v>; coordination edge omitted`) and renders fail-closed: no
  node, no edge.
- **Honest boundary (v0.10)**: `executor` is the **authorized** performer — the permission
  matrix's allowed executor per substage, not a runtime measurement of who actually ran the
  step. Degraded ledger entries without an executor still import as events (with a warning)
  and simply carry no coordination edge.
- **Coordination prove (v0.10)**: with role-map imported first in the same store,
  `querySubgraphs view:"coordination" hops:2` centered on a ledger **event** node returns the
  task→persona `assigned-to` edge and the persona→role delegation edge
  (`persona:jarvis has-capability role:Coder`) in one view; `traceEvidence` on the event or
  its assigned-to edge answers who imported it, from where.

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

### Pipeline directory import (v0.15)

A pipeline output directory — `pipeline-state*.json` snapshots plus optional gate documents —
composes into one governed batch import: a directory scanner attributes gate documents to
runs (an explicit caller mapping wins; otherwise exact tag boundaries, so `rc.1` never
swallows `rc.10`), reads structured gate events when present, and hands everything to the
v0.13 batch importer in a single transaction. Attribution is honest: docs without a single
exact tag match are excluded and reported, and a run with no gate docs stays edge-free.

- **`gated-by` predicate (ADR-004)**: `task → artifact`, state view. Direction is
  subject-first (`run root -gated-by-> gate artifact`), matching `assigned-to`;
  `inEdges(gate)` answers "which runs did this gate check?" with no query-engine change.
- **Gate verdict slots on `artifact.attrs`**: optional `gate`, `verdict`
  (`passed|failed|blocked|pending`), `verdictSource` (`structured|markdown-normalized`),
  `checkedAt`. Unknown keys remain rejected; absent means "no reliable verdict", never
  fabricated.
- **Structured gate events v1**: append-only JSONL with
  `schemaVersion/eventId/runId/pipelineId/gate/verdict/actor/timestamp` (optional
  `actorRole`/`evidenceRef`/`decisionRaw`); malformed lines are skipped with warnings and
  never interrupt the batch. Structured events override markdown; an event without a
  matching doc creates a `kind: "gate-event"` node.

### Audit evidence package (v0.11)

One call turns an imported run into a self-describing, cross-checked evidence bundle:

```ts
import { collectPipelineEvidence, serializeEvidenceMarkdown } from "@opensourceclaw/claw-graph";
import { githubHttpAnchors } from "@opensourceclaw/claw-graph"; // REST adapter (node 18+ fetch)

const bundle = await collectPipelineEvidence(store, {
  pipelineId: "pipeline-980",
  audit,                            // gate's AuditStore → graph.auditSeq
  repo: { owner: "opensourceclaw", name: "claw-graph" },
  releaseTag: "v0.17.0",            // triggers the GitHub reads
  github: githubHttpAnchors({ owner: "opensourceclaw", repo: "claw-graph", token: process.env.GITHUB_TOKEN }),
  raw: runMirrorJson,               // optional corroboration face
  now: "2026-09-05T03:00:00.000Z",  // deterministic output
});
const { text, truncated } = serializeEvidenceMarkdown(bundle, { maxTokens: 2000 });
```

- **What the bundle answers**: the five evidence roles (design / implement / accept / approve /
  release), each with its registry-closing substage, executor + persona, raw-mirror
  `completedAt` (never synthesized from the graph — E2/E3 honesty), and graph/audit anchors.
  Stage buckets and event order come from a **static registry snapshot** shipped with the
  package (27 substages; TEST carries 4 incl. `e2e-scenarios`).
- **crossCheck**: R1 owns the `github-release` event (tag exists on GitHub? completed×404 =
  `mismatch`, pending×404 = ok, adapter unreachable = `missing`); R2 corroborates the graph
  executor against the raw mirror (raw absent = `missing`, never a mismatch); R3 presents the
  tag deref sha, never judges. Mismatches render as `!!! MISMATCH !!!`; nothing is ever
  rewritten — the graph is read-only to this package.
- **Integrity**: `contentHash` = sha256 over the canonical JSON minus the hash field itself;
  same store + same `now` → byte-identical bundles and markdown. GitHub 404 means a *determined*
  absence; 5xx/network errors degrade the github face to `unavailable` — the bundle still
  builds from the graph.
- Renderers: `serializeEvidenceMarkdown` (executive summary + full appendix, maxTokens budget)
  and `serializeEvidenceJson` (canonical key order, no budget). Test fixtures embed real
  GitHub response copies — the test suite runs zero-network.

### Regression propagation view (v0.12)

- **`traceRegressionPropagation`** — backward suspect-chain walk from a failing node over
  `depends-on` (extensible to `derived-from`), with injectable evidence-gap criteria,
  suspicion scoring (risk-flavored: higher = more suspicious — never feed quality-score
  consumers without inversion), and snowball caps (`maxDepth` 3 / `maxCandidates` 16 /
  `maxFanOut` 8, `truncated` flag).
- **`locateFirstDivergence`** — caller-supplied reference run; no success judgement is ever
  derived from the graph.
- `EvidenceBundle.regression?` is optional (schemaVersion stays 1): the caller passes the
  query result in — the bundle never runs a query by itself.

---

## Testing

```bash
# Run all tests
npm test

# Type check
npm run typecheck

# Lint
npm run lint

# Build for production
npm run build
```

---

## Contributing

We welcome contributions from the community!

### How to Contribute

1. **Fork** the repository
2. **Create** a feature branch (`git checkout -b feature/amazing-feature`)
3. **Commit** your changes (`git commit -m 'Add amazing feature'`)
4. **Push** to the branch (`git push origin feature/amazing-feature`)
5. **Open** a Pull Request

### Community channels

- **GitHub Issues**: Report bugs and request features
- **Discussions**: Ask questions and share ideas

### Development Setup

```bash
# Clone and setup
git clone https://github.com/opensourceclaw/claw-graph.git
cd claw-graph

# Install dependencies
npm install

# Run development tests
npm test

# Build for production
npm run build
```

---

## License

claw-graph is licensed under the **Apache License 2.0**.

```
Copyright 2026 OpenSourceClaw Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

---

## Support

- **Issue Tracker**: [github.com/opensourceclaw/claw-graph/issues](https://github.com/opensourceclaw/claw-graph/issues)
- **Discussions**: [github.com/opensourceclaw/claw-graph/discussions](https://github.com/opensourceclaw/claw-graph/discussions)

---

## Known limits

- **`storage: "json"` persists the graph only.** The audit trail keeps using the in-memory audit store, so `graph_audit_read` history is lost on restart in that mode. Use `storage: "log"` (atomic graph+audit, zero deps) or `storage: "sqlite"` when durable audit is required.
- **The JSON backend is no longer actively maintained.** Since v0.19.0 it fsyncs its snapshot before the rename by default (`fsync: false` restores the v0.17 behavior — you then accept that a power loss may lose recent commits; the old code comment claiming "Disk is durable" was wrong). Migrate to `log` or `sqlite`.
- The JSON backend writes a whole-file snapshot on every commit (`tmp` + atomic rename). It is sized for the low thousands of nodes; beyond that, prefer `log` or `sqlite`.
- **`storage: "log"` is single-writer.** Two processes on one log directory will corrupt it — no cross-process locking (the "single gateway, single writer" assumption inherited from v0.16).
- **Log backend durability boundary**: every commit fsyncs, so committed writes survive **process crashes**; power loss depends on the OS flush window — no absolute durability claim is made.
- **Startup asymmetry (json vs log)**: a corrupt JSON snapshot is quarantined and the store starts empty; a corrupt or version-mismatched log snapshot **refuses startup** (log `seq` semantics make a partial start unsafe), and mid-log corruption quarantines the file and refuses startup too.
- **`COMPACT_FAIL_LIMIT = 3`**: after 3 consecutive compaction failures the log backend refuses further writes (reads are unaffected; reopening resets the counter). This is an engineering judgment value, not a measured one.

---

<div align="center">

Made with love by the OpenSourceClaw Community

</div>
