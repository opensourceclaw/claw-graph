# claw-graph v0.8 Detailed Design — Evidence Trace（who-when-what 实体证据查询 + provenance 携带）

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-04
**PlanRef**: `docs/plan/v0.8-evidence-trace-plan.md`（commit `0ce8039`）
**TaskRef**: `inbox/inbox-code/task-v080-detailed-design-20260904.md`
**Pipeline**: pipeline-clawgraph-v080

---

## 0. 背景与实证（E 表，复核 task 书勘察 + 源码实读）

| 实证 | 结论 | 位置 |
|---|---|---|
| E1 | `serializeSubgraph`/`querySubgraphs` 输出 `Triple{subject,predicate,object,hop}`——构造于 `filterTriples`，**provenance 被丢弃**（Edge 对象在手边但 map 只取 4 键） | src/query.ts L125-140（`filterTriples.map`） |
| E2 | `queryLineage` 输出 `LineageEdge{subject,predicate,object,depth}`——同型丢弃，只沿 **active** 出边（`e.status !== "active"` continue） | src/lineage.ts L27-33/L62-68 |
| E3 | `audit.readAudit` 独立 append-only 通道：`AuditEntry{seq,time,principal,action,entity,before?,after?}`；`entity` 即 `subjectOf` 形态 `node:<id>` / `edge:<from>:<to>:<predicate>`；InMemory/Sqlite 同接口，entity glob 支持 | src/audit.ts L19-33/L107-166 |
| E4 | node/edge 实体 provenance `{actor,action,time,source?}`（model.ts L17-22）**在图上但零查询面**——三件套均不带（Gap 本体） | model.ts + query.ts + lineage.ts |
| E5 | **update 不重写 provenance**：`txUpdateNode`/`txUpdateEdge` 只 patch attrs/status+confidence，provenance 原样保留 → 实体 provenance = **创建/导入身份**（who created），**非最后修改者**；「最后谁改的 + 改前/改后」只有 audit 能答 | src/store.ts L146-163 |
| E6 | 既有断言面形态（门控必要性实证）：`query.test.ts` L144 双输出 `toEqual` 比对、L155 text 行比对、`plugin-smoke` L280 具名 triple 数组（三字段对象）、query-multicenter 字段映射——若 Triple 恒带新必填键，凡对**完整对象**的 `toEqual` 断言即 break；带 **undefined 可选键**与无键 `toEqual` 相等（vitest 忽略 undefined），但**带值键必 break** | 各 tests |
| E7 | **target 冒号歧义**：node id 家族含冒号（`persona:friday`/`role:Architect`/`stage:PLAN`，v0.7 C2 锚点）→ `from:to:predicate` 冒号 join 单串**不可安全逆解析**（`persona:friday:role:Architect:has-capability` 无唯一边界）→ 实体目标必须**结构化**；冒号串只作展示/audit entity（无解析需求） | model.ts NodeId + v0.7 role_map id |
| E8 | role-map 样例现成证据：v0.7 导入图全实体 `{actor:"role:graph-gov-adapter", action:"import", time, source:"v9.0.0-rc.25"}` + 33 audit 条（principal 同值）——evidence 库面实证素材 | role_map + role-map.test |
| E9 | 工具面结构：openclaw 6 tools（register 尾序日志 `(6 tools)`）+ pi `graphTools` 6 镜像（schema 双份 JSON.stringify 等值断言防 drift）；v0.6 只读硬项手法 = execute 前后「全图快照恒等 + audit 零增」；`graph_audit_read` 现可直接读 entity | src/plugin.ts L30x-36x、pi_plugin/index.ts、plugin-smoke.test L232-253 |
| E10 | 渲染/预算惯例：`renderLines` 行渲染 + `maxTokens`（chars/4 预算）确定性截断；audit `limit` 默认 1000 | query.ts L142-161、audit.ts |
| E11 | exports 走 index umbrella（v0.7 红线⑤延续）；deps 零 claw-*（gov-guard 干净态）延续 | src/index.ts、gov-guard.test |
| E12 | pi runtime 为**模块级单例**跨 it 共享（v0.6 教训：audit 绝对计数断言需先跑/相对计数） | tests/plugin-smoke.test.ts |

## 1. 裁决

### D1 evidence 查询原语形态——**`traceEvidence(g, target, opts?)` 独立模块 src/evidence.ts**

| 候选 | 方案 | 评 |
|---|---|---|
| A 独立 evidence 查询 | 新 `traceEvidence`，target 结构化（`{node: id}` / `{edge:{from,to,predicate}}`），返回中心实体证据 | **选**。E4 Gap 本体是「实体证据无查询入口」——独立查询面直接补 Gap，**零动既有结构**；E7 结构化 target 无歧义；与 audit `subjectOf` 展示串互转无损（见 D1 返回） |
| B 复用图查询面扩展 | 只靠 D2 的 provenance 携带（子图/lineage 遇边带证） | 携带面覆盖「遍历途中」，不覆盖「给定单实体答 who-when-what + audit 史」；且无审计交叉位 |

- **API 定案**（src/evidence.ts，纯读零写）：
  ```ts
  type EvidenceTarget = { node: NodeId } | { edge: { from: NodeId; to: NodeId; predicate: EdgePredicate } };
  interface TraceOptions { includeAudit?: boolean; auditLimit?: number; maxTokens?: number; }
  interface EntityEvidence {
    target: string;                       // subjectOf 展示形态 "node:x" / "edge:a:b:pred"（与 audit.entity 同构）
    kind: "node" | "edge";
    found: boolean;                       // false = target 不存在（不 throw；含原因叙述）
    provenance?: Provenance;              // E5：创建/导入身份（图上现驻值）
    entity?: Node | Edge;                 // 当前实体（attrs/status/confidence + id/predicate）
    audit?: AuditEntry[];                 // includeAudit 时：readAudit({entity: target 精确}) 按 seq
    text: string;                         // D5 叙述（确定性行序；maxTokens 截断）
    truncated: boolean;
  }
  function traceEvidence(g: GraphStore, target: EvidenceTarget, opts?: TraceOptions): EntityEvidence;
  ```
- **target ↔ subjectOf 互转**：`target` 内部同构 audit 展示串；工具面参数取结构化字段（见 D4）。未找到实体 → `found:false` + 叙述原因（如 dangling edge 端点/不存在），**不 throw**（查询语义）。

### D2 provenance 携带方式——**Triple/LineageEdge 加可选 `provenance?` + `opts.includeProvenance` 门控（默认 false）**

| 候选 | 方案 | 评 |
|---|---|---|
| A 恒带可选字段 | Triple/LineageEdge 直接加 `provenance?: Provenance` 恒赋值 | 每条都有值 → 任何对完整对象的既有 `toEqual` 断言 break（E6 实证）——违反 PLAN Non-Goal「零 break」 |
| B **opts.includeProvenance 门控（选）** | `SubgraphQuery`/`SubgraphSetQuery`/`LineageQuery` 加 `includeProvenance?: boolean`（默认 false）；为 true 时 Triple/LineageEdge 附带 `provenance`（仍可选类型，absent 与 undefined 等价——`toEqual` 忽略 undefined 双保险） | 默认关 → 既有断言面/消费**零扰动**（E6：关时输出与 v0.7 逐字节一致，text 渲染面完全不动）；开时按需携带；每 triple 附一个对象引用（零额外遍历，性能可忽略——E1 边对象在手） |
| C 单独遍历不碰结构 | 新增 evidence 遍历管线 | 与 D1 重叠；「图查询面答 who-when-why」goal 2 落空 |

- **定案形态**：
  ```ts
  // query.ts / lineage.ts 增量（additive；text 渲染 renderLines 不动——provenance 不进叙述线，防 budget 语义漂移）
  interface SubgraphQuery { ...; includeProvenance?: boolean }   // 同 SubgraphSetQuery
  interface LineageQuery  { ...; includeProvenance?: boolean }
  interface Triple { subject; predicate; object; hop; provenance?: Provenance }
  interface LineageEdge { subject; predicate; object; depth; provenance?: Provenance }
  ```
- **语义**：`includeProvenance: true` 时，triple/lineage edge 附**源 Edge 的 provenance 原值**（不含 archived 过滤差异——lineage 只 active 现语义不动）。排序/hop/截断逻辑零改动（provenance 不参与比较键）。
- **break 验证（T3 验收硬项）**：全量既有 suite（190 tests）默认路径零改动全绿 + 新增「开/关输出形状」对照测试（关 = 与现形状逐键一致；开 = 每 triple 带 provenance 且与 store.getEdge 源值相等）。

### D3 audit 交叉核验——**纳入本版（`includeAudit`）**

| 候选 | 方案 | 评 |
|---|---|---|
| A 纳入（选） | traceEvidence 的 `includeAudit: true` → `readAudit({entity: subjectOf(target)})`（exact entity），返回 seq 升序 AuditEntry[]（before/after 前像后像含） | **E5 实证为硬需求**：实体 provenance 只答「谁创建」，「最后谁改 + 改了什么（before/after）」唯一来源是 audit——UC7 完整 who-when-what 必须并 audit；实现 = 一行 readAudit（InMemory/Sqlite 同接口），风险低；**分工定死**（下）：provenance = 创建/导入身份（实体上现驻值，不 guess）；audit = append-only 全写史（含 update 前像后像）；两者 principal 都以 WriteContext.principal 为准（族规延续） |
| B 留 future | 只答实体 provenance | "这条边谁改过"不可答——trace 名不副实；下次还要动 exports/tool |

- 语义重叠分工（PLAN risk 3 显式化）：
  - **provenance（实体驻值）**= who created/imported + action + time + source（更新不重写，E5）——「出生证」
  - **audit（append-only）**= 该实体**完整写史**：每次 add/update 的 seq/time/principal/action/entity + before/after——「履历」（可答最后修改者）
  - trace 叙述两者分节渲染（D5），不混称。

### D4 工具面——**加 `graph_trace`（openclaw + pi 双侧，7 tools）**

| 候选 | 方案 | 评 |
|---|---|---|
| A 新 tool `graph_trace`（选） | 双侧加 `graph_trace`：参数 `{kind:"node", id}` / `{kind:"edge", from, to, predicate}`（TypeBox Union，与 graphWriteParams 多形态惯例一致）+ `includeAudit?/auditLimit?/maxTokens?` → 包 `traceEvidence` 返回 | 语义独立（实体证据 vs audit 全史 vs 子图遍历），单 tool 职责清；只读面（D1 纯读 + audit 读）→ v0.6 只读硬项手法直接复用（E9）；append 尾序不动既有 6 tools 顺序/语义（v0.6 T2 惯例） |
| B 扩展 graph_audit_read | entity 参数 + 实体详情 | 语义杂糅（audit 是日志通道非图查询）；叙述/未找到语义无家 |

- **双侧一致性（T4 验收硬项）**：manifest `contracts.tools` 6→7 + register 日志 `(7 tools)`；pi graphTools 镜像 7 项 + schema 双份 JSON.stringify 等值断言；工具名单顺序断言 6 旧名序不变 + graph_trace 尾序（plugin-smoke + integration + sqlite_missing 三处名单同步——v0.6 T3′ 教训：commit 前全量回归）。
- **只读硬项**：graph_trace execute 前后「全图快照（hops 覆盖全 serialize triples）恒等 + audit 零增」（E9 手法；dump 不 tool 化设计延续）。
- role-map 导入图（E8）作 trace 实证样例：`graph_trace kind:edge from:persona:friday to:role:Architect predicate:has-capability` → actor `role:graph-gov-adapter` + source `v9.0.0-rc.25` + audit 史（add-edge principal 同值）。

### D5 叙述渲染——**`text` 确定性行渲染 + maxTokens 预算（默认不截断）**

- **定案**：`text` = 确定性行序列（行序固定、可重放）：
  - `found:false` → `target <t> not found (reason)`
  - node：`node <id> (agent) created by <actor> [<action>] at <time> (source: <source>)`（source 无则省尾段）
  - edge：`edge <from> -<predicate>-> <to> created by <actor> [<action>] at <time> (source: <source>)`
  - `includeAudit` 追加 audit 行（seq 升序，与 readAudit 序同）：`#<seq> <time> <principal> <action> <entity> [before <json>] [after <json>]`——before/after 只出现有值者（快照形状 attrs/status+confidence）
- **确定性**：行序 = 结构固定序（实体行 → audit 按 seq）；audit 从 readAudit 已升序（E10）。**maxTokens** 沿用 chars/4 预算逐行截断（renderLines 同法），`truncated` 标记；默认无预算全量（单实体证据行少；audit 行数以 `auditLimit` 控，默认 audit limit 1000 语义透传）。
- 英文叙述（LLM/下游面；family 惯例与现有 triple text 一致）。

## 2. Non-Goals（本版明确不做）

- ❌ fault-localization/recovery 引擎、跨 run fault 追溯（charter Non-Goal 延续——trace 只做可查证据）
- ❌ 破坏性 schema 改动：Triple/LineageEdge 既有键/provenance 核心不动（只加可选键 + 门控）；NODE_TYPES/NodeTypeSchemas/PREDICATE_DEFS/plugin TypeBox NODE_TYPE 零改
- ❌ provenance 语义变更（update 仍不重写实体 provenance——E5 现语义即「创建身份」，文档化不行为化）
- ❌ audit 通道改动（entity 过滤已支持精确/glob；无新查询键）
- ❌ 删除/恢复任何实体——trace 纯读

## 3. Exports（index umbrella，v0.7 红线⑤延续）

`src/index.ts` 追加（无新子路径）：
- `traceEvidence` + `serializeEvidenceText`（D5 渲染独立导出，纯函数）→ value exports
- 类型：`EvidenceTarget`、`TraceOptions`、`EntityEvidence` → type exports
- query/lineage 既有 export 不变（类型加可选键随接口走，模块自身导出无需新名）

## 4. 测试清单（T2–T4 随行，全量基线 190 应零红）

| 文件 | 覆盖 |
|---|---|
| tests/evidence.test.ts（新） | node/edge trace：provenance 断言（actor/action/time/source）；found:false（不存在节点 / dangling edge 端点）；role-map 样例图（E8）actor=role:graph-gov-adapter + source=v9.0.0-rc.25；includeAudit：33 条 audit 前像/后像、seq 升序、add-edge principal 同值；update 后实体 provenance 不变 + audit 记 update（E5 分工实证）；text 形状/确定性重复调用恒等；maxTokens 截断 truncated |
| tests/query.test.ts / lineage.test.ts（既有文件增量） | includeProvenance:true → 每 triple/lineage edge 带 provenance 且与源 Edge 等值；**false（默认）→ 与既有形状逐键一致**（零 break 对照）；provenance 不参与排序/预算 |
| tests/plugin-smoke.test.ts（增量） | 名单 7（6 旧名序 + graph_trace 尾）；graph_trace execute 正确（node + edge + includeAudit）；schema 双份等值；**只读硬项**（dump 等价快照恒等 + audit 零增）；pi 面同（相对计数/new unique seed，E12 教训） |
| tests/gov-guard.test.ts | 不动（零新 dep，无守卫变更需求——evidence 无新 import） |

## 5. 风险

| # | 风险 | 缓解 |
|---|---|---|
| 1 | Triple/LineageEdge 加字段 break 现存断言/消费（PLAN risk 1） | **门控默认关**（D2-B）：默认输出与 v0.7 逐字节一致；开/关形状对照测试锁；text 渲染零动 |
| 2 | trace 性能（PLAN risk 2） | 按需取：includeAudit 才读 audit；provenance 携带零额外遍历（源 Edge 对象在手，E1）；auditLimit 控行数 |
| 3 | provenance 与 audit 语义重叠（PLAN risk 3） | D3 分工定死并测试实证（E5：创建身份 vs 全史含更新）；叙述分节不混称 |
| 4 | scope 漂移 fault-recovery | Non-Goal 卡死：只做可查证据查询 + 渲染，不做诊断 |
| 5 | 双侧名单不同步（v0.6 T3′ 教训） | 三处名单（plugin-smoke/integration/sqlite_missing）同 commit 同步 + 全量回归后 commit |
| 6 | target 解析歧义（E7） | 结构化 target（D1）；冒号串仅展示/audit entity |
| 7 | pi 模块单例顺序污染（E12） | 新 it 用 unique-prefix seed + 相对计数；不插既有绝对断言块前 |

## 6. 任务拆解（T2–T6，每 T ≤2 文件 + tests 随行，完成即报）

| # | 任务 | 文件 | 验收要点 |
|---|---|---|---|
| T2 | evidence 库原语 | src/evidence.ts（新）+ tests/evidence.test.ts | D1 API 全语义 + E8 样例 trace + D3 audit 交叉 + E5 分工实证 + D5 叙述确定性/maxTokens |
| T3 | provenance 携带（门控） | src/query.ts + src/lineage.ts（可选键 + opts） | includeProvenance 开/关形状对照；既有 suite 零红；排序/预算不动 |
| T4 | 工具面 graph_trace | src/plugin.ts + pi_plugin/index.ts（双侧 7）| 名单 7 + schema 双份等值 + 只读硬项 + smoke 双侧 |
| T5 | version 0.8.0 | package.json/openclaw.plugin.json/plugin 头/pi 头 + CHANGELOG + docs/releases/release-notes-v0.8.0.md + src/index.ts umbrella export | 新旧全绿；dist 一致；notes 当版单 H1 compare v0.7.0...v0.8.0（>500B 英文含 Release Highlights） |
| T6 | README | README.md | trace 用法 + role-map 样例 + provenance/audit 分工段 |

## 7. 版本正位与收尾

- v0.8.0 版本四处（T5 release commit 一次动）：package.json（npm version 0.8.0 --no-git-tag-version）+ openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头（当前全 0.7.0——v0.7 已正位，无遗留）。
- exports 与 build 后 dist 一致核验（index umbrella）；tarball dry-run（files 白名单含新模块——dist/src/ 下自动纳入）。
- 全量 vitest（190 基线 + 新增）全绿；勿留红中间态。
- HEAD 推进 main；T2–T4 实现 commit 同 repo，release bump 归 T5 commit。

## 8. 流程状态

- [x] PLAN（Friday，commit 0ce8039）
- [x] detailed-design（Jarvis）← 本轮
- [ ] **design-review（Friday）**
- [ ] 实现 T2–T6 → code-review → Edith 独立验收 → v0.8.0 发布
