# claw-graph v0.9 Detailed Design — DevClaw Run Import（异构 run 记录宽容导入为可查 task 图）

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-04
**PlanRef**: `docs/plan/v0.9-devclaw-run-import-plan.md`（commit `63db38d`）
**TaskRef**: `inbox/inbox-code/task-v090-detailed-design-20260904.md`
**Pipeline**: pipeline-clawgraph-v090

---

## 0. 背景与实证（E 表，复核任务书勘察 + 真实样例直读）

| 实证 | 结论 | 位置 |
|---|---|---|
| E1 | **stage 型（对象 stages）**：claw-graph 自家 `.devclaw/pipeline-state.json`——`pipelineId/version/currentStage/currentSubStage/stages{9×{status,note?}}/lastUpdated/status/latestRelease + 杂键（v080_9stage_complete…）`；note 仅 1/9 有值 | `.devclaw/pipeline-state.json`（2026-09-04 v0.9 快照直读） |
| E2 | **覆盖式镜像实证**：该文件是「当前 run 快照」，v0.8 内容已被 v0.9 覆盖（文件中含 `pipelineId: "pipeline-clawgraph-v090"`、PLAN in_progress）→ **fixture 必须内嵌副本**，不得 file 引用（会随 run 演进漂移） | `.devclaw/pipeline-state.json` |
| E3 | **substage 型**：`e2e-full.json`——`pipelineId/currentSubStage/subStageHistory[12×{from,to,timestamp(ms epoch),gateChecked,gatePassed}]`；12 步链 requirements→architecture→…→git-commit；from 序列首=requirements、to 序列尾=git-commit → 唯一子阶段 13 个 | `~/.openclaw/processes/e2e-full.json` |
| E4 | **补充型 1（stageHistory + stages 数组）**：`pipeline-20260810-rc20.json`——`stages` 是 **9 名数组（无 status）** + `stageHistory[{from,to,timestamp}]`（含 **from:"" → PLAN** 起始） + previousStage + version | `~/.openclaw/processes/pipeline-20260810-rc20.json` |
| E5 | **补充型 2（仅 stageHistory）**：`with-gates.json`/`pipe-001.json`——无 stages 面、`currentStage/previousStage/stageHistory`（pipe-001 含 reason 键） | `~/.openclaw/processes/pipe-001.json` |
| E6 | **同面不同深**：`e2e-gate1/3/3b/5`、`test-pipeline`、`p3` 全 substage 面但 history 长度 1/4/5/7 不等；`deepclaw-v3.7.0` = stage-history 面（stages 数组 + stageHistory）→ 面检测不能依赖「完整 9/12」假设 | 20 文件全扫 |
| E7 | **共同缺 executor/artifact/authorization**：20 个历史 run 无一含 agent 归属字段；gate 信息仅 gateChecked/gatePassed 布尔（process 元数据，非 agent 关系）→ coordination **无则省**（非实现缺失，是数据面缺口，L1b 报告依据） | 全扫 |
| E8 | **模型 schema 收紧实证**：`NodeTypeSchemas.task = {name: 必填, status?} additionalProperties:false`——note/reason/version/lastUpdated 等自由文本**无槽位**（gate 校验拒未知键）；artifact{name,kind?}、agent{name,role?} | src/model.ts L81-101 |
| E9 | **task-view 谓词可载推进链**：`depends-on`(task→task) = 完成序依赖；`parents` 注「from parent → to child」层级语义 → 推进链（from 完成后进入 to）语义 = **`to depends-on from`** | src/model.ts PREDICATE_DEFS |
| E10 | **命名冲突实证（plan risk 3 本体）**：v0.7 role-map 已占 `role:*`/`persona:*`/`stage:*`（artifact kind:"stage" 锚点，如 `stage:PLAN`）→ run-import 若直用 `stage:PLAN` 与 role-map 导入同仓冲突 → 必须 pipeline-run 作用域；NodeId 冒号分层有先例（persona:friday），展示串无逆解析需求（v0.8 E7 同款） | role_map + model.ts |
| E11 | **role-map 同构**：adapter = 纯函数产 `{nodes,edges}` writes（provenance 预置 `{actor:principal, action:"import", time, source}`）+ principal 常量 + 白名单 rules + DefaultPermissionChecker default-deny + fixture 锁 + 重导 = conflict 拒（非 upsert） | src/role_map/role-map.ts |
| E12 | **时间戳实证**：真实记录 timestamp 为 **ms epoch 数**（1787018826483）→ 渲染 ISO 需转换；from 可能 `""`（rc20 起始步）→ 起点无前驱不得建空串节点 | E3/E4 样例直读 |
| E13 | **只读可查面现成**：v0.8 `traceEvidence`/v0.5 `querySubgraphs`（view 过滤）+ audit 通道 → 导入后 prove 手段齐备 | src/evidence.ts、src/query.ts |

## 1. 裁决

### D1 输入契约——**`parseDevclawRun(raw: unknown): RunParseResult`，detector 清单化 + 宽容降级 + 关键缺如报错**

| 候选 | 方案 | 评 |
|---|---|---|
| A 独立 parse 层 + typed 契约（选） | 已知面 detector（按 E3/E4/E5 实测键序检测）+ 未知忽略 + 缺失降级 + `pipelineId` 缺失报错；返回 `RunParseResult`（shape + canonical 事件序 + warnings） | 与 role-map fixture→generate 两段同构（parse 段 = fixture/raw 输入规范化）;宽容语义集中一处,渲染层只吃 canonical;测试可逐面喂 fixture |
| B 直接读原 JSON 字段渲染 | parse 与 render 耦合 | 面检测逻辑无法独立测试;新 schema 面侵入渲染 |

- **面检测（顺序即优先级）**：
  1. `subStageHistory` 是非空数组（元素含 `from`/`to` 字符串）→ `substage-chain`（E3/E6）
  2. `stages` 是对象且值为 `{status,...}` → `stage-snapshot`（E1；对象键序 = devclaw stage 定义序 PLAN→…→GOVERN，仅作文档序，不建链）
  3. `stageHistory` 是非空数组 → `stage-history`（E4/E5；stages 数组/对象形态无所谓——史在 stageHistory）
  4. 皆无但 `pipelineId` 存在 → `unknown`：有 id 无面 = 该条「无图可建」，返回 shape=unknown + warnings（**不炸**，宽容跳过——符合「非本 schema 的键忽略」精神:可识别面是子集）
- **关键缺如**：`pipelineId` 缺失/非字符串（任意面）→ `errors[]` 一条（id 缺失）+ shape 仍尝试?**裁决：报错跳该条**（任务书 D1 字面要求）——返回 `{ok:false, errors:[{reason:"missing pipelineId"}]}`,不产 canonical。
- **宽容降级细则**（不炸面内）：
  - stage-snapshot：stage 条目缺 status → 降级 status 省略（node attrs.status 无值可省,E8 槽位可选）;note 忽略。
  - substage-chain：单条缺 gateChecked/gatePassed/timestamp → 该键降级（timestamp 缺失 → 事件 at=undefined，链仍建——事件间仅序）;history 空数组 + currentSubStage 存在 → 单事件（当前点）节点。
  - stage-history：`from:""` 或缺失 → 起点（无前驱，**不建空串节点**，E12）;条目 `from`/`to` 非字符串 → 跳该条 + warning。
  - 未知顶层键、杂键（E1 v080_9stage_complete…）→ 静默忽略（宽容，不逐键 warning 刷屏）。
- **API 定案**（src/run_import.ts，纯函数零依赖）：
  ```ts
  type RunShape = "stage-snapshot" | "stage-history" | "substage-chain" | "unknown";
  interface RunEvent {                      // canonical：渲染层的唯一输入
    name: string;                           // stage 名 / substage 名（原文，大小写保留）
    status?: string;                        // stage-snapshot 的 stage.status；他面省略
    at?: string;                            // ISO 时间（ms epoch 转换）；缺失省略
    // 链信息（仅 stage-history / substage-chain 有向事件）
    precedes?: string[];                    // 出链：本事件之后进入的名字（至多 1）
  }
  interface RunParseResult {
    ok: boolean;                            // false = pipelineId 缺失等硬错误（跳过该条）
    shape: RunShape;
    pipelineId: string;
    events: RunEvent[];                     // 确定性序：stage-snapshot = 对象键序 / 链型 = from 序列序
    warnings: string[];                     // 显式降级点（跳条目、timestamp 转换失败…）
    errors: { reason: string }[];           // ok:false 时含 id 缺失
  }
  function parseDevclawRun(raw: unknown): RunParseResult;
  ```
- canonical 事件序：substage-chain/stage-history 取 from 序列序（= 时间序，timestamp 不必严格单调——真实记录近似单调,E3 直读）;stage-snapshot 取 stages 对象键序。`precedes` 单元素（链）;snapshot 无 precedes。

### D2 canonical → 图形态——**task 推进链 + pipeline-run 作用域命名 + 模型槽位约束编码**

| 候选 | 方案 | 评 |
|---|---|---|
| A run 根节点 + 链事件节点 + `depends-on` 推进链（选） | 节点全 task 型；id = `pipeline:<id>`（run 根）+ `pipeline:<id>:<name>`（事件）;链事件 `to depends-on from`（E9 语义:进入 to 依赖 from 完成）;首事件 depends-on run 根（run 发起 = 一切先决） | E10 不撞 role-map 命名空间;task 视图可查（querySubgraphs view:task center=run 根）;depends-on 是 task→task 现成谓词（E9）;「完成序链」= 有向无环（run→…→链尾）,cycle 不可建（substage 无回环语义） |
| B 事件节点 + parents 边 | parents = 层级（父包含子）,非完成序 | 语义错位:推进链是序不是包含;query 读者会误解 |
| C stage 锚点直用 role-map 名 | stage:PLAN 复用 | E10 冲突污染 role-map 命名空间（同仓双适配器场景）——plan risk 3 明令禁止 |

- **图形态定案**（`generateRunWrites(parsed: RunParseResult): { nodes: Node[]; edges: Edge[] }`，src/run_import.ts 纯函数，generateRoleMapWrites 同构 E11）：
  - **run 根节点**：id `pipeline:<id>`，task 型，attrs `{name: <id>}` + （raw status 有值则）`{status: <raw.status>}`;E1 样例 status="in_progress"。
  - **事件节点**：id `pipeline:<id>:<name>`，task 型，attrs `{name: <name>}` + （event.status 有值则）`{status: <status>}`;E8 槽位收紧——note/reason/version/gate 布尔**不进 attrs**（无槽位;宽容丢弃 + warnings 记「note dropped (no attr slot)」级?裁决：**不逐条 warning**，一次 summary 到文档/L1b 报告——D5 报告承接）。
  - **边**：链型（substage-chain/stage-history）每 `precedes` → `pipeline:<id>:<next> depends-on pipeline:<id>:<prev>`;首事件加 `pipeline:<id>:<head> depends-on pipeline:<id>`（run 根）。stage-snapshot **零边**（E1 实证:status 快照无推进史——强建 8 条 sequence 边即 plan risk 2 的「纯 sequence 噪音」;有史才建链）。
  - **provenance（E11 同构）**：全部节点/边 `{actor: RUN_IMPORT_PRINCIPAL, action: "import", time: <导入时刻/注入>, source: <input 标识>}`——source 由调用方传（fixture 标识 / 文件路径+version）;role-map 的 source=snapshot.version 同构 → run-import source = 样例来源标识（fixture 名或 `${path}#${pipelineId}`）。**time 注入保证确定性**（role-map 惯例：测试注入 FIXED_TIME）。
  - **确定性**：节点序按 parsed.events 序（run 根最先）;边序按 events 序;重复导入同图 → gate conflict 拒（DuplicateWriteError，非 upsert——role-map 重导语义 E11 延续）;单 run 单 tx commit。

### D3 coordination——**有则加、无则省；gate 布尔不进 coordination**

| 候选 | 方案 | 评 |
|---|---|---|
| A 现面零 coordination（选） | 现 20 run 无 executor/authorization 字段（E7）→ assigned-to/verifies **无 domain 实体可指**，本版渲染不产 coordination 边;解析器对含 `codeAgent`/`authorization` 键的未来面**宽容忽略**（进入 warnings「coordination keys present but unsupported」） | 不发明实体:agent 节点只能是 role-map 锚点（跨 adapter 语义耦合）或 run 作用域新 agent（E1 无数据）——两者都非「真实记录」;缺失是数据面缺口非实现缺口 → 记 L1b |
| B 为 gate 布尔建边/状态 | gateChecked/gatePassed → 节点 status/边 | 布尔是 **process 元数据**非 agent 关系;落图即语义污染（status="gate_passed" 与 stage.status 混槽,E8 无槽位）;演进史价值在 process 审计非终态图 |

- **定案**：gateChecked/gatePassed **降级忽略**（parse 不产、render 不画）;真实含 codeAgent/authorization 的记录 → 解析层记 warning,渲染层零产——「有则加」的 support 声明 = 文档 + warning,不做半实现。L1b 缺口报告（D5）列明「要富 coordination 需 devclaw 补:executor/codeAgent、commit artifact、authorization 记录字段」。

### D4 principal + gate——**`RUN_IMPORT_PRINCIPAL` 白名单 + default-deny（role-map D4 同构）**

| 候选 | 方案 | 评 |
|---|---|---|
| A 新 principal + 白名单（选） | `RUN_IMPORT_PRINCIPAL = "role:run-import-adapter"` 模块常量;`runImportPermissionRules(): [{id:"run-import-add", principal: RUN_IMPORT_PRINCIPAL, subject:"*", action:"add-*", allowed:true}]`;写经 `GovernedWriteGate + DefaultPermissionChecker(白名单) + DEFAULT_INVARIANTS`;他 principal 同 ops 全拒测试;fixture 锁（E11 全套） | 与 role-map 完全同构——测试/文档/工具面惯例复用;principal 永不出现在写参数/快照字段（族规） |
| B 复用 role-map principal | role:graph-gov-adapter 一主两用 | adapter 身份混同（谁导的图无法区分）——provenance 审计价值归零 |

- **落 gate 形态**：`generateRunWrites` 纯产 writes（E11）;调用方（测试/示范）`gate.guarded({principal: RUN_IMPORT_PRINCIPAL})` 单 tx 提交;audit 自动记（gate 通道）。重导（同 pipelineId 再导入）→ conflict 拒,首导完整保留。
- **默认降级安全**：导入只经 role-map 同款白名单 gate;不放「宽松 gate」旁路——schema/permission/invariant/conflict 四查全过（task 节点/边全在 PREDICATE_DEFS 内）。

### D5 渲染/叙述与 prove——**导入后可查证明 + 示范叙述 + L1b 字段缺口报告**

| 候选 | 方案 | 评 |
|---|---|---|
| A querySubgraphs + traceEvidence 实证 + 报告（选） | 示范 = 库面测试断言:① `querySubgraphs(store, {centers:[pipeline:<id>], view:"task", hops: 深})` 输出含全链 depends-on triples（subject/predicate/object 值点检）;② `traceEvidence(store, {node:"pipeline:e2e-full:git-commit"})` → provenance `{actor: RUN_IMPORT_PRINCIPAL, action:"import", source:<fixture>}`（E13 现成面）;③ audit:导入后 gate 写史 1 tx = add-node×N+add-edge×M 条,principal 同值。示范叙述 = 测试侧 render（`# e2e-full run: 13 子阶段推进链,当前 git-commit` — determinism 由 querySubgraphs text 保） | 全部复用现有只读面零新 API;叙述「长什么样」= 文档给真实查询输出样例 + 测试锁定形状 |
| B 新叙述 API | 再造 run 摘要渲染 | 非 goal;单 run 图查询已够示范 |

- **prove 样例叙述（文档固定形态,测试锁）**——e2e-full 导入后：
  ```
  querySubgraphs view:task hops:3 center:pipeline:e2e-full
  → pipeline:e2e-full (task) ; pipeline:e2e-full:requirements depends-on pipeline:e2e-full
    pipeline:e2e-full:architecture depends-on pipeline:e2e-full:requirements
    … 12 链边 + 13 事件节点
  traceEvidence node:pipeline:e2e-full:git-commit → created by role:run-import-adapter [import] source:e2e-full.json
  ```
- **L1b 字段缺口报告（T4 产出）**：`docs/design/claw-graph-v0.9-run-field-gap-report.md`（design 目录已 tracked;docs/analysis 保持 untracked 惯例不破）——实测驱动清单:「富 coordination 需 devclaw 补 executor/codeAgent + commit-artifact + authorization」;「叙述需 note/reason 槽位」;「快照覆盖史（E2）需 stageHistory 累积或 sidecar」→ L1b 决策依据。

## 2. Non-Goals（本版明确不做）

- ❌ 不动 devclaw harness（记录增强 = L1b 单独迭代;本版只读真实记录 + claw-graph 侧 adapter）
- ❌ 富 coordination/agent 归属（现记录无 executor,E7;有则加的 support 声明只到 warning,不做半实现）
- ❌ 跨 run 合并图/连续史查询（单 run 导图;多 run 图谱 future——plan §2 breakup 不做）
- ❌ fault-recovery/evolution 语义（charter Non-Goal 延续;导入即终态渲染,无演进）
- ❌ 模型变更:task/agent/artifact + PREDICATE_DEFS 零动;只产 task 视图（depends-on）+ run 根
- ❌ 无限 schema 适配:支持面 = 三型（E1/E3/E4+E5 子面）+ unknown 宽容跳过,不加面外特判
- ❌ note/gate 布尔/version 等进 attrs（E8 无槽位;宽容丢弃,缺口归 L1b 报告）

## 3. Exports（index umbrella,v0.7 红线⑤延续;core 零新 dep）

`src/index.ts` 追加（无新子路径;模块文件 src/run_import.ts 单文件）:
- value: `parseDevclawRun`、`generateRunWrites`、`RUN_IMPORT_PRINCIPAL`、`runImportPermissionRules`
- type: `RunShape`、`RunEvent`、`RunParseResult`
- fixture 样例（role-map DEVCLAW_ROLE_MAP_SNAPSHOT 同构,E11）: `DEVCLAW_RUN_FIXTURES`（stage-snapshot/substage-chain/stage-history 三型内嵌镜像,源路径+抓取日期注于文件头）
  - fixture 内嵌形态:先问「fixture 是 raw run JSON 还是 parsed」→ **raw JSON**（parse 层吃 raw,fixture 喂 parse —— E2 覆盖式漂移由内嵌副本免疫）;`DEVCLAW_RUN_FIXTURES = { stageSnapshot: rawJson, substageChain: rawJson, stageHistory: rawJson }`

## 4. 测试清单（T2–T4 随行,全量基线 225 应零红）

| 文件 | 覆盖 |
|---|---|
| tests/run-import-parse.test.ts（新） | 三面检测正确（含同面不同深 E6:1/5/12 条）;stages 数组面归 stage-history;pipelineId 缺失 → ok:false errors;timestamp ms→ISO;from:"" 起点;缺 gate 键降级;未知顶层键忽略;shape=unknown 不炸 |
| tests/run-import-graph.test.ts（新） | fixture 三型经 gate 全提交（principal=RUN_IMPORT_PRINCIPAL audit 同值）;图形态:run 根 + 事件节点 id/attrs、链边方向（to depends-on from + 首事件 depends-on run）、stage-snapshot 零边;querySubgraphs view:task 全链可见;traceEvidence 单节点 provenance/source;**重导 conflict 拒非 upsert**;**default-deny:他 principal 同 ops 全拒**;确定性:同 raw 重复 generate deep-equal（time 注入） |
| tests/plugin-smoke.test.ts | 不动（无新工具面;read-only 无新增）——零 break 对照由全量基线保 |
| gov-guard.test.ts | 不动（零新 dep） |

## 5. 风险

| # | 风险 | 缓解 |
|---|---|---|
| 1 | 异构 schema 爆炸（plan risk 1） | 支持面 = 实测三型（E 表直读锁定）+ unknown 宽容跳过;fixture 锁面;不加无限适配（Non-Goal） |
| 2 | 推进链建成无意义图（plan risk 2） | D2 裁决:有史（stageHistory/subStageHistory）才建链;stage-snapshot 零边（status 快照不伪造序）;run 根作查询 center |
| 3 | stage 锚点命名冲突（plan risk 3） | pipeline-run 作用域 id（E10）;与 role-map 同仓共存测试（双导入不撞名,可选） |
| 4 | 覆盖式记录缺细节（plan risk 4） | 预期内;缺口报告（D5）供 L1b;本版记「能导出到什么程度」（fixture 断言锁） |
| 5 | core 硬 dep | 零新 import（parse/render 纯函数）;gov-guard 干净态延续 |
| 6 | fixture 漂移（E2 实时文件） | **内嵌副本**（DEVCLAW_RUN_FIXTURES raw JSON 镜像）+ 头注释源路径/日期;刷新即镜像 → 断言全绿即可证面稳 |
| 7 | 时间戳/序假设 | 链序取 from 序列序（非时间排序）,timestamp 仅渲染;单条残缺降级 |

## 6. 任务拆解（T2–T6,每 T ≤2 文件 + tests 随行,完成即报）

| # | 任务 | 文件 | 验收要点 |
|---|---|---|---|
| T2 | parse 层 | src/run_import.ts（parseDevclawRun + 类型 + DEVCLAW_RUN_FIXTURES 内嵌）+ tests/run-import-parse.test.ts | 三面检测/宽容降级/关键缺如报错/时间转换;fixture 头注释源+日期 |
| T3 | 渲染 + 落 gate | src/run_import.ts 增量（generateRunWrites + RUN_IMPORT_PRINCIPAL + runImportPermissionRules）+ tests/run-import-graph.test.ts | D2 图形态全断言;经 gate 提交;querySubgraphs/traceEvidence 可查;重导 conflict;default-deny;确定性 |
| T4 | 示范叙述 + 缺口报告 | tests/run-import-graph.test.ts 增量（示范查询/叙述形状）+ docs/design/claw-graph-v0.9-run-field-gap-report.md | 叙述输出锁定;报告列 executor/commit-artifact/authorization/note 槽位缺口（L1b 决策依据） |
| T5 | version 0.9.0 | package.json（npm version --no-git-tag-version）+ openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头 + CHANGELOG + docs/releases/release-notes-v0.9.0.md + src/index.ts umbrella | 新旧全绿;notes 当版单 H1 compare v0.8.0...v0.9.0（>500B 英文含 Release Highlights）;dist 一致 + tarball dry-run |
| T6 | README | README.md | run-import 用法 + 支持 schema 三面 + L1b 关联段 |

## 7. 版本正位与收尾

- v0.9.0 版本四处（T5 release commit 一次动）:package.json + openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头（当前全 0.8.0——v0.8 已正位,无遗留）。
- exports 与 build 后 dist 一致核验（index umbrella）;tarball dry-run（files 白名单含新模块——dist/src/ 下自动纳入）。
- 全量 vitest（225 基线 + 新增）全绿;勿留红中间态。
- HEAD 推进 main;design commit 先行（本文件）→ 投 inbox-design-review;实现 T2–T6 每 T commit 独立,release bump 归 T5 commit。

## 8. 流程状态

- [x] PLAN（Friday,commit 63db38d）
- [x] detailed-design（Jarvis）← 本轮
- [ ] **design-review（Friday）**
- [ ] 实现 T2–T6 → code-review → Edith 独立验收 → v0.9.0 发布（L1b 基于 field-gap 报告另立项）
