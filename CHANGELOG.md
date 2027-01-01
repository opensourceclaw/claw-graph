# Changelog

This repo follows [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) and [Semantic Versioning](https://semver.org/lang/zh-CN/). Release version text lives in `release-notes/<tag>.md` (an English per-version file, used as the GitHub Release body; one file per version, not cumulative).

## [0.19.0] — 2027-01-01

### Added

- **`storage: "log"` — 零依赖追加日志后端（推荐的持久后端）。** `LogGraphStore` 包装 `InMemoryGraphStore`（内存优先 + undo log，与 json 后端同构，设计 §2.1 方案 B），每次提交的事务追加为一条 NDJSON 记录（`<logDir>/graph.log`）；周期快照（`graph.snapshot.json`）+ rename 式压缩（默认每 1000 条）使日志有界。`COMPACT_FAIL_LIMIT = 3`：压缩连续失败 3 次 → 拒绝写入（读不受影响，重开重置；阈值为工程判断值，非实测）。
- **图与审计原子性（L2'）。** `LogAuditStore` 经共享特征标记 `TX_STAGED_AUDIT`（新 leaf 模块 `src/audit-features.ts`）骑乘打开中的事务：图 op 与审计条目共享同一条日志记录与同一次 fsync——同记录进、同记录回滚。`gate.ts` 增加路由分支 + doc comment（信任边界：不带标记的 AuditStore 保持 legacy collect-then-flush 语义，逐字节不变）。`LogAuditStore.append()` 在无打开事务时抛错（fail-closed，不静默丢）；配对契约：`LogAuditStore` 必须与其 `LogGraphStore` 一起构造。
- **崩溃窗口语义**（设计 v0.18 §3，三签评审定稿）：每提交 fsync（进程崩溃安全；断电不声称）；恢复时撕裂尾截断 + warn；日志中部损坏 / 快照 format-version 不匹配 → 隔离 + 拒绝启动；B-1 seq 失败也消费 + 行级 truncate 清理 + 仅清理失败时毒化；C-1a 短写循环（先转 Buffer、`#bytesWritten` 记实际字节）。
- `logPath` 插件配置（默认 `<workspaceDir>/.claw-graph/log/`）；`storage: "log"` 需要 workspaceDir 或显式 logPath（B6 fail-closed）。测试：`tests/log_store.test.ts`（T1–T17 + T4b/T4c）+ `tests/json_store-fsync.test.ts`（C-2a）。

### Fixed

- **JSON 后端默认 fsync（C-2a — 行为变更，安全方向）。** `JsonFileGraphStoreOptions.fsync?: boolean`（默认 `true`）在 rename 前 fsync 快照；`fsync: false` 是显式退出选项，恢复 v0.17 行为并由调用方承担断电风险。旧提交注释声称 "Disk is durable" 而 `persist()` 从未 fsync——那是 bug；设计 v0.18 §2.3 完整记录裁定翻转链（Vision C-2 反对 + Jarvis 撤销原裁定）。**JSON 后端不再主动维护**，需要持久性请用 `log` 或 `sqlite`。

### Known limits

- `log` 后端：单写者（无跨进程锁）；断电级持久不声称（仅进程崩溃安全）；快照损坏/版本不匹配与日志中部损坏拒绝启动（与 json 的「隔离后空启动」不对称，README 已说明）。
- 既有 JSON 限制不变（仅持久图、全量快照规模上限）。

## [0.18.0] — 2026-12-31

### Changed

- **Plugin layout unified to `openclaw_plugin/`.** The OpenClaw plugin source and manifest now live under `openclaw_plugin/`, matching the claw family convention; update local `load.paths` that pointed at the old location.

### Fixed

- **Dependency security baseline refreshed.** vitest 4.1.12 and openclaw 2026.9.2 adopted; `tar` override expressed as caret `^8.2.3` and Dependabot weekly updates enabled, clearing the open tar advisories on the dev tree.
- **Release tooling resolves notes from `release-notes/<tag>.md`.** The notes-first guard now reads the canonical per-version file instead of the removed `docs/` path.

### Added

- **Dependabot configuration.** Weekly npm updates with a PR cap of 5.

### Documentation

- README aligned with the family structure; remaining Chinese markdown translated to English; per-version release notes backfilled for all 2026-11-17+ releases.

## [0.17.0] — 2026-12-02

### Added

- **`storage: "json"` — zero-dependency file backend.** New `JsonFileGraphStore` wraps `InMemoryGraphStore` and persists a versioned snapshot (`{format:"claw-graph-json", version:1, nodes, edges}`) at `<workspaceDir>/.claw-graph/graph.json` (overridable via `jsonPath`). No third-party storage dependency, no native build step.
- **Commit ordering makes disk the gate.** `commit()` writes `tmp` → `rename` → then `inner.commit()`. A failed write rolls the transaction back and throws, so memory can never claim a write the disk did not keep.
- **Corrupt/future snapshots are quarantined, not overwritten.** An unreadable file, unknown `format`, or unsupported `version` is moved to `<path>.corrupt-<timestamp>`, reported through the plugin logger, and the store starts empty.

### Fixed

- **`storage` parsing no longer silently degrades.** The previous ternary (`sqlite ? sqlite : memory`) turned any other value — including `"json"` — into `memory`, i.e. a durability request that silently lost data on restart. Storage is now an explicit allow-list.

### Known limits

- The JSON backend persists the **graph only**; the audit store remains in-memory in that mode (use `sqlite` when durable audit is required).
- Whole-file snapshot per commit: sized for the low thousands of nodes.

## [0.16.0] — 2026-11-30

### Added

- `reload.turnHandover` — manifest opts into OpenClaw 2026.11.5 reload handover (#3).
- First PR CI workflow (build + test, Node 24, actions v7), aligned with the rest of the family repos (#3).

## [0.14.0] — 2026-09-19

### Added

v0.14 is the host write-back field slot release (purely additive: two optional carrier slots on `task.attrs` — schema closure preserved, zero changes to the permission surface, zero modifications to existing tests, byte-level regression lock on the old corpus). It reserves carrier slots for the devclaw host write-back surface (`recordErrorPatternHit` lifecycle stats) and run-level acceptanceCost, wiring up the upstream dependencies of the rc.3 write-back evidence and claw-rsi rc.2 Evidence Interop. Design authority: `docs/design/v0.14-detailed-design.md` (APPROVED, all 5 rulings adopted); decision record: `docs/adr/adr-003-host-writeback-slots.md`.

- **`task.attrs.lifecycle` (optional)**: shape matches claw-mem 7.8.0 `CardLifecycleStats` verbatim — `stableRuns?: number` / `backwardRetention?: number` / `pathAttribution?: string` (non-negative, no null, absent means the key is absent).
- **`task.attrs.acceptanceCost` (optional)**: shape matches the devclaw rc.3 ledger surface verbatim — `tokens?: number | null` / `wallClockMs?: number | null` (null = explicit "no source", never 0).
- **Tolerant parse-on-read (`parseDevclawRun`)**: the two top-level keys `lifecycle` / `acceptanceCost` on run records are read uniformly across all four recognized faces (unknown faces exit early without reading); field-level filtering + warning — bad fields dropped, good fields kept (holds even when good and bad coexist in the same block); a non-object block (including null) is dropped wholesale; empty blocks are kept; parse only emits schema-compliant values, malformed slots never enter the write path.
- **Landing site and write path**: the run root task node (fixed key order `{name, status?, lifecycle?, acceptanceCost?}`; event nodes do not carry it); zero diff on the permission surface — the existing `run-import-add` / `run-import-update` rules already cover it (the rejection surface is not loosened, locked by tests).
- **Shape-source cross-check (measured during design)**: two literals in rc.1 §5 corrected against the actual shapes in both repos — `backwardRetention` string→**number** (a count); cost fields gain **null** (`number | null`).

### Notes

- graph does not interpret slot semantics (continuation of the ADR-002 principle): it does not judge run success/failure, quality, or cost reasonableness — interpretation belongs to the host (devclaw / claw-rsi); `cost` being null and `lifecycle` being absent are **two separate conventions carried faithfully without normalization**.
- lifecycle has no run-record producer yet (the claw-mem channel is authoritative) — the slot is reserved capacity; wiring up the producer and locking the devclaw fixture = a follow-up task brief in that repo.
- Backward compatibility: byte-level regression against old dumps / old corpora (including the equivalent surface of the v0.13 acceptance corpus) (`tests/golden/ledger-fixtures-dump.json`, captured before the change).
- `attrsEqual` implementation-time erratum: nested slots invalidate the design §1.2 premise "shallow equality = deep equality" → switched to `isDeepStrictEqual` deep comparison (zero behavior change for existing primitive-typed data; details in the implementation receipt, pending code-review ratification).

## [0.13.0] — 2026-09-12

### Added

v0.13 is the batch ledger import release (multi-run namespaces + idempotent re-import + transparent failure list): it turns devclaw corpora (per-version pipeline-state snapshots) into graph assets in a batched, namespace-isolated, idempotent way. Design authority: `docs/design/v0.13-detailed-design.md` (APPROVED, all 7 rulings adopted, `docs/design-review-v013.md`); decision record: `docs/adr/adr-002-ledger-batch-import-namespace.md`. Purely additive — zero changes to run_import parse/render (the v0.9 frozen surface), zero modifications to existing tests (the only additive touchpoint: `runImportPermissionRules()` gains an update-node allow rule).

- **`importRunLedger(store, gate, entries, opts)`** (new module `src/ledger_import.ts`): imports multiple runs into the graph at once; per-entry report (status / counts / warnings / errors / rawKeys / orphans / contentHash); parse failures, unknown faces, illegal tags, duplicate (tag, pipelineId) within a batch, and node type conflicts never block the whole batch; the write phase is a single atomic transaction batch (all foreseeable errors surfaced up front in the plan phase; any exception in the write phase rolls back the entire batch). `dryRun` is pure planning with zero side effects.
- **Multi-run namespaces**: `namespaceRunWrites` is a pure rewrite pass after rendering — a `run:<tag>:` prefix is added to `pipeline:*` node ids and edge endpoints; `persona:*` stays global (agent identity is not run data); attrs untouched; returns new objects. The tag is declared by the caller (`:` forbidden); same-named events/documents coexist isolated across runs.
- **Cross-run version edges = reuse of `depends-on`** (ruling #2, option B): caller-supplied `tagSequence` (old→new) + nearest importable predecessor chain (bridging missing tags + note); `run:<new> depends-on run:<old>`; `traceRegressionPropagation`'s default predicate reaches across runs directly — closing the cross-run propagation data gap recorded in v0.12 §3.6.
- **Idempotency**: deterministic ids + structural comparison (missing → add / same attrs → skip / differing attrs → in-place `update-node` (provenance keeps its original value, change history in audit before/after) / differing type → entry error); archived edges are not revived; no deletions — present in graph but absent from source → orphans report. `contentHash` (sha256, graph-visible projection, excluding provenance/time) is a report-level fingerprint; it is not stored in the graph and takes no part in decisions.
- **`scanLedgerDir` / `importRunLedgerFromDir` / `listLedgerNamespaces`**: directory scanning (`pipeline-state*.json`, tag = version field ?? derived from filename), a directory convenience entry point, and a read-only namespace catalog (per-run node count + run root).
- **gate document nodes (nodes-only, ruling #6)**: `kind:"gate-doc"` artifact nodes, namespaced ids, provenance carrying the caller's ref; the registry has no task↔artifact predicate, so no connections are invented.
- **Real-repo smoke**: `scripts/ledger-smoke.mjs` (read-only over devclaw `.devclaw/` and `~/.openclaw/processes/`, zero writes) — full import of 30 files / 16 runs, zero writes on re-import, four end-to-end queries (cross-run lineage / cross-run regression propagation with the default predicate / a single large connected component / namespace sizes).

### Notes

- Files with an unknown face (legacy schema) are judged `unsupported`: no placeholder run root is emitted (ruling #7, honest-empty semantics), and rawKeys diagnostics remain transparently visible in the report — in practice 14 of the 30 files fall here (the detector set is frozen; the recovery surface is listed in design appendix A and left as a separate project).
- `evidence_bundle` / `locateFirstDivergence` are namespace-unaware (they construct `pipeline:<id>` prefixes) and are not reworked in this release (ruling #4, frozen surface) — see the ADR-002 appendix for the boundary declaration.

## [0.12.0] — 2026-09-09

### Added

v0.12 is the error-chain traceback query release (SWE-Milestone §5.5 mechanism + HarnessEvolve reference-trajectory comparison, citing mechanisms rather than hard numbers): regression propagation view "suspicious-chain backward walk + injectable suspicion criteria + first-divergence location + evidence bundle inclusion". Purely additive—zero changes to existing run_import / queryLineage / evidence_bundle semantics, zero modifications to existing tests, schemaVersion stays 1 (zero breakage for v0.11 evidence bundle consumers).

- **`traceRegressionPropagation(g, opts)`** (new module `src/regression.ts`): backward walk from the failing node along `depends-on` (injectable extension `derived-from`), running suspicion criteria layer by layer and sorting by suspicionScore; the four default criteria are all evidence-absence types (no_evidence_anchor / completed_upstream / status_missing / executor_unassigned), the whole set injectable; anti-snowball maxDepth 3 / maxCandidates 16 / maxFanOut 8 (truncated flag); graceful degradation on missing resources without throwing (start-not-found / no-edges / candidate-cap), an `assigned-to` predicate mistakenly passed in throws RangeError (ruling #2 foolproofing). **R3 semantic direction**: suspicionScore is a risk score (high = more suspicious), do not invert it or feed it straight into quality-score consumers—hard warnings in the JSDoc of both export surfaces + source-lock tests.
- **`locateFirstDivergence(g, opts)`** (HarnessEvolve first-divergence mode): the caller supplies the reference run (parameter name referenceRunId—the graph never judges success); substage trailing segments are aligned by the definition order of the 27-item registry (registered names unique to the reference land at their own positions, unregistered names go trailing—ruling #3); three kinds of structural difference verdicts node-missing / status-differ / upstream-differ (upstream sets compared after trailing-segment normalization); isomorphic runs honestly return root: null.
- **claw-rl single-hop equivalence compatibility (hard requirement)**: under single-hop + rl predicates, nodes/edges equal `queryLineage` item by item, and `AttributionRecord` fields are derivable (locked by equivalence tests)—upgrading rl to multi-hop attribution causes no API breakage.
- **`EvidenceBundle.regression?`** (optional additive, schemaVersion stays 1): the caller passes in the query result (ruling #4—the bundle never runs queries itself); when the field is absent, the bundle shape and contentHash path are exactly identical to v0.11.

## [0.11.0] — 2026-09-05

### Added

v0.11 is the Audit Evidence Package consumption release: audit evidence packages for the run closed loop "graph aggregation (gather) + dual-source cross-checking (crossCheck R1/R2/R3) + self-describing contentHash + two-layer rendering"—compliance integrators (banking/government pipelines) get verifiable evidence with a single call. Purely additive—zero changes to store/gate/query/import paths, zero new core dependencies (fetch = node 18+ global), zero new export subpaths, the plugin's 7-tool surface untouched.

- **T2 graph-side aggregation + registry snapshot** (`src/evidence_bundle.ts`): 27-item snapshot (source-code verification corrects the review erratum of 26 items—TEST has 4 including e2e-scenarios, Peter's ruling 2026-09-05, see the receipt); `gatherRunEvidence` prefix filtering + registry definition order (never insertion order) + persona→executor reverse lookup (test≡edith) + importedAt=provenance.time / auditSeq=first add-node (graceful degradation when audit injection is missing). E2/E3 honest boundary: completedAt is never synthesized from the graph
- **T3 GitHub anchor adapter** (`src/github_anchors.ts`): `GithubAnchors` injection seam + `githubHttpAnchors` (fetch implementation); 404→undefined (definite absence) vs 5xx/network/unparseable→`GithubUnavailableError`; F2 real response copies (measured via gh api on 2026-09-05) fed to an injected fake with zero network; E5 deviation measured values locked (devclaw v9.8.0→90b0b38c, claw-graph v0.10.0→fb3d041)
- **T4 bundle assembly + crossCheck + contentHash**: `collectPipelineEvidence(store, opts)` aggregates graph + raw mirror corroboration + GitHub anchors; R1 release existence (checking the github-release event itself: completed×404=mismatch, pending×404=ok, adapter unreachable=missing and **not promoted by an R2 ok**), R2 executor dual-source comparison (raw missing=missing, never judged mismatch), R3 tag deref presented without judgment (E5 deviations reported faithfully); anchors attached only to github-release/npm-publish; `contentHash` = sha256(canonical JSON with its own field removed); `opts.now` determinism
- **T5 rendering** (`src/evidence_render.ts`): two-layer markdown (executive summary five-question table + full anchor appendix); conspicuous `!!! MISMATCH !!!` markers (same marker in summary and appendix + named in the summary, nothing hidden on the first screen); maxTokens chars/4 budget + truncated flag (serializeEvidenceText convention); `serializeEvidenceJson` canonical key order with no budget; F1+F2 ok-chain golden locked byte for byte (five questions matched against real anchors)
- README v0.11 section; design doc errata corrections (registry 26→27 items including e2e-scenarios, TEST 3→4, remaining 18→20 without role)

Version 0.11.0 in four places (package.json / openclaw.plugin.json / the two plugin entry headers); release notes compare v0.10.0...v0.11.0.

## [0.10.0] — 2026-09-05

### Added

v0.10 is the executor-consumption release (closing out the L1 chain): the `subStages` executor ledger of devclaw v9.8.0's `.devclaw` mirror lands in the graph — task↔persona `assigned-to` coordination edges which, once composed with role-map, make the full delegation chain visible in one hop. Purely additive — the byte-for-byte output regression locks on all four faces of v0.9 run-import are retained, store/gate/query semantics unchanged, zero new core dependencies, zero new export subpaths.

- **parse layer extension** (detector type 5, inserted after subStageHistory and before stages)
  - `subStages` object (per-stage bucket × per-substage `{status, executor?, completedAt?}`) → **executor-ledger** face; files where both keys coexist still classify as substage-chain (v0.9 compatibility regression lock), mirror face (stageHistory+subStages) → executor-ledger
  - bucket entry label → one event, event order = definition order (bucket order + entry order); `RunEvent` gains `executor?: string`; completedAt→ISO-8601 `at`; missing executor → event still created + warning; non-string executor / bad completedAt degrade leniently; non-object buckets/entries dropped + warning
  - fixtures F1 `executorLedger` (full mirror shape + all executors) / F2 `executorLedgerDegraded` (same face, missing executor), header-comment source = devclaw v9.8.0 output semantics + mirror date
- **rendering extension**
  - executor/display-name merged into a single table `{id → {persona, display}}` (review minor #1, zero drift between two tables): friday/jarvis/**test→edith**/karen/peter — the test endpoint bridges the devclaw executor namespace to the role-map persona namespace
  - executor-ledger face has zero chain edges (a snapshot produces no history chain); each executor event → one `assigned-to` edge (task→persona); persona agent nodes are created automatically, attrs only `{name}` (run records carry no authoritative role — canonical roles belong to role-map composition)
  - `opts.personaNodes?: boolean` (default true); false = edges only — composing repo imports role-map first + run-import opts out (duplicate add = conflict, not upsert; the later producer yields); unknown executor → parse warning + render fail-closed
- **prove (fully reusing the E9 read-only surface)**
  - coordination hops2 narrative lock: role-map imported first and composed in the same repo, center taken as an **event node** (execution note: the executor-ledger face has no depends-on, so the run root is isolated; the center sits on an event) → `assigned-to` + `has-capability` role delegation chain in the same view; `traceEvidence` answers both import provenance and principal for events/edges alike; audit records all writes in a single tx
- README run-record section v0.10 increment, including the honest boundary "executor = authorized executor (permission-matrix rule), not a runtime measurement" (review minor #3); L1b gap list updated (commit artifacts / authorization provenance still unfilled, ownership on the devclaw side unchanged)

Version 0.10.0 in four places (package.json / openclaw.plugin.json / the two plugin entry headers); release notes compare v0.9.0...v0.10.0.

## [0.9.0] — 2026-09-04

### Added

v0.9 is the devclaw run-import release: real devclaw run records land in the task progression chain via **lenient parsing + fixed-shape rendering + governed import**. Purely additive — model registry/storage/gate/query semantics/the dual-plugin 7-tool surface unchanged, no new core dependencies; the prove surface fully reuses existing APIs (querySubgraphs/traceEvidence/audit), zero new narrative APIs.

- **parse layer** (new `src/run_import.ts`, index umbrella export)
  - `parseDevclawRun(raw)`: closed set of four detector types — subStageHistory→substage-chain / stages object{status}→stage-snapshot / stageHistory (including the from:"" start point)→stage-history / has pipelineId but no recognizable face→unknown (leniently skipped); missing pipelineId = the only hard error (ok:false, skip that record)
  - lenient degradation without throwing: bad from/to skips the entry + warning, missing/unconvertible ms-epoch → at omitted (ISO-8601 on success), gate booleans/unknown top-level keys silently ignored, from:"" creates no empty-string node; chain order = from sequence order (never time-sorted)
  - `DEVCLAW_RUN_FIXTURES` three types with **embedded raw JSON copies** (E2 overwrite-style drift evidence — .devclaw overwrites on every run, so the mirror must be embedded; header comments give source path + mirror date)
- **rendering + write gate**
  - `generateRunWrites(parsed)` pure function: run root `pipeline:<id>` + events `pipeline:<id>:<name>` (all task type, no collision with the role-map stage: namespace); chain types `to depends-on from` + chain head depends-on run root; **stage-snapshot has zero edges** (a status snapshot fakes no ordering, explicitly asserted in tests); provenance{actor, action:"import", time (injectable), source}; deterministic ordering
  - `RUN_IMPORT_PRINCIPAL` = role:run-import-adapter + a single whitelisted rule; **default-deny** (other principals denied on the same ops, locked by tests); re-importing the same pipelineId → conflict rejection (not upsert), the first import fully preserved
  - note/gate booleans/version do not enter attrs (E8 task schema additionalProperties:false leaves no slot) — leniently discarded, gaps go to the gap report
- **prove + gaps** (design D5)
  - demonstrative narrative test locks: e2e-full exact enumeration of 13 events + 12 chain edges + run root; hops 1/2/3/20 progressively outward from the run root; traceEvidence narrative-line lock on the D5 demo shape
  - `docs/design/claw-graph-v0.9-run-field-gap-report.md`: measurement-driven basis for L1b decisions — executor/codeAgent attribution, note/reason slots, commit-artifact, authorization, snapshots overwriting history (sidecar/accumulation)
- **quality baseline**: 258 tests / 21 files all green (vitest 4 + tsc clean, baseline 225 + 33 new); version in four places 0.8.0→0.9.0; new files include the RunParseResult optional runStatus implementation supplement (see receipt)

## [0.8.0] — 2026-09-04

### Added

v0.8 is the evidence-trace release: a single-entity **evidence query primitive** (`traceEvidence`: entity provenance + optional full audit history, who/when/what answered in one call) + **gated provenance carriage** on the graph query surface (optional key on Triple/LineageEdge, off by default) + the `graph_trace` tool (openclaw + pi both go 6→7 tools). Purely additive — default output is byte-for-byte identical to v0.7 (zero change to text rendering), zero changes to NODE_TYPES/NodeTypeSchemas/PREDICATE_DEFS/provenance semantics/the audit channel, no new core dependencies.

- **evidence library primitive** (new `src/evidence.ts`, index umbrella export)
  - `traceEvidence(g, target, opts?)`: structured target (`{node:id}` / `{edge:{from,to,predicate}}` — no colon-joined single-string reverse parsing; persona:/role:/stage: ids embed colons, ambiguity empirically demonstrated); returns `EntityEvidence{target(subjectOf display string), kind, found, provenance?, entity?, audit?, text, truncated}`; pure read, zero writes, **found:false does not throw** (nonexistent node / no such edge / dangling edge endpoint / unregistered predicate each get their own reason narrative)
  - **E5 division of labor locked down empirically**: entity provenance = birth certificate (update does not rewrite it — store txUpdate only patches attrs/status, current semantics now documented); audit = track record (includeAudit → precise `readAudit({entity})` read, seq ascending, including update before/after images). The audit channel is injected via `TraceOptions.audit` (GraphStore holds no audit reference)
  - `serializeEvidenceText` as a standalone pure function: deterministic line order (entity created-by line → audit lines by seq), maxTokens chars/4 line-by-line truncation + truncated (same approach as renderLines); English narrative (family convention for LLM/downstream surfaces)
- **Gated provenance carriage** (`src/query.ts` + `src/lineage.ts`)
  - `SubgraphQuery`/`SubgraphSetQuery`/`LineageQuery` gain `includeProvenance?: boolean` (**default false**); when true each Triple/LineageEdge carries `provenance?:` = the source Edge's provenance verbatim — the source Edge is already in hand at the filterTriples map site, zero extra traversal; when false the output is **key-for-key identical** to v0.7 (named toEqual assertion surface, zero breakage empirically verified)
  - `renderLines` untouched: provenance does not enter the narrative lines, text/budget/ordering semantics byte-for-byte identical to v0.7
- **Tool surface graph_trace** (`src/plugin.ts` + `pi_plugin/index.ts`, openclaw 6→7 + pi graphTools 6→7, appended at the tail)
  - Parameters narrowed via TypeBox Union on the `kind` Literal: `{kind:"node",id}` / `{kind:"edge",from,to,predicate}` + `includeAudit?/auditLimit?/maxTokens?` → wraps traceEvidence (runtime audit injection)
  - kind=edge predicate goes through isEdgePredicate validation, invalid → `{error}` (family tool shape); manifest contracts.tools 6→7 + register log (7 tools); pi schema dual JSON.stringify equality assertion
  - Read-only hard requirement: full-graph snapshot identity before and after graph_trace execute + zero audit growth (pi singleton shared across `it`s, relative counts)
- **Quality baseline**: 225 tests / 19 files all green (vitest 4 + tsc clean, baseline 190 + 35 new); version bumped 0.7.0→0.8.0 in four places

## [0.7.0] — 2026-09-04

### Added

v0.7 is the governance integration release: devclaw canonical role-map **export adapter** (managed import of roles → graph anchors) + claw-gov permission matrix **structural adapter** (pluggable injection of the gate permission backend). Purely additive — the dual-plugin 6-tool surface, NODE_TYPES/NodeTypeSchemas/PREDICATE_DEFS/published library APIs are **unchanged**, no new dependencies; the two authorization paths, role-map import and the gov backend, each have closed-loop default-deny tests.

- **role-map adapter** (new `src/role_map/role-map.ts` + `devclaw-snapshot.ts`, index umbrella export)
  - `RoleMapSnapshot` contract (D2): `personas` (hand-mirror of devclaw PERSONA_TO_ROLE, all 5 personas single-element) + `stageRoles` (STAGE_TO_ROLE, 9 stages) + `version` (reference to the devclaw source version, written to `provenance.source`)
  - `DEVCLAW_ROLE_MAP_SNAPSHOT` fixture (v9.0.0-rc.25, ADR-008): hand-mirrored + header comments cross-referencing devclaw role.ts; drift defense = fixture + smoke key assertions (5/9/value spot-checks friday→Architect, PLAN→Architect, RELEASE→Releaser) + README refresh path
  - `generateRoleMapWrites(snapshot, {time?})`: **C2 anchor graph, zero NODE_TYPES changes**—persona → agent (`persona:friday` attrs{name, role}), role anchor → agent (`role:Architect`), stage anchor → artifact (`stage:PLAN` kind:"stage"); has-capability chains persona→role + role→stage; fully deterministic ordering; provenance{actor: ROLE_MAP_PRINCIPAL, action:"import", source: version}
  - `ROLE_MAP_PRINCIPAL = "role:graph-gov-adapter"` module constant (never taken from params/snapshot) + `roleMapPermissionRules()` single whitelist entry (subject"*" action"add-*") → imports go through the existing GovernedWriteGate end to end (zero additions to schema/permission/conflict/audit); other principals rejected for the same ops; re-importing the same snapshot = DuplicateWriteError → **conflict rejection (not upsert)**, rollback keeps the first import intact
  - **Query reachability (goal 3)**: coordination view hops2 yields one chain friday→Architect→stage anchor—demonstrated on both sides, library-side serializeSubgraph/querySubgraphs + tool-side `graph_query_subgraph`; read-only regression "dumpGraph identical before and after query + zero new audit entries"
- **gov adapter** (new `src/gov_adapter.ts`, index umbrella export)
  - `govPermissionChecker(matrix: GovMatrixLike, opts?) → PermissionChecker`: structural injection reusing the gate's injection point; `GovMatrixLike` duck-typed (**zero claw-gov imports**)—grep guard test locks src/** free of package-name import literals + package.json dependencies/devDependencies free of claw-gov; fake matrix implemented locally (same shape) to lock the contract, **not added as a devDep**
  - `roleFor` strips the `role:` prefix by default (role:ArchitectAgent → straight through into the AgentRole space); **unknown principal (role:AgentUser etc., not an AgentRole) → matrix exact-match misses → default deny** (explicit fail-safe test)
  - `resourceFor` defaults to type-level reduction: `node:*`→`graph:node`, `edge:*`→`graph:edge` (gov matrix has no glob → the matrix governs the type-level master gate, fine granularity left to DefaultPermissionChecker); action passes GraphAction's 4 values straight through; `{allowed, reason}` passed through; matrix configuration lives on the host side (composition example + E9 notes in README)
- **Quality baseline**: 190 tests / 18 files all green (vitest 4 + tsc clean); new index umbrella exports verified consistent with post-build dist; version bumped 0.6.0→0.7.0 in four places

## [0.6.0] — 2026-09-04

### Added

v0.6 is the agent-tooling release: v0.5's library query capabilities (`querySubgraphs` multi-center / `findCommunities`) are formally delivered to the **openclaw + pi dual-plugin agent tool surface**—two read-only tools. Purely additive (zero changes to the v0.5 library API and the existing 4 tools on both surfaces), no new dependencies, read-only surface (library functions reused as pure reads, structurally no write path).

- **openclaw plugin surface 4→6 tools** (`src/plugin.ts`, appended at the tail after the existing 4 tools)
  - `graph_query_multi` (wraps `querySubgraphs`): `centers: string[]` **required** (TypeBox Array, query order = output block order, duplicates deduped keeping first occurrence position) + `hops?/predicates?/view?/maxTokens?/includeArchived?` passed through → `{subgraphs:[{center,triples,text,truncated,edgesTraversed}], truncated, uniqueEdgesTraversed, totalEdgesTraversed}` (shared edges retained per block + report-layer union/Σ dedup metrics; text rendered under a global budget)
  - `graph_community` (wraps `findCommunities`): `minimumSize?` → `{communities:[{id,nodes,edgeCount,size}]}` (coarse read of active connected components: archived disconnected, direction irrelevant, isolated = size-1)
  - manifest `contracts.tools` 4→6 + description synced; register log shows 6 tools
- **pi plugin surface graphTools 4→6** (`pi_plugin/index.ts`): the same 2 tools mirrored per declaration (schema duplicated + comments cross-referencing the updated 6-tool surface); both tools' execute goes through the pi module singleton runtime; header comment version 0.4.0 leftover **corrected to 0.6.0** (caused by v0.5 being a pure library increment that never touched the pi file)
- **Read-only hard-item evidence** (plugin-smoke on both sides): read-only tools "full data-surface snapshot identical before and after execute + zero new audit entries"; also includes 6-tool roster assertions + JSON equality of schemas on both sides (guards against mirror drift)
- **Quality baseline**: 148 tests / 14 files all green (vitest 4 + tsc clean)

## [0.5.0] — 2026-09-03

### Added

v0.5 is self-contained query enhancement + a lightweight evolution layer: multi-center subgraph queries, connected-component coarse reads, governed evolution propositions (separate channel, structurally never auto-applied). Purely additive — zero changes to both plugin surfaces and all previously released library APIs, no new dependencies.

- **multi-center queries** (`src/query.ts`, v0.5 increment)
  - `querySubgraphs(store, {centers, hops?, predicates?, view?, maxTokens?, includeArchived?})` → `SubgraphSetResult`: independent undirected BFS per center (hops attributed to each center), one `PerCenterSubgraph{center, triples, text, truncated, edgesTraversed}` per center
  - Shared edges across centers are **retained** (context attribution for multi-entity queries) — dedup happens at the reporting layer: `uniqueEdgesTraversed` (edgeKey union) vs `totalEdgesTraversed` (Σ), difference = redundancy measure
  - token budget = global concatenated truncation (block order = centers input order; blocks render against one shared char budget, not evenly split)
  - Internal pipeline (BFS/candidate collection/filtering/rendering) extracted as shared code; `serializeSubgraph` behavior unchanged
- **Connected-component coarse read** (new `src/community.ts`)
  - `findCommunities(store, {minimumSize?})` → `GraphCommunity{id, nodes, edgeCount, size}[]`: union-find (native, O(V+E α)) over **active** edges, undirected (direction irrelevant — symmetric/inverse do not materialize reverse edges); archived edges break connectivity
  - Isolated node = size-1 component (minimumSize filtering left to the caller); deterministic ordering (components by smallest node id); explicit connected-component coarse read, not graph-DB community detection
- **Lightweight evolution propositions** (new `src/evolution.ts`)
  - `EvolutionStore` separate channel: `propose` → open; `accept`/`reject` → terminal state (irreversible); `get`/`list(status?/principal?/from?/to?/limit?)`; full lifecycle goes through the `history` accountability chain (proposed/accepted/rejected × principal × time, principal required explicitly)
  - Three states, no pending; no reopen (resubmit a new prop); propositions do not enter graph primary data/dump and do not pass the graph gate (not graph writes)
  - **Structurally never auto-applied**: no apply method + `proposedEdits` is descriptive text (no executable ops structure); adoption = an external reader reads accepted proposals and executes them itself via the governed write gate — upholding the charter's "no autonomous evolution"
  - `SqliteEvolutionStore` persistent twin: shares the graph db handle, `propositions` table created IF NOT EXISTS without bumping user_version (in-place upgrade of a v0.4 db, no migration)
- **exports increment** (`src/index.ts`): querySubgraphs/findCommunities/EvolutionStore both implementations + all types
- **Quality baseline**: 143 tests / 14 files all green (vitest 4 + tsc clean); hard requirement empirically verified for the full evolution lifecycle: "dumpGraph identity + zero new graph audit entries"

## [0.4.0] — 2026-09-03

### Added

v0.4 turns the pi agent plugin surface from a placeholder stub into a real implementation: `graphTools: AgentTool[4]` (the `<name>Tools` family contract), capabilities aligned with the openclaw plugin's 4 tools. Zero behavior changes in the core library; zero runtime host dependencies on the pi surface.

- **Real pi_plugin implementation** (`pi_plugin/index.ts`, exposed via the `./pi` subpath)
  - `graphTools: AgentTool[]` (4 items: graph_write governed write + graph_query_subgraph/graph_lineage_walk/graph_audit_read read-only) + default export, for dynamic import by matrix-pi-style aggregating hosts (`{ graphTools } = await import("claw-graph/pi")`)
  - Calls the src facade directly (GovernedWriteGate/serializeSubgraph/queryLineage/readAudit — pure TS library, no bridge layer); type-only import of `@earendil-works/pi-agent-core` → zero runtime host references after transpilation (R1 upheld)
  - Write identity = module constant `role:AgentUser` (no config channel in the pi runtime; same value as the openclaw surface default, principal never comes from tool arguments — v0.2 red line upheld); errors encoded into content via `run<T>` (direct-call family shape, isomorphic to openclaw's return {error})
  - Removed the placeholder `createPiAdapter()`/`PiGraphAdapterStub` (scaffold has served its purpose, zero consumers outside the library; 3 tests updated to graphTools assertions)
- **Dependencies**: added devDep `@earendil-works/pi-agent-core ^0.84.4` (peer optional ^0.84.2 already present; types only)
- **Consumption verification** (B2, file: link + vite-node — reproducing the matrix-pi loader): dynamic import of `claw-graph/pi` → graphTools with 4 real AgentTool[] items + execute chain (write → subgraph → audit) tested end-to-end
- **Docs**: README pi usage section (file: consumption as the main path + registry tarball ./pi export boundary noted)
- **Quality baseline**: 118 tests / 11 files all green (vitest 4 + tsc clean); graphTools behavior chain + encoded error semantics added to plugin-smoke

## [0.3.0] — 2026-09-03

### Added

v0.3 turns the plugin surface from a scaffold into an SDK-compliant plugin: 4 agent tools that register and work out of the box in a real OpenClaw runtime, a completed manifest (activation/contracts), and clean consumption guidance. Zero behavior changes in the core library.

- **SDK-compliant plugin entry** (`src/plugin.ts`, exposed via the `./plugin` subpath)
  - Switched to `definePluginEntry` (openclaw plugin-sdk; the CJS→ESM boundary verified in practice via Node ≥22.12 require(esm))
  - Registers the first batch of 4 tools at register time, all with TypeBox parameter schemas:
    `graph_write` (governed add/update node/edge, principal always taken from the configured role:AgentUser),
    `graph_query_subgraph`, `graph_lineage_walk`, `graph_audit_read` (read-only)
  - Plugin runtime lazily constructed (config-driven: storage memory/sqlite + defaultPrincipal + permissionRules)
- **Manifest completion** (`openclaw.plugin.json`)
  - `activation.onStartup: true`: loads on startup along the standalone pack-install path (proven by real load verification)
  - `contracts.tools`: exact contracts for the 4 tool names (plugin-smoke static assertions match the registry)
  - `configSchema`: JSON schema for storage/sqlitePath/defaultPrincipal/permissionRules
- **Real load verification** (T4, profile isolation): `openclaw plugins install <tgz> --force --accept-capabilities` → `inspect --runtime` asserts status loaded + 4 toolNames
- **Clean consumption guidance**: README Status/Consumption rewritten; `files` whitelist adds `openclaw.plugin.json` (the tarball previously lacked the manifest, causing install failure — fix proven in T4)
- **Quality baseline**: 116 tests / 11 files all green (vitest 4 + tsc clean); plugin-smoke covers registration order/schema/audit principal

## [0.2.0] — 2026-09-03

### Added

v0.2 fills in the persistence and accountability layers: sqlite backend, audit trail, import/export primitives, and release hygiene (peer optional + narrowed files). Still zero mandatory native runtime dependencies (sqlite is an optional peer).

- **SqliteGraphStore persistent backend** (`src/sqlite_store.ts`, exposed via the `./sqlite` subpath)
  - Full implementation of the `GraphStore` interface: identical `beginTx`/add/update/commit/rollback semantics, BEGIN IMMEDIATE transactions, commit persists to disk immediately
  - better-sqlite3 ^12 (optional peer + devDeps), native isolation: the core entry never imports it; when native is missing, construction throws a semantic error with installation guidance
  - WAL + synchronous NORMAL, `user_version` downgrade protection; reopening the same file = data restored
- **GraphStore.nodes() iteration API** (`src/store.ts`): `nodes(): Iterable<Node>` added to the interface and the InMemory implementation, for later iteration/export use
- **Audit trail** (`src/audit.ts` + `src/gate.ts`)
  - `AuditEntry{seq,time,principal,action,entity,before?,after?}`: accountability records (principal taken from the write context, never inferred from provenance); violations never enter the trail
  - `InMemoryAuditStore` and `SqliteAuditStore` (shares the db connection with SqliteGraphStore)
  - `GovernedWriteGate` optional 4th parameter (`audit?: AuditStore`): successful writes are staged before the commit flush, landing atomically in the trail
- **Import/export primitives** (`src/dump.ts`): `dumpGraph`/`loadGraph` backend-agnostic snapshot migration, JSON serialization archivable, strict conflicts roll back the whole batch, `{upsert: true}` incremental merge
- **Release hygiene**: all peerDependencies optional (openclaw / pi-agent-core / better-sqlite3 + peerDependenciesMeta); files whitelist `["dist/src/", "pi_plugin/"]`; exports adds `./sqlite`; `tsconfig` untouched (the sqlite implementation is independent of the core compilation unit)
- **Quality baseline**: 104 tests / 11 files all green (vitest 4 + tsc clean); the R1 red-line suite proves "core usable without native, sqlite entry reports a semantic error"

## [0.1.0] — 2026-09-03

### Added

MVP: umbrella system-graph storage core library, a single underlying Node/Edge graph queried by the task / coordination / state views via predicate families (views = query facets, not partitions).

- **Graph ADT and schema validation** (`src/model.ts`)
  - Typed `Node` (task/agent/artifact × attrs × provenance) and `Edge` (from/to/predicate × status × provenance × confidence)
  - Registry of 14 typed predicates: parents / depends-on / parallel-to (task), supervises / delegates / reports-to / assigned-to / verifies / has-capability / can-access (coordination), produces / derived-from / evidenced-by / recovery-frontier (state), with domain/range constraints, inverse (supervises⇄reports-to) and symmetric (parallel-to)
  - TypeBox schema validation (strict mode; unregistered type/predicate, non-conforming attrs and dangling endpoints are all rejected)
- **governed write gate** (`src/store.ts` + `src/gate.ts`)
  - Transactional `InMemoryGraphStore` with an undo log (add/update node/edge, rollback undoes in reverse order, one open tx at a time; the undo log also serves as the basis for future auditing)
  - Four-check write gate: schema → permission → invariant → conflict, short-circuiting at each stage; on violation the write is rejected and the store stays unchanged
  - Loosely coupled permissions: `PermissionChecker` 5-line interface + rule JSON aligned with claw-gov v7.7.2 `PermissionRule` (`allowed: boolean`), glob matching, default-deny
  - Built-in invariants (no-self-loop, etc.) + custom invariant hooks
- **Serialized subgraph queries** (`src/query.ts`): center ± hops undirected BFS → deterministically ordered triple text; view/predicate filtering; truncation by hops and maxTokens (truncated flag)
- **State/lineage primitives** (`src/lineage.ts`): forward/backward lineage traversal (following the from→to reference direction, no materialized inverse edges), cycle-safe, maxDepth truncation, archived edges skipped
- **Export surface**
  - `src/index.ts` umbrella entry: re-exports the core model/store/gate/query/lineage APIs
  - `src/plugin.ts` openclaw plugin kit scaffold (kind: graph)
  - `pi_plugin/index.ts` pi agent adapter scaffold (AgentTool integration at the 0.4 milestone)
- **Quality baseline**: 76 tests / 6 files all green (vitest 4 + tsc clean), integration sample graph validates "one graph, multiple views"

[0.8.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.8.0
[0.7.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.7.0
[0.6.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.6.0
[0.5.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.5.0
[0.4.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.4.0
[0.3.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.3.0
[0.2.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.2.0
[0.1.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.1.0
