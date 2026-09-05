# claw-graph v0.10 Detailed Design — Executor Consumption(subStages → coordination)

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-05
**PlanRef**: `docs/plan/v0.10-executor-consumption-plan.md`(commit `db501f1`)
**TaskRef**: `inbox/inbox-code/task-v0100-detailed-design-20260905.md`
**状态**: detailed-design(Jarvis),待 Friday design-review

---

## 0. 背景与实证(E 表,实读 claw-graph v0.9 src + devclaw v9.8.0 真实输出语义)

| 实证 | 结论 | 位置 |
|---|---|---|
| E1 | v0.9 `shapeOf` 4-face detector:`subStageHistory → substage-chain` / `stages` 对象 → stage-snapshot / `stageHistory` → stage-history / 皆无 → unknown;**`subStages` 键不识别**;RunEvent `{name,status?,at?,precedes?}` 无 executor 槽 | claw-graph `src/run_import.ts` L32-57/L140-154 |
| E2 | **v9.8.0 两文件两形态**:`.devclaw/pipeline-state.json`(mirror 面)= `pipelineId/currentStage/previousStage/stageHistory/currentSubStage/updatedAt` + 条件镜像 `subStages`——**有顶层 subStages 且无 subStageHistory**;`processesDir/{pipelineId}.json`(全量面)= SubStageState 全量——**subStageHistory 与 subStages 两键并存** | devclaw `StatePersistence.syncToProject` L63-88(9.8.0)+ `SubStageState`(types.ts,9.8.0) |
| E3 | **无真实 9.8.0 文件在野**:devclaw 自家 `.devclaw/pipeline-state.json` 为 v9.7.0 产物(`stages` 值**内嵌** subStages 键、无 executor,顶层无 subStages——旧 hook 结构,`RELEASE: {status,subStages:{git-commit:{status}}}`);`~/.openclaw/processes` 全扫无顶层 subStages(devclaw 测试全走 tmpdir)→ **顶层形态权威源 = devclaw v9.8.0 代码真实输出语义**(T3/T4 测试断言过的镜像形态,2026-09-05)——fixture 内嵌副本据此 | devclaw `.devclaw/pipeline-state.json` 直读(2026-09-05);`~/.openclaw/processes/*.json` 全扫 |
| E4 | subStages 条目形态 `{status: "pending"/"completed"/"failed", executor?: string, completedAt?: number}`;executor 值域 = SubStageRegistry executor 字段 = **process `Role` 型六值之一**:`"friday"|"jarvis"|"test"|"observe"|"karen"|"peter"`(实际定义序产出五值,friday/jarvis/test/karen/peter) | devclaw `src/process/types.ts` L79 + SubStageRegistry |
| E5 | **executor↔persona 命名断裂(plan 未预见,本版实证)**:claw-graph role-map persona id = `PERSONA_TO_ROLE` keys = `{friday,jarvis,edith,karen,peter}`(5 人);devclaw process executor 值域含 **`test` 无 `edith`**(反之 persona 无 test)→ **executor `test` 无 persona 对应**;devclaw `legacyToCanonical` 已声明同构:`test ≡ edith ≡ Tester`(同 canonical)→ 桥接语义现成 | devclaw `permissions/role.ts` L10-16/L60-63 vs `process/types.ts` L79 |
| E6 | agent 节点 schema `{name: 必填, role?}` additionalProperties:false;`assigned-to` = task→agent,**view: coordination**;persona 节点 role-map 产出形态 `persona:friday` attrs `{name:"Friday", role:"Architect"}` | claw-graph `src/model.ts` L81-96/L127 |
| E7 | **冲突语义(无幂等路径)**:store `addNode` 同 id → 无条件 `DuplicateWriteError`(无 deep-equal skip);gate 捕获 → `tx.rollback()` 全拒(单 tx 一个冲突 = 全部回滚);**边无 dangling 端点检查**(仅 (from,to,predicate) 重复才拒)——「仅建边(悬挂)」技术上可写、gate 不拒 | claw-graph `src/store.ts` L129/L138;`src/gate.ts` L148/L167 |
| E8 | 重导语义 = **conflict 拒非 upsert**(role-map v0.7 fixture 锁 + run-import v0.9 锁都有断言) | `tests/role-map.test.ts`、`tests/run-import-graph.test.ts` |
| E9 | 写面惯例:纯产 `{nodes,edges}` + `gate.guarded({principal})` 单 tx addNode/addEdge/commit;provenance 预置 `{actor, action:"import", time 注入, source}`;查询面 `querySubgraphs(center/hops/view)`/`serializeSubgraph`/`traceEvidence` 现成 | `src/role_map/role-map.ts`、`tests/role-map-coordination.test.ts` |
| E10 | umbrella 现导出 run_import 全部(RunShape/RunEvent/RunParseResult/parse/generate/principal/rules/fixtures)——新增 face 只需扩 union 面,零新子路径 | `src/index.ts` L115-116 |

## 1. 裁决

### D1 detector 序(兼容 v0.9)——**第 5 face `executor-ledger`,插在 subStageHistory 之后、stages 之前**

| 候选 | 方案 | 评 |
|---|---|---|
| A **`subStageHistory` > `subStages` > `stages` > `stageHistory`**(选) | subStages 是对象且值(stage 桶)内条目含 `{status}`(executor 可选)→ `executor-ledger` | E2 实证:两文件两形态——全量面 subStageHistory+subStages **并存** → 先命 subStageHistory = substage-chain(v0.9 行为保,**同输入文件解析输出逐字节不变**);mirror 面只有 subStages → executor-ledger。executor 信息只在 mirror 面(全量面吃 substage-chain,executor 不消费——文档注明,同 run 消费 mirror 文件即得 executor) |
| B subStages 最优先 | 并存文件吃 executor-ledger | 破坏 v0.9 对 processesDir 文件的既有输出(回归红);全量面事件源 subStageHistory 史更完整(含 gate 布尔过渡) |

- **检测细节**:`isRecord(raw.subStages)` 且至少一个 stage 桶值为对象、内含任一条目值 `isRecord` 且 `typeof v.status === "string"` → face 命中。空 subStages `{}`(devclaw v9.7.0 文件顶层若出现空对象,`stages` 面优先?——空桶无 status 条目 → **不命中**,落 stages/unknown 判定,宽容)。
- **与 stages 并存**(真实 v9.8.0 mirror 旧文件保留 stages 键):subStages 先命 → executor-ledger(stages 信息降级不读——宽容忽略,同「未知键静默」哲学;runStatus 仍取 raw.status 有则)。**devclaw 真实新文件无 stages**(纯镜像键),并存是旧文件 + 新 run 镜像的过渡态。
- **零回归锁**:旧四面 fixture 喂 parse → 输出(shape/events/warnings)与 v0.9 **逐字节 deep-equal**(回归测试锁定)。

### D2 canonical——**RunEvent +`executor?: string`;事件序 = stage 定义序 + stage 内键序(规则序)**

| 候选 | 方案 | 评 |
|---|---|---|
| A **定义序**(选) | stage 桶序 = devclaw `STAGE_ORDER` 9 行(PLAN→…→GOVERN,文档常量);stage 内 = 对象键序 = devclaw `SUB_STAGE_DEFINITIONS` 定义序(镜像 JSON 保序,registry 静态序)→ 与 v0.9 stage-snapshot「对象键序 = devclaw stage 定义序」哲学同:规则序非时间序 | timestamp 不必单调仍稳(真实推进单调,但定义序免疫时间抖动);确定性 parse 纯函数(零状态) |
| B completedAt 时间序 | 需跨桶排序 + 时间转换失败降级 | 与 snapshot 哲学分裂;completedAt 是数字 epoch,事件 `at` 渲染仍需转换——时间只作 `at`,不作序 |

- **事件产成**:每 stage 桶 × 每 substage 条目 → 一个事件:`{name: substage 名, status: 条目.status, executor?: 条目.executor, at?: epoch→ISO(条目.completedAt)}`。completedAt 缺失/转换失败 → at 省略 + warning(snapshot 同款宽容)。status 缺(异常条目)→ 事件仍建、status 省略(v0.9 宽容哲学);**缺 executor**(devclaw 旧条目/半 L1b)→ 事件仍建、executor 省略 + warning(`executor missing for <name>`;T2 验收明示降级语义)。
- 事件 id = `pipeline:<id>:<name>`(v0.9 命名面,无子路径新面)。**precedes 不产**(subStages 是状态快照非史链——每步只 mark 两条目,链无法可靠重建;与 v0.9 stage-snapshot 零边哲学一致)。
- **run 根节点照旧**(attrs {name} + raw.status 有则)。executor-ledger 面:链边零产,coordination 边产(D3)。

### D3 coordination 建模(最重)——**自建 persona 节点(默认)+ `opts.personaNodes:false` 组合模式 + 冲突接受**

| 候选 | 方案 | 评 |
|---|---|---|
| A 仅建边(悬挂) | assigned-to 边 → persona 端点不产 | E7 实证:store **无 dangling 检查**,gate 不拒——悬挂可写但 coordination 查询端点断裂(hop 到空),图语义破损;任务书问法预设「gate 拒」与实证不符——如实记录:悬挂非 gate 拒,是查询断裂 |
| B store 幂等(deep-equal skip) | 同 id 同 attrs 跳过 | 需改 store.txAddNode + 全 gate 写路径;**破坏 v0.7 role-map + v0.9 run-import 重导 conflict 测试锁**(E8:同快照重导 = 静默成功,非 upsert 承诺破裂);自建 attrs 与 role-map attrs 不同(name/role 差异)→ 仍 conflict,skip 形同虚设 | 弃 |
| C **默认自建 + 组合 opt(选)** | `generateRunWrites(parsed, opts?)` 扩 `opts.personaNodes?: boolean`(default `true`):executor-ledger 面产 `pipeline:<id>:<substage> assigned-to persona:<personaId>` 边 + **自建 persona agent 节点**(persona id = EXECUTOR_TO_PERSONA 映射,attrs `{name: 展示名}`);组合模式(role-map 已导同仓)传 `false` → 只产边,端点由 role-map 节点供应 | 自洽(default:run-import 单导即完整图——coordination 可查);组合不冲突(opt 剔除 persona 节点,只写边——边 key (from,to,predicate) 全新无撞);**冲突语义零改**(E8 锁保);幂等决策在调用方 = 纯函数零 store 依赖 |
| D 先查后写(写前查 store 剔 persona) | 调用方查现有 persona id | generateRunWrites 纯函数不能查 store;过滤逻辑落入每个调用方,分散 | 弃 |

- **persona id 映射 `EXECUTOR_TO_PERSONA`**(模块私有常量,5 行,头注「mirror devclaw permissions/role.ts PERSONA_TO_ROLE 语义;test≡edith 桥接,legacyToCanonical 同构」):
  ```ts
  { friday: "friday", jarvis: "jarvis", test: "edith", karen: "karen", peter: "peter" }
  ```
  - executor `test` → persona `edith`(E5:与 role-map persona:edith **同端点**——组合图 TEST substage 执行归属自然接 role-map 的 Tester persona;直用 `persona:test` 会造出 role-map 之外的陌生 agent,组合语义分裂)。
  - 未知 executor(未来值/脏值)→ 不产 persona 节点、不产 assigned-to 边 + warning(`unsupported executor <v>; coordination edge omitted`)(fail-closed 不发明端点)。
- **自建 persona attrs**:`{name: 展示名}`(Friday/Jarvis/Edith/Karen/Peter,同表第二列)——**role 不产**:executor 面无 canonical(映射只有 id/展示名,无 role 源;agent.role? 可选,E6)——缺数据诚实省(与 v0.9 D3「无则省」哲学同源);role-map 组合场景 role 由 role-map 节点供(先导序,D 下述)。展示名表 = `{friday:"Friday", jarvis:"Jarvis", test:"Edith", karen:"Karen", peter:"Peter"}`。
- **冲突语义定案 = 接受 conflict**(任务书选项 A):同仓组合序约束——
  - **role-map 先导(推荐常态)→ run-import `personaNodes:false`**:只写 task 链 + assigned-to 边,端点 = role-map 已建 persona(attrs 含 role)——委托链 + 执行归属同图 ✓
  - run-import 先导(默认自建)→ role-map 后导:persona 同 id 二次 add → **conflict 拒(全 tx rollback)**——文档:role-map = persona 权威源,同仓先导其一;重导拒非 upsert 家族一致性(E8)。同 id attrs 相同也拒(store 无 deep-equal,E7)。
  - 单仓 run-import 重导(同 pipelineId 二次导入):task 节点撞 → conflict 拒(v0.9 锁保)。
- **缺 executor 降级**:事件无 executor → 无 assigned-to 边 + warning(D2)——协调边「有 executor 才建,无则省」。

### D4 prove——**组合示范查询 + traceEvidence**

| 候选 | 方案 | 评 |
|---|---|---|
| A querySubgraphs coordination hops + traceEvidence(选) | 示范 = 测试断言 + 文档固定形态:① role-map 先导 + run-import(personaNodes:false)同仓 → `querySubgraphs(store, {centers:[pipeline:<id>], view:"coordination", hops:2})` 输出含 `pipeline:<id>:detailed-design assigned-to persona:jarvis`(hops2:task→persona 直达);role-map 委托链同图可见(`persona:jarvis has-capability role:Coder` 等 hops 达);② traceEvidence(store,{node:pipeline:<id>:detailed-design}) → provenance `{actor: RUN_IMPORT_PRINCIPAL, action:"import", source:<fixture>}`;assigned-to 边 trace → 同 principal;③ 单导(run-import 默认自建)→ coordination hops2 含 persona 节点 → role 缺席 attrs 如实;④ audit 单 tx | 全复用 E9 现成只读面,零新 API |
| B 新叙述 API | 再造 run 摘要渲染 | 非 goal;单 run 查询已够示范 |

- **prove 样例叙述(文档固定形态,测试锁)**:
  ```
  querySubgraphs view:coordination hops:2 center:pipeline:pipe-l1b
  → (pipeline:pipe-l1b:detailed-design assigned-to persona:jarvis)
    (persona:jarvis has-capability role:Coder)          # role-map 先导同仓组合
  traceEvidence node:pipeline:pipe-l1b:detailed-design → created by role:run-import-adapter [import] source:executor-ledger fixture
  ```

### D5 fixture——**v9.8.0 真实形态内嵌副本 ×2 + 源注**

| # | fixture | 内容 |
|---|---|---|
| F1 | `executorLedger` | devclaw v9.8.0 `.devclaw` mirror 面原始 JSON 内嵌:推进至 CODE/design-review 的 run(pipelineId/currentStage=CODE/previousStage=PLAN/stageHistory[2 条]/currentSubStage=design-review/**subStages{PLAN:3×{completed,friday,completedAt}, CODE:5×{detailed-design completed jarvis, design-review pending friday, implementation/code-review/unit-test pending}}**/updatedAt)——形态与 devclaw `SubStageOrchestrator` L1b 测试断言产出逐字段一致 |
| F2 | `executorLedgerDegraded` | 同面但 subStages 条目**缺 executor**(半 L1b/旧条目)→ parse 事件仍建 + warning;无 assigned-to 边 |

- 头注释标注:源 = devclaw v9.8.0(90b0b38c)代码真实输出语义(StatePersistence.syncToProject 条件镜像 + SubStageOrchestrator.markSubStage 全 stage 预填产物),2026-09-05 mirror;E2/E3 注明两文件两形态 + 无在野文件原因。raw JSON(parse 吃 raw 惯例延续)。`DEVCLAW_RUN_FIXTURES` 增两键(interface 扩)。

## 2. Non-Goals(本版明确不做)

- ❌ 不动旧四面行为(v0.9 兼容承诺:同输入文件输出逐字节不变;D1 序保)
- ❌ 改 PREDICATE_DEFS/NODE_TYPES(assigned-to task→agent 已在 E6);改 store/gate(冲突语义零改 E8)
- ❌ reviewer/approver(v9.8.0 未记);artifact/commitRef(devclaw 侧缺口未补)
- ❌ role-map persona 权威源复制(role 不产 D3;canonical role 归 role-map)
- ❌ 跨 run 合并/多 run 图谱(future);core 零新 dep;exports 零新子路径(E10)
- ❌ `processesDir` 全量面消费 executor(该面吃 substage-chain v0.9 行为;executor 消费面 = mirror 文件——文档注明)

## 3. Exports / 签名面

- `RunShape` union 增 `"executor-ledger"`(type 面,自然随 index umbrella);`RunEvent` +`executor?: string`;`generateRunWrites` opts 扩 `personaNodes?: boolean`。**零新 export 常量**(EXECUTOR_TO_PERSONA/展示名表模块私有;RunShape 扩即面——任务书「新增面无新 export 需求则说明」✓ 说明如上)。

## 4. 测试清单(T2–T5 随行,258+ 基线零红)

| 文件 | 覆盖 |
|---|---|
| tests/run-import-parse.test.ts(增) | executor-ledger 面检测(subStages 命面;空 {} 不命;stages+subStages 并存 → executor-ledger;subStageHistory+subStages 并存 → substage-chain);事件序 = 定义序(跨桶 PLAN→CODE);completedAt→ISO at;缺 executor → warning + 事件建;缺 status 宽容;F1/F2 fixture;**旧四面 fixture 输出逐字节 deep-equal 回归锁** |
| tests/run-import-graph.test.ts(增) | 单导默认:persona 节点(EXECUTOR_TO_PERSONA test→edith attrs {name:"Edith"} 无 role)+ assigned-to 边(task→persona)+ 边方向;personaNodes:false 只产边;未知 executor → 无 persona 无边 + warning;缺 executor → 无 assigned-to 边;重导 conflict;role-map 先导 + run-import(false)同仓组合(委托链 + assigned-to 同图)与逆序(role-map 后导 conflict 文档断言);querySubgraphs coordination hops2;traceEvidence provenance;audit 单 tx;确定性 deep-equal(time 注入) |
| tests/role-map.test.ts / gov-guard / plugin-smoke | 不动(冲突语义锁保;零新 dep) |

## 5. 风险

| # | 风险 | 缓解 |
|---|---|---|
| 1 | detector 序破坏 v0.9(plan risk 1) | E2 实证定序(subStages 后于 subStageHistory);旧四面 fixture 输出逐字节回归锁 |
| 2 | persona 双导冲突(plan risk 2) | D3-C:组合 opt personaNodes:false;冲突接受文档(先导 role-map);组合两序测试锁 |
| 3 | executor 语义 = 规则非实测(plan risk 3) | v9.8.0 已声明(权限硬拦);文档沿用「授权执行者」诚实边界;缺 executor 降级宽容 |
| 4 | scope 蔓延(reviewer/artifact) | Non-Goal 卡死;devclaw 没记的不消费 |
| 5 | persona attrs 双源漂移(run-import 自建 vs role-map) | 自建仅 {name} 不产 role;EXECUTOR_TO_PERSONA 头注 devclaw 源;role-map = canonical 权威(组合先导) |
| 6 | processesDir 全量面吃不到 executor | 文档注明(executor 消费 = mirror 文件;v9.8.0 镜像语义 = devclaw 主链产出) |

## 6. 任务拆解(T2–T5,每 T ≤2 文件 + tests 随行)

| # | 任务 | 文件 | 验收要点 |
|---|---|---|---|
| T2 | parse:executor-ledger face + RunEvent.executor + EXECUTOR_TO_PERSONA + fixtures F1/F2 | src/run_import.ts + tests/run-import-parse.test.ts | D1 序(两键并存归 substage-chain);定义序事件;缺 executor 降级 warning;fixture 头注源;旧四面逐字节回归锁 |
| T3 | render:assigned-to 边 + persona 节点(opts.personaNodes)+ 组合 | src/run_import.ts 增量 + tests/run-import-graph.test.ts | F1 导入节点/边计数;test→edith 端点;单导自洽/组合 false;重导 conflict;role-map 两序组合;determinism |
| T4 | prove 示范 + notes/README 增量 | tests/run-import-graph.test.ts 增量 + README.md | coordination hops2 叙述锁;traceEvidence;README executor 段 |
| T5 | version 0.10.0 四处 + CHANGELOG + notes + exports 回归 | 版本四处 + CHANGELOG + docs/releases/release-notes-v0.10.0.md | 全绿(258+);notes 单 H1 compare v0.9.0...v0.10.0(>500B 英文含 Release Highlights);dist 一致 + tarball dry-run |

## 7. 版本正位与收尾

- v0.10.0 版本四处(T5 release commit 一次动):package.json + openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头(当前全 0.9.0——v0.9 已正位,无遗留)。
- exports 与 build 后 dist 一致核验(index umbrella);tarball dry-run。
- 全量 vitest 全绿勿留红;HEAD 推进 main;design commit 先行(本文件)→ 投 inbox-design-review;实现 T2–T5 每 T commit 独立,release bump 归 T5 commit。**L1 链收官版**。

## 8. 流程状态

- [x] PLAN(Friday,commit db501f1)
- [x] detailed-design(Jarvis)← 本轮
- [ ] **design-review(Friday)**
- [ ] 实现 T2–T5 → code-review → Edith 独立验收 → v0.10.0 发布
