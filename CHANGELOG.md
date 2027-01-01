# Changelog

本仓遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [Semantic Versioning](https://semver.org/lang/zh-CN/)。发布版本文本见 `docs/releases/release-notes-v<tag>.md`（英文当版文件，供 GitHub Release body；每版一文件、不累积）。

## [0.18.0] — 2027-01-01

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

- `reload.turnHandover` — manifest opts into OpenClaw 2026.11.5 reload handover (#3)。
- 首个 PR CI workflow（build + test，Node 24，actions v7），与家族其余仓库对齐 (#3)。

## [0.14.0] — 2026-09-19

### Added

v0.14 是宿主回写字段位版（纯 additive：`task.attrs` 两个可选承载槽——schema 闭合维持、权限面零改动、既有测试零修改、旧语料逐字节级回归锁定）。为 devclaw 宿主回写面（`recordErrorPatternHit` 的 lifecycle 统计）与 run 级 acceptanceCost 预留承载位，接通 rc.3 回写实证与 claw-rsi rc.2 Evidence Interop 的上游依赖。设计权威 `docs/design/v0.14-detailed-design.md`（APPROVED，5 项裁决全采纳）；决策记录 `docs/adr/adr-003-host-writeback-slots.md`。

- **`task.attrs.lifecycle`（可选）**：形状逐字对齐 claw-mem 7.8.0 `CardLifecycleStats`——`stableRuns?: number` / `backwardRetention?: number` / `pathAttribution?: string`（非负、无 null，缺席即缺键）。
- **`task.attrs.acceptanceCost`（可选）**：形状逐字对齐 devclaw rc.3 ledger 面——`tokens?: number | null` / `wallClockMs?: number | null`（null = 显式「无来源」，never 0）。
- **解析容忍读取（`parseDevclawRun`）**：run 记录顶层 `lifecycle` / `acceptanceCost` 两键，四个 recognized face 统一读取（unknown face 早退不读）；字段级过滤 + warning——坏字段丢弃、好字段保留（同块好坏并存亦成立）；块非对象（含 null）整块丢弃；空块保留；parse 只产出 schema 合规值，malformed 槽位永不进写路径。
- **落点与写路径**：run root task 节点（固定键序 `{name, status?, lifecycle?, acceptanceCost?}`；事件节点不带）；权限面零 diff——既有 `run-import-add` / `run-import-update` 规则已覆盖（拒绝面不放宽，测试锁定）。
- **形状源核对（设计期实测）**：rc.1 §5 两处字面按两仓实形更正——`backwardRetention` string→**number**（计数）；cost 字段补 **null**（`number | null`）。

### Notes

- graph 不解释槽位语义（ADR-002 原则延续）：不判 run 成败/质量/成本合理性，解释权在宿主（devclaw / claw-rsi）；cost 的 null 与 lifecycle 的缺席**双约定如实携带不归一化**。
- lifecycle 尚无 run 记录 producer（claw-mem 卡通道为准）——槽位为预留承载，producer 接线与 devclaw fixture 锁 = 其仓后续任务书。
- 向后兼容：旧 dump / 旧语料（含 v0.13 验收语料等价面）逐字节级回归（`tests/golden/ledger-fixtures-dump.json`，改动前捕获）。
- `attrsEqual` 实现期勘误：嵌套槽位使设计 §1.2「浅等值=深等值」前提失效 → 改 `isDeepStrictEqual` 深比较（对既有原始类型数据零行为变化；详情见实现回执，待 code-review 追认）。

## [0.13.0] — 2026-09-12

### Added

v0.13 是批量 ledger 导入版（多 run 命名空间 + 幂等重导 + 透明失败清单）：把 devclaw 语料（逐版本 pipeline-state 快照）以批量、命名空间隔离、幂等的方式资产化入图。设计权威 `docs/design/v0.13-detailed-design.md`（APPROVED，7 项裁决全采纳，`docs/design-review-v013.md`）；决策记录 `docs/adr/adr-002-ledger-batch-import-namespace.md`。纯 additive——run_import parse/render（v0.9 冻结面）零改、既有测试零修改（唯一 additive 触点：`runImportPermissionRules()` 追加 update-node allow 规则）。

- **`importRunLedger(store, gate, entries, opts)`**（新模块 `src/ledger_import.ts`）：一次入图多 run；per-entry 报告（status / counts / warnings / errors / rawKeys / orphans / contentHash），解析失败、unknown face、tag 非法、批内 (tag, pipelineId) 重复、节点 type 冲突全部不阻塞整批；写阶段单事务原子批（plan 阶段前置全部可预见错误，写阶段异常整批回滚）。`dryRun` 纯 plan 零副作用。
- **多 run 命名空间**：`namespaceRunWrites` 渲染后纯改写 pass——`run:<tag>:` 前缀加于 `pipeline:*` 节点 id 与边端点；`persona:*` 保持全局（agent 身份非 run 数据）；attrs 不动；输出新对象。tag 由调用方声明（禁 `:`），同名事件/文档跨 run 隔离并存。
- **跨 run 版本边 = 复用 `depends-on`**（裁决 #2 B 案）：调用方 `tagSequence`（旧→新）+ 最近可导入前驱链（缺失 tag 桥接 + note）；`run:<新> depends-on run:<旧>`；`traceRegressionPropagation` 默认谓词直达跨 run——v0.12 §3.6 备案的跨 run 传播数据缺口闭合。
- **幂等**：确定性 id + 结构化对比（缺失 add / attrs 同 skip / attrs 异 in-place `update-node`（provenance 保持原值、变更史在 audit before/after）/ type 异 entry error）；archived 边不复活；无删除，图有源无 → orphans 报告。`contentHash`（sha256，图可见投影、排除 provenance/time）为报告级指纹，不落图不参与判定。
- **`scanLedgerDir` / `importRunLedgerFromDir` / `listLedgerNamespaces`**：目录扫描（`pipeline-state*.json`，tag = version 字段 ?? 文件名派生）、目录便利入口、命名空间只读目录（per-run 节点数 + run 根）。
- **gate 文档节点（nodes-only，裁决 #6）**：`kind:"gate-doc"` artifact 节点、命名空间 id、provenance 承载调用方 ref；registry 无 task↔artifact 谓词，不发明连接。
- **实仓 smoke**：`scripts/ledger-smoke.mjs`（只读 devclaw `.devclaw/` 与 `~/.openclaw/processes/`，零写入）——30 文件 / 16 run 全量导入、重导零写入、四例查询贯通（lineage 跨 run / 回归传播默认谓词跨 run / 单大连通分量 / 命名空间规模）。

### Notes

- unknown face（legacy schema）文件判 `unsupported`：不出占位 run 根（裁决 #7 诚实空语义），报告 rawKeys 诊断透明可见——实测 30 文件中 14 落此（detector 集冻结，恢复面列设计附录 A 留独立立项）。
- `evidence_bundle` / `locateFirstDivergence` 命名空间不感知（`pipeline:<id>` 前缀构造），本版不改造（裁决 #4 冻结面）——边界声明见 ADR-002 附录。

## [0.12.0] — 2026-09-09

### Added

v0.12 是错误链追溯查询版（SWE-Milestone §5.5 机制 + HarnessEvolve 参照轨迹对照，引机制不引死数字）：回归传播视图「可疑链 backward walk + 可注入可疑判据 + 首分歧定位 + 证据包收纳」。纯 additive——run_import / queryLineage / evidence_bundle 既有语义零改，既有测试零修改，schemaVersion 保持 1（v0.11 证据包消费者零破坏）。

- **`traceRegressionPropagation(g, opts)`**（新模块 `src/regression.ts`）：从失败节点沿 `depends-on`（可注入扩展 `derived-from`）backward walk，逐层跑可疑判据、按 suspicionScore 排序；默认判据四条全证据缺失型（no_evidence_anchor / completed_upstream / status_missing / executor_unassigned），整组可注入；防雪球 maxDepth 3 / maxCandidates 16 / maxFanOut 8（truncated 标记）；资源缺失降级不抛错（start-not-found / no-edges / candidate-cap），`assigned-to` 误入谓词抛 RangeError（裁决 #2 防呆）。**R3 语义方向**：suspicionScore 是风险分（高=更可疑），勿反转直填质量分消费方——两个导出面 JSDoc 硬警告 + 源码锁测试。
- **`locateFirstDivergence(g, opts)`**（HarnessEvolve 首分歧模式）：调用方提供参照 run（参数名 referenceRunId——graph 永不判定成功）；substage 尾段按 27 项 registry 定义序对齐（注册名参照独有项落其位次，未注册名 trailing——裁决 #3）；三种结构差异判定 node-missing / status-differ / upstream-differ（上游集按尾段归一比较）；同构诚实返回 root: null。
- **claw-rl 单跳等价兼容（硬性项）**：单跳 + rl 谓词下 nodes/edges 与 `queryLineage` 逐一相等，`AttributionRecord` 字段可推导（等价性测试锁定）——rl 升级多跳归因无 API 断裂。
- **`EvidenceBundle.regression?`**（optional additive，schemaVersion 保持 1）：调用方传入查询结果（裁决 #4——bundle 永不自行跑查询）；字段缺席时 bundle 形状与 contentHash 路径与 v0.11 完全一致。

## [0.11.0] — 2026-09-05

### Added

v0.11 是 Audit Evidence Package 消费版:运行闭环的审计证据包「图聚合(gather) + 双源核对(crossCheck R1/R2/R3) + contentHash 自述 + 双层渲染」——合规集成方(银行/政务管道)调用即得可验证证据。纯 additive——store/gate/查询/导入路径零改,core 零新依赖(fetch = node 18+ 全局),零新 export 子路径,插件 7-tool 面不动。

- **T2 图侧聚合 + registry 快照**(`src/evidence_bundle.ts`):27 项快照(源码实证纠正 review 勘误 26 项——TEST 4 含 e2e-scenarios,Peter 裁决 2026-09-05,见回执);`gatherRunEvidence` 前缀过滤 + registry 定义序(永不插入序)+ persona→executor 反查(test≡edith)+ importedAt=provenance.time / auditSeq=首条 add-node(缺 audit 注入降级)。E2/E3 诚实边界:completedAt 永不从图合成
- **T3 GitHub 锚点适配器**(`src/github_anchors.ts`):`GithubAnchors` 注入接缝 + `githubHttpAnchors`(fetch 实现);404→undefined(确定缺席)vs 5xx/网络/不可解析→`GithubUnavailableError`;F2 真实响应副本(2026-09-05 gh api 实测)喂注入 fake 零网络;E5 偏差实测值锁定(devclaw v9.8.0→90b0b38c、claw-graph v0.10.0→fb3d041)
- **T4 bundle 组装 + crossCheck + contentHash**:`collectPipelineEvidence(store, opts)` 聚合图 + raw mirror 旁证 + GitHub 锚点;R1 release 存在性(github-release 事件本体核查:completed×404=mismatch、pending×404=ok、adapter 不可达=missing 且**不被 R2 ok 抬升**)、R2 executor 双源比对(raw 缺=missing 从不判 mismatch)、R3 tag deref 呈现非判(E5 偏差如实呈现);anchors 仅挂 github-release/npm-publish;`contentHash` = sha256(canonical JSON 去自身字段);`opts.now` 确定性
- **T5 渲染**(`src/evidence_render.ts`):双层 markdown(执行摘要五问表 + 全量锚点附录);`!!! MISMATCH !!!` 醒目标记(摘要与附录同标 + 摘要点名,首屏不藏);maxTokens chars/4 预算 + truncated 标志(serializeEvidenceText 惯例);`serializeEvidenceJson` canonical 键序无预算;F1+F2 ok 链 golden 逐字节锁(五问对上真实锚点)
- README v0.11 段;设计文档勘误订正(registry 26→27 项含 e2e-scenarios、TEST 3→4、余 18→20 无 role)

版本 0.11.0 四处(package.json / openclaw.plugin.json / 两插件入口头);release notes compare v0.10.0...v0.11.0。

## [0.10.0] — 2026-09-05

### Added

v0.10 是 executor 消费版(L1 链收官):devclaw v9.8.0 `.devclaw` mirror 的 `subStages` executor 账本落图——task↔persona `assigned-to` coordination 边,与 role-map 组合后一步可见完整委托链。纯 additive——v0.9 run-import 四面逐字节输出回归锁保留,store/gate/查询语义零改,core 零新依赖,零新 export 子路径。

- **parse 层扩展**(detector 第 5 型,插 subStageHistory 后、stages 前)
  - `subStages` 对象(每 stage 桶 × 每 substage `{status, executor?, completedAt?}`)→ **executor-ledger** 面;两键并存文件仍归 substage-chain(v0.9 兼容回归锁),mirror 面(stageHistory+subStages)→ executor-ledger
  - 桶条目标签 → 一事件,事件序 = 定义序(桶序 + 条目序);`RunEvent` 增 `executor?: string`;completedAt→ISO-8601 `at`;缺 executor → 事件仍建 + warning;非字符串 executor / 坏 completedAt 宽容降级;非对象桶/条目 dropped + warning
  - fixtures F1 `executorLedger`(mirror 完整形态 + 全部 executor)/ F2 `executorLedgerDegraded`(同面缺 executor),头注源 = devclaw v9.8.0 输出语义 + mirror 日期
- **渲染扩展**
  - executor/展示名合并单表 `{id → {persona, display}}`(review minor #1,零两表漂移):friday/jarvis/**test→edith**/karen/peter——test 端点桥接 devclaw executor 命名空间到 role-map persona 命名空间
  - executor-ledger 面零链边(快照不产史链);每 executor 事件 → 一条 `assigned-to` 边(task→persona);persona agent 节点自建,attrs 仅 `{name}`(run 记录无权威 role——canonical role 归 role-map 组合)
  - `opts.personaNodes?: boolean`(默认 true);false = 只产边——组合仓 role-map 先导 + run-import opt-out(重复 add = conflict 非 upsert,后产者让位);未知 executor → parse warning + render fail-closed
- **prove(全复用 E9 只读面)**
  - coordination hops2 叙述锁:role-map 先导同仓组合,center 取**事件节点**(执行注记:executor-ledger 面无 depends-on,run 根孤立;中心坐事件)→ 同视图 `assigned-to` + `has-capability` role 委托链;`traceEvidence` 事件/边同答 import 来源与 principal;audit 单 tx 记录全部写
- README run-record 段 v0.10 增量,含「executor = 授权执行者(权限矩阵规则)非运行时实测」诚实边界(review minor #3);L1b 缺口清单更新(commit artifacts / authorization provenance 仍未补,devclaw 侧归口不变)

版本 0.10.0 四处(package.json / openclaw.plugin.json / 两插件入口头);release notes compare v0.9.0...v0.10.0。

## [0.9.0] — 2026-09-04

### Added

v0.9 是 devclaw run-import 版：真实 devclaw run 记录经**宽容解析 + 固定形状渲染 + 受管导入**落 task 推进链。纯 additive——模型注册表/存储/gate/查询语义/双插件 7-tool 面零改动,core 无新依赖;prove 面全复用（querySubgraphs/traceEvidence/audit）,零新叙述 API。

- **parse 层**(新 `src/run_import.ts`,index umbrella export)
  - `parseDevclawRun(raw)`：四型 detector 闭集——subStageHistory→substage-chain / stages 对象{status}→stage-snapshot / stageHistory(含 from:"" 起点)→stage-history / 有 pipelineId 无可识别面→unknown(宽容跳过);pipelineId 缺失 = 唯一硬错误(ok:false,跳该条)
  - 宽容降级不 throw:坏 from/to 跳条 + warning、缺失/不可转 ms-epoch → at 省略(成功则 ISO-8601)、gate 布尔/未知顶层键静默忽略、from:"" 不建空串节点;链序 = from 序列序(绝不时间排序)
  - `DEVCLAW_RUN_FIXTURES` 三型**内嵌 raw JSON 副本**(E2 覆盖式漂移实证——.devclaw 每 run 覆盖,镜像必须内嵌;头注释源路径 + 镜像日期)
- **渲染 + 落 gate**
  - `generateRunWrites(parsed)` 纯函数：run 根 `pipeline:<id>` + 事件 `pipeline:<id>:<name>`(全 task 型,不撞 role-map stage: 命名空间);链型 `to depends-on from` + 链头 depends-on run 根;**stage-snapshot 零边**(status 快照不伪造序,测试显式断言);provenance{actor, action:"import", time(可注入), source};确定性序
  - `RUN_IMPORT_PRINCIPAL` = role:run-import-adapter + 单条白名单 rule;**default-deny**(他 principal 同 ops 全拒,测试锁);重导同 pipelineId → conflict 拒(非 upsert),首导完整保留
  - note/gate 布尔/version 不进 attrs(E8 task schema additionalProperties:false 无槽位)——宽容丢弃,缺口归 gap report
- **prove + 缺口**(design D5)
  - 示范叙述测试锁:e2e-full 13 事件 + 12 链边 + run 根精确枚举;hops 1/2/3/20 自 run 根向外渐进;traceEvidence 叙述行锁 D5 demo 形态
  - `docs/design/claw-graph-v0.9-run-field-gap-report.md`：实测驱动 L1b 决策依据——executor/codeAgent 归属、note/reason 槽位、commit-artifact、authorization、快照覆盖史(sidecar/累积)
- **质量基线**:258 tests / 21 files 全绿(vitest 4 + tsc clean,基线 225 + 33 新增);版本四处 0.8.0→0.9.0;新文件含 RunParseResult 可选 runStatus 实现补充(见回执)

## [0.8.0] — 2026-09-04

### Added

v0.8 是 evidence-trace 版：单实体**证据查询原语**（`traceEvidence`：实体 provenance + 可选 audit 全史的 who/when/what 一答即得）+ 图查询面**门控 provenance 携带**（Triple/LineageEdge 可选键,默认关）+ 工具面 `graph_trace`（openclaw + pi 双侧 6→7 tools）。纯 additive——默认输出与 v0.7 逐字节一致（text 渲染零动）,NODE_TYPES/NodeTypeSchemas/PREDICATE_DEFS/provenance 语义/audit 通道零改动,core 无新依赖。

- **evidence 库原语**（新 `src/evidence.ts`，index umbrella export）
  - `traceEvidence(g, target, opts?)`：结构化 target（`{node:id}` / `{edge:{from,to,predicate}}`——不设冒号 join 单串逆解析,persona:/role:/stage: id 内嵌冒号歧义实证）；返回 `EntityEvidence{target(subjectOf 展示串), kind, found, provenance?, entity?, audit?, text, truncated}`；纯读零写,**found:false 不 throw**（不存在节点 / no such edge / dangling edge 端点 / unregistered predicate 各有原因叙述）
  - **E5 分工实证定死**：实体 provenance = 出生证（update 不重写——store txUpdate 只 patch attrs/status,现语义文档化）；audit = 履历（includeAudit → `readAudit({entity})` 精确读,seq 升序,含 update before/after 前像后像）。audit 通道经 `TraceOptions.audit` 注入（GraphStore 无 audit 引用）
  - `serializeEvidenceText` 独立纯函数：确定性行序（实体 created-by 行 → audit 按 seq 行）,maxTokens chars/4 逐行截断 + truncated（renderLines 同法）；英文叙述（LLM/下游面族规）
- **门控 provenance 携带**（`src/query.ts` + `src/lineage.ts`）
  - `SubgraphQuery`/`SubgraphSetQuery`/`LineageQuery` 加 `includeProvenance?: boolean`（**默认 false**）；true 时每 Triple/LineageEdge 带 `provenance?:` = 源 Edge provenance 原值——filterTriples map 处源 Edge 在手,零额外遍历；false 时输出与 v0.7 **逐键一致**（具名 toEqual 断言面零 break 实证）
  - `renderLines` 不动：provenance 不进叙述线,text/预算/排序语义与 v0.7 逐字节一致
- **工具面 graph_trace**（`src/plugin.ts` + `pi_plugin/index.ts`,openclaw 6→7 + pi graphTools 6→7,尾序追加）
  - 参数 TypeBox Union on `kind` Literal 收窄：`{kind:"node",id}` / `{kind:"edge",from,to,predicate}` + `includeAudit?/auditLimit?/maxTokens?` → 包 traceEvidence（runtime audit 注入）
  - kind=edge predicate 走 isEdgePredicate 校验,非法 → `{error}`（家族 tool 形态）；manifest contracts.tools 6→7 + register 日志 (7 tools)；pi schema 双份 JSON.stringify 等值断言
  - 只读硬项：graph_trace execute 前后全图快照恒等 + audit 零增（pi 单例跨 it 共享,相对计数）
- **质量基线**：225 tests / 19 files 全绿（vitest 4 + tsc clean,基线 190 + 35 新增）；版本四处 0.7.0→0.8.0

## [0.7.0] — 2026-09-04

### Added

v0.7 是治理对接版：devclaw canonical role-map **导出 adapter**（角色→图锚点受管导入）+ claw-gov permission matrix **structural adapter**（gate 权限后端可插拔注入）。纯 additive——双插件 6-tool 面、NODE_TYPES/NodeTypeSchemas/PREDICATE_DEFS/已发库 API **零改动**，无新依赖；role-map 导入与 gov 后端两条授权路径各自 default-deny 闭环测试。

- **role-map adapter**（新 `src/role_map/role-map.ts` + `devclaw-snapshot.ts`，index umbrella export）
  - `RoleMapSnapshot` 契约（D2）：`personas`（hand-mirror devclaw PERSONA_TO_ROLE，5 persona 全单元素）+ `stageRoles`（STAGE_TO_ROLE，9 stage）+ `version`（devclaw 源版本引用，写 `provenance.source`）
  - `DEVCLAW_ROLE_MAP_SNAPSHOT` fixture（v9.0.0-rc.25, ADR-008）：手镜像 + 头注释互指 devclaw role.ts；漂移防线 = fixture + smoke key 断言（5/9/值点检 friday→Architect、PLAN→Architect、RELEASE→Releaser）+ README 刷新路径
  - `generateRoleMapWrites(snapshot, {time?})`：**C2 锚点图、零 NODE_TYPES 改动**——persona → agent（`persona:friday` attrs{name, role}）、role 锚点 → agent（`role:Architect`）、stage 锚点 → artifact（`stage:PLAN` kind:"stage"）；has-capability 链 persona→role + role→stage；全确定性排序；provenance{actor: ROLE_MAP_PRINCIPAL, action:"import", source: version}
  - `ROLE_MAP_PRINCIPAL = "role:graph-gov-adapter"` 模块常量（永不取参数/快照）+ `roleMapPermissionRules()` 单白名单（subject"*" action"add-*"）→ 导入经既有 GovernedWriteGate 全程（schema/permission/conflict/audit 零新增）；其它 principal 同 ops 全拒；重导同快照 = DuplicateWriteError → **conflict 拒绝（非 upsert）**，回滚保首导完整
  - **查询可达（goal 3）**：coordination view hops2 一条链 friday→Architect→stage 锚点——库面 serializeSubgraph/querySubgraphs + 工具面 `graph_query_subgraph` 双侧实证；只读回归「查询前后 dumpGraph 恒等 + audit 零新增」
- **gov adapter**（新 `src/gov_adapter.ts`，index umbrella export）
  - `govPermissionChecker(matrix: GovMatrixLike, opts?) → PermissionChecker`：structural 注入复用 gate 注入点；`GovMatrixLike` duck-typed（**零 claw-gov import**）——grep 守卫测试锁 src/** 无包名 import 字面量 + package.json dependencies/devDependencies 无 claw-gov；fake matrix 本地实现（同 shape）锁契约、**不进 devDep**
  - `roleFor` 默认剥 `role:` 前缀（role:ArchitectAgent → AgentRole 空间直通）；**未知 principal（role:AgentUser 等非 AgentRole）→ 矩阵 exact-match 落空 → default deny**（安全失败显式测试）
  - `resourceFor` 默认类型级归约：`node:*`→`graph:node`、`edge:*`→`graph:edge`（gov matrix 无 glob → 矩阵管类型级大闸，细粒度留 DefaultPermissionChecker）；action 直通 GraphAction 4 值；`{allowed, reason}` 透传；矩阵配置落宿主面（组合例 + E9 提示见 README）
- **质量基线**：190 tests / 18 files 全绿（vitest 4 + tsc clean）；index umbrella 新 export 与 build 后 dist 一致核验；版本四处 0.6.0→0.7.0

## [0.6.0] — 2026-09-04

### Added

v0.6 是 agent tool 化版：v0.5 的库查询能力（`querySubgraphs` multi-center / `findCommunities`）正式交到 **openclaw + pi 双插件 agent 工具面**——两只读 tool。纯 additive（v0.5 库 API 与双面既有 4 tools 零改动）、无新依赖、只读面（库函数纯读复用，结构上无写路径）。

- **openclaw 插件面 4→6 tools**（`src/plugin.ts`，尾序追加在既有 4 tools 后）
  - `graph_query_multi`（包 `querySubgraphs`）：`centers: string[]` **必填**（TypeBox Array，查询序 = 输出块序、重复去重保首现位）+ `hops?/predicates?/view?/maxTokens?/includeArchived?` 透传 → `{subgraphs:[{center,triples,text,truncated,edgesTraversed}], truncated, uniqueEdgesTraversed, totalEdgesTraversed}`（共享边逐块保留 + 报告层 union/Σ 去重度量；text 全局预算渲染）
  - `graph_community`（包 `findCommunities`）：`minimumSize?` → `{communities:[{id,nodes,edgeCount,size}]}`（active 连通分量粗读：archived 断开、方向性无关、孤立 = size-1）
  - manifest `contracts.tools` 4→6 + description 同步；register 日志 6 tools
- **pi 插件面 graphTools 4→6**（`pi_plugin/index.ts`）：同 2 tool 按声明镜像（schema 双份 + 注释互指更新 6-tool surface）；两 tool execute 走 pi 模块单例 runtime；头注释版本 0.4.0 遗留**正位 0.6.0**（v0.5 纯库增量未 touch pi 文件所致）
- **只读硬项实证**（plugin-smoke 双侧）：read-only tool「execute 前后数据面全量快照恒等 + audit 零新增」；另含 6-tool 名单断言 + 双侧 schema JSON 等值（防 mirror drift）
- **质量基线**：148 tests / 14 files 全绿（vitest 4 + tsc clean）

## [0.5.0] — 2026-09-03

### Added

v0.5 是 self-contained 查询增强 + evolution 轻版：multi-center 子图查询、连通分量粗读、受治理的 evolution propositions（独立通道，结构性不自动 apply）。纯 additive——双插件面与全部已发库 API 零改动，无新依赖。

- **multi-center 查询**（`src/query.ts`，v0.5 增量）
  - `querySubgraphs(store, {centers, hops?, predicates?, view?, maxTokens?, includeArchived?})` → `SubgraphSetResult`：逐 center 独立 undirected BFS（hop 归因到各自中心），每 center 一个 `PerCenterSubgraph{center, triples, text, truncated, edgesTraversed}`
  - 共享边跨 center **保留**（多实体查询的上下文归因）——去重在报告层：`uniqueEdgesTraversed`（edgeKey union）vs `totalEdgesTraversed`（Σ），差 = 冗余度量
  - token 预算 = 全局串接截断（块序 = centers 输入序；逐块渲染共享一个 char 预算，非均分）
  - 内部管线（BFS/候选收集/过滤/渲染）提取共享；`serializeSubgraph` 行为不变
- **连通分量粗读**（新 `src/community.ts`）
  - `findCommunities(store, {minimumSize?})` → `GraphCommunity{id, nodes, edgeCount, size}[]`：union-find（原生，O(V+E α)）over **active** 边，无向（方向性无关——symmetric/inverse 不物化反边）；archived 边断开
  - 孤立 node = size-1 分量（minimumSize 过滤交调用方）；确定性排序（分量按最小 node id）；显式 connected-component 粗读、非 graph-DB 社区检测
- **evolution propositions 轻版**（新 `src/evolution.ts`）
  - `EvolutionStore` 独立通道：`propose` → open；`accept`/`reject` → 终态（不可逆）；`get`/`list(status?/principal?/from?/to?/limit?)`；全生命周期走 `history` 问责链（proposed/accepted/rejected × principal × time，principal 必填显式）
  - 三态无 pending；reopen 不设（重提新 prop）；proposition 不进 graph 主数据/dump、不走 graph gate（非图写）
  - **结构性不自动 apply**：无 apply 方法 + `proposedEdits` 为描述性文本（无可执行 ops 结构）；采纳 = 外部读 accepted 后自行经 governed write gate 执行——守 charter「不做自主演化」
  - `SqliteEvolutionStore` 持久 twin：共享 graph db handle，`propositions` 表 IF NOT EXISTS 建表不 bump user_version（v0.4 db 原地升级无迁移）
- **exports 增量**（`src/index.ts`）：querySubgraphs/findCommunities/EvolutionStore 双实现 + 全部类型
- **质量基线**：143 tests / 14 files 全绿（vitest 4 + tsc clean）；evolution 全生命周期「dumpGraph 恒等 + graph audit 零新增」硬项实证

## [0.4.0] — 2026-09-03

### Added

v0.4 把 pi agent 插件面从占位 stub 修为真实现：`graphTools: AgentTool[4]`（家族 `<name>Tools` 契约），能力与 openclaw 插件 4 tools 对齐。核心库零行为变更；pi 面零运行时宿主依赖。

- **pi_plugin 真实现**（`pi_plugin/index.ts`，经 `./pi` subpath 暴露）
  - `graphTools: AgentTool[]`（4 项：graph_write 受控写 + graph_query_subgraph/graph_lineage_walk/graph_audit_read 只读）+ default 导出，供 matrix-pi 式聚合宿主动态 import（`{ graphTools } = await import("claw-graph/pi")`）
  - 直调 src 门面（GovernedWriteGate/serializeSubgraph/queryLineage/readAudit——纯 TS 库无 bridge 层）；type-only import `@earendil-works/pi-agent-core` → transpile 后零运行时宿主引用（R1 守）
  - 写身份 = 模块常量 `role:AgentUser`（pi 运行时无 config 通道；与 openclaw 面缺省同值，principal 绝不来自工具参数——v0.2 红线守）；错误经 `run<T>` 编码进 content（直调族形态，与 openclaw return {error} 同构）
  - 移除占位 `createPiAdapter()`/`PiGraphAdapterStub`（scaffold 完成使命，零库外消费者；3 测试同步为 graphTools 断言）
- **依赖**：devDep 加 `@earendil-works/pi-agent-core ^0.84.4`（peer optional ^0.84.2 已有；仅类型用）
- **消费验证**（B2，file: 链接 + vite-node——matrix-pi loader 还原）：`claw-graph/pi` 动态 import → graphTools 4 项真 AgentTool[] + execute 链路（write → subgraph → audit）实测过
- **文档**：README pi 用法段（file: 消费主路径 + registry tarball ./pi 出口边界注明）
- **质量基线**：118 tests / 11 files 全绿（vitest 4 + tsc clean）；graphTools 行为链路 + 编码错误语义入 plugin-smoke

## [0.3.0] — 2026-09-03

### Added

v0.3 把插件面从 scaffold 修为 SDK 合规插件：真实 OpenClaw 运行时可注册即用的 4 个 agent tools、manifest 补全（activation/contracts）、纯净消费指引。核心库零行为变更。

- **SDK 合规插件入口**（`src/plugin.ts`，经 `./plugin` subpath 暴露）
  - 改用 `definePluginEntry`（openclaw plugin-sdk；CJS→ESM 边界经 Node ≥22.12 require(esm) 实测）
  - register 时注册 4 个首批 tools，均带 TypeBox 参数 schema：
    `graph_write`（governed add/update node/edge，principal 恒取配置 role:AgentUser）、
    `graph_query_subgraph`、`graph_lineage_walk`、`graph_audit_read`（只读）
  - 插件运行时懒建（config 驱动：storage memory/sqlite + defaultPrincipal + permissionRules）
- **manifest 补全**（`openclaw.plugin.json`）
  - `activation.onStartup: true`：独立 pack-install 路径开机即加载（真实加载验证实证）
  - `contracts.tools`：4 个 tool 名精确契约（plugin-smoke 静态断言与注册表一致）
  - `configSchema`：storage/sqlitePath/defaultPrincipal/permissionRules JSON schema
- **真实加载验证**（T4，profile 隔离）：`openclaw plugins install <tgz> --force --accept-capabilities` → `inspect --runtime` 断言 status loaded + 4 toolNames
- **纯净消费指引**：README Status/Consumption 重写；`files` 白名单补 `openclaw.plugin.json`（此前 tarball 缺 manifest 导致 install 失败——T4 实证修复）
- **质量基线**：116 tests / 11 files 全绿（vitest 4 + tsc clean）；plugin-smoke 覆盖注册序/schema/审计 principal

## [0.2.0] — 2026-09-03

### Added

v0.2 补齐持久化与问责层：sqlite 后端、审计跟踪、导入导出原语与发布卫生（peer optional + files 收窄）。仍零运行时原生依赖强制（sqlite 为可选 peer）。

- **SqliteGraphStore 持久后端**（`src/sqlite_store.ts`，经 `./sqlite` subpath 暴露）
  - 完整实现 `GraphStore` 接口：同一 `beginTx`/add/update/commit/rollback 语义，BEGIN IMMEDIATE 事务，commit 即落盘
  - better-sqlite3 ^12（可选 peer + devDeps），native 隔离：core entry 永不 import；缺 native 时构造即抛语义错误并附安装指引
  - WAL + synchronous NORMAL、`user_version` 降级防护；同一文件重开 = 数据还原
- **GraphStore.nodes() 迭代 API**（`src/store.ts`）：`nodes(): Iterable<Node>` 加入接口与 InMemory 实现，后续迭代/导出用
- **审计跟踪**（`src/audit.ts` + `src/gate.ts`）
  - `AuditEntry{seq,time,principal,action,entity,before?,after?}`：问责记录（principal 取自写上下文，绝不从 provenance 推断）；violation 永不入 trail
  - `InMemoryAuditStore` 与 `SqliteAuditStore`（与 SqliteGraphStore 共享 db 连接）
  - `GovernedWriteGate` 可选第 4 参（`audit?: AuditStore`）：成功写操作在 commit flush 前 staging，原子落 trail
- **导入导出原语**（`src/dump.ts`）：`dumpGraph`/`loadGraph` 后端无关快照迁移，JSON 序列化可归档，strict 冲突整批回滚，`{upsert: true}` 增量合入
- **发布卫生**：peerDependencies 全部 optional（openclaw / pi-agent-core / better-sqlite3 + peerDependenciesMeta）；files 白名单 `["dist/src/", "pi_plugin/"]`；exports 增 `./sqlite`；`tsconfig` 不动（sqlite 实现独立于 core 编译单元）
- **质量基线**：104 tests / 11 files 全绿（vitest 4 + tsc clean）；R1 red-line 套件实证「无 native 环境 core 可用、sqlite 入口语义报错」

## [0.1.0] — 2026-09-03

### Added

MVP：伞形 system-graph 存储核心库，一套 Node/Edge 底层图，供 task / coordination / state 三视图按谓词族查询（视图 = 查询切面，非分区）。

- **图 ADT 与 schema 校验**（`src/model.ts`）
  - 类型化 `Node`（task/agent/artifact × attrs × provenance）与 `Edge`（from/to/predicate × status × provenance × confidence）
  - 14 项 typed 谓词注册表：parents / depends-on / parallel-to（task）、supervises / delegates / reports-to / assigned-to / verifies / has-capability / can-access（coordination）、produces / derived-from / evidenced-by / recovery-frontier（state），含 domain/range 约束、inverse（supervises⇄reports-to）与 symmetric（parallel-to）
  - TypeBox schema 校验（严格模式，未注册 type/predicate、attrs 不符、dangling 端点均 reject）
- **governed write gate**（`src/store.ts` + `src/gate.ts`）
  - undo-log 事务式 `InMemoryGraphStore`（add/update node/edge，rollback 逆序撤销，一次一 open tx；undo log 兼未来审计基础）
  - 四查写门：schema → permission → invariant → conflict 逐级短路；violation 拒写后存储不变
  - 轻耦合权限：`PermissionChecker` 5 行接口 + 规则 JSON 对齐 claw-gov v7.7.2 `PermissionRule`（`allowed: boolean`），glob 匹配，default-deny
  - 内建不变量（no-self-loop 等）+ 自定义不变量钩子
- **序列化子图查询**（`src/query.ts`）：center ± hops 无向 BFS → 确定性排序 triple 文本；view/谓词过滤；hops 与 maxTokens 截断（truncated 标记）
- **状态/谱系原语**（`src/lineage.ts`）：forward/backward 谱系遍历（沿 from→to 引用方向，无逆边物化），循环安全，maxDepth 截断，archived 边跳过
- **导出面**
  - `src/index.ts` umbrella entry：model/store/gate/query/lineage 核心 API re-export
  - `src/plugin.ts` openclaw plugin kit scaffold（kind: graph）
  - `pi_plugin/index.ts` pi agent adapter scaffold（0.4 里程碑接 AgentTool）
- **质量基线**：76 tests / 6 files 全绿（vitest 4 + tsc clean），integration 样例图验证"一图多视图"

[0.8.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.8.0
[0.7.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.7.0
[0.6.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.6.0
[0.5.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.5.0
[0.4.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.4.0
[0.3.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.3.0
[0.2.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.2.0
[0.1.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.1.0
