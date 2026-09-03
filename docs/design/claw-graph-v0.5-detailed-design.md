# claw-graph v0.5 — Detailed Design：Query multiCenter/subgraphSet + community + evolution 轻版

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-03
**PlanRef**: `docs/plan/v0.5-query-community-evolution-plan.md`（commit `16f767d`）
**任务书**: `inbox/inbox-code/task-v050-detailed-design-20260903.md`（D1–D4）

---

## 0. 现状与调研实证（本设计的事实基础）

v0.4.0 已发（openclaw + pi 双插件合规 + sqlite/audit/dump + 4 tools，118/118 绿；release 当版新流程已走通）。本轮 query 增强 + evolution 轻版，纯库 API 增量，双插件面不动。以下实证均在本仓 src/tests 完成，非假设：

| # | 实证 | 出处 |
|---|---|---|
| E1 | `serializeSubgraph` 三 stage：①undirected BFS（hopByNode，hops≤0 压 1）②候选 edge 收集 dedup（`edgeKeyOf` = from/to/predicate 方向性 key）→ 过滤 archived/predicates → 双端点在半径内 → triple{subject,predicate,object,hop} ③text 渲染 + maxTokens 截断（chars/4 近似；**triples 全量返回、text 截断**）→ `{triples, text, truncated, edgesTraversed}`（edgesTraversed = 候选数含 archived） | src/query.ts L49-111 |
| E2 | 图存储面：edge 单条有向物化，**symmetric/inverse 均不物化反边**（model 注释「Never materialized; queries traverse inEdges/outEdges」）；undirected 语义 = outEdges ∪ inEdges；`nodes()`/`edges()` 全量迭代（v0.2）；archived 过滤在查询层不在 store 层 | src/model.ts L114-117、src/store.ts L20-27 |
| E3 | gate 权限面适用域：`GraphAction` = 4 图写动作字面量，subject 形态 `node:<id>`/`edge:<f>:<t>:<p>`——**图写专用**，proposition 非图实体走不通该模型（applicability 边界实证） | src/gate.ts L37/L49-77 |
| E4 | audit 是**平行通道**先例：GraphStore 之外独立 append-only store（`audit_log` 表共享 sqlite db handle，IF NOT EXISTS 建表、**不动 user_version**——持久扩展不加版本号的面）；action 枚举同 GraphAction | src/audit.ts L89-105、src/sqlite_store.ts dbHandle L119 |
| E5 | dump/load 只管 `GraphDump{nodes, edges}` 两字段——快照面 = 图数据；非图通道（audit 已先例）不进 dump | src/dump.ts L15-18 |
| E6 | 双插件工具面成本实证（v0.3/v0.4 走通）：加 tool = TypeBox schema 双份 + manifest contracts.tools + openclaw/pi 两 smoke 断言——边际成本高，非需求驱动不加 | openclaw.plugin.json / pi_plugin/index.ts / tests/plugin-smoke.test.ts |
| E7 | 版本流程已当版化：`docs/releases/release-notes-v<tag>.md` 当版单 H1 + release.yml 当版取源（7f0bcc4）；v0.4 首走通（edf8130）；三处一致惯例（package.json/plugin.json/plugin.ts 头） | docs/releases/、.github/workflows/release.yml |
| E8 | 现 tests 11 文件 118 用例：query.test.ts 已覆盖单中心确定性/截断；**无 multi-center、无分量、无 proposition 面**（gap 确认，非假设） | tests/ 清单 + grep |

---

## D1 querySubgraphs / subgraphSet（multi-center BFS）

### 1.1 数据结构裁决：**per-center 数组**（非联合合并）

选项对照：

| 方案 | 形态 | 评 |
|---|---|---|
| A **per-center 独立展开**（选） | `[{center, triples, text, edgesTraversed}...]` | hop 归因清晰（到各自中心的 BFS 距离）；text 块可独立消费；多实体问题「task-1 与 agent-a 周围」的**归因**是查询目的 |
| B 联合合并 + 全局 hop | 单 triples list | 节点 hop = 到任一中心的最小距离——语义扭曲（「围绕谁的距离」不可答）；丢失 center 语境 |
| C per-center + 输出级去重删边 | 去重后单 list | 同 B：删边即删语境；「去重」的收益（token 省）低于归因损失 |

**选 A**——与 plan「每 center 一个 subgraph 结构」一致；`serializeSubgraph` 三 stage 逐 center 复用（hop 语义同单 center BFS 原样保持）。

### 1.2 去重语义：**报告层 union 计数**（不删跨 center 重复）

- 跨 center 重复 triple 是**有意的上下文冗余**（同一边在两个中心语境都该出现）——不删。
- 冗余度量：`uniqueEdgesTraversed` = 跨 centers 按 edgeKey union 的唯一候选数；`totalEdgesTraversed` = Σ 各 center（含重复）；两者差 = 冗余量。消费者可判断多中心是否重叠过度（如两中心同属一个社区 → 冗余高 → 改查单中心）。

### 1.3 token 预算：**全局串接截断**（非均分）

- 块序 = `centers` **输入序（保序不排序）**——查询序即多实体问题的重要度序，LLM 先读先到。
- 逐 center 以 maxTokens=undefined 全算（复用现有渲染），集合层按块序串接按 chars（/4 近似，同度量）全局截断：预算耗尽即停该块渲染 + 后续块全截断；`subgraphs[i].truncated` 逐块标记 + 集合级 `truncated`。
- 均分否决：边缘 center 预算浪费/语义不齐（「均分 = 每块 100 token」强制内容均衡错误）。

### 1.4 边界细则

- `centers` 输入重复 → Set 去重保首现位（同中心不重复算）。
- 空 centers → `subgraphs: []`，不抛（同空列表查询惯例）。
- hops/predicates/view/includeArchived 参数统一作用于每 center（语义同 serializeSubgraph）。
- 确定性：块内排序不变（hop/subject/predicate/object），块序 = 输入序。

### 1.5 签名与类型（src/query.ts 增量，不动 serializeSubgraph）

```ts
interface SubgraphSetQuery {
  centers: NodeId[];                       // 输入序 = 输出块序；重复 Set 去重保首现位
  hops?: number;  predicates?: EdgePredicate[];  view?: ViewName;
  maxTokens?: number;                      // 全局预算，跨块串接截断（chars/4）
  includeArchived?: boolean;
}
interface PerCenterSubgraph { center: NodeId; triples: Triple[]; text: string; truncated: boolean; edgesTraversed: number; }
interface SubgraphSetResult { subgraphs: PerCenterSubgraph[]; truncated: boolean; uniqueEdgesTraversed: number; totalEdgesTraversed: number; }
function querySubgraphs(g: GraphStore, q: SubgraphSetQuery): SubgraphSetResult;
```

---

## D2 findCommunities（active 无向连通分量粗聚类）

### 2.1 语义钉死

- 输入：`edges()` 全量扫描，**只取 active**（archived 跳过——软撤销即断连）；无向（edge 起点/终点互为邻接——symmetric 天然，无需谓词特判；单条有向边即连接，E2）。
- 输出：连通分量列表（connected-component 粗读，**非精确社区检测**——不引 LPA/谱聚类，文档明示）。
- **孤立 node = size-1 分量（保留）**——裁决 as-is：无关系节点对「这块图有什么」粗读有信息；调用方用 `minimumSize` 过滤（如 ≥2 只看有关系的簇）。文档明示。
- 自环不存在（no-self-loop 内建不变量，v0.1）——无需处理。

### 2.2 返回形态与确定性

```ts
interface CommunityQuery { minimumSize?: number; }   // 默认 1
interface GraphCommunity { id: string; nodes: NodeId[]; edgeCount: number; size: number; }
function findCommunities(g: GraphStore, q?: CommunityQuery): GraphCommunity[];
```

- 分量排序：按分量内**最小 node id（lexicographic）**；`nodes` 内同序排序——完全确定。
- `id` = 排序后首 node（派生值，文档注明随图变——非持久 identity，重算可复现）。
- `edgeCount` = 分量内 active 边数（union-find 合并时累计）。
- 算法：union-find（路径压缩）扫 edges() → 按根聚 nodes；O(V+E α)。不引第三方。
- 参数克制：只 minimumSize——nodeTypes/predicates 过滤等扩展留给需求驱动（避免 scope creep）。

### 2.3 模块：新 `src/community.ts`（不动 query.ts——无向分量 ≠ 邻域序列化，语义独立）

---

## D3 evolution 轻版（governed proposition，不自动改）——设计重点

### 3.1 通道裁决：**独立轻 `EvolutionStore` 平行通道**（第三面）

| 候选 | 评 |
|---|---|
| a 图内特殊 node（type=artifact + attrs.kind=proposition） | ❌ proposition 非领域实体：污染主图（subgraph 序列化/community 分量出现非领域内容）、node schema 要开洞、与「视图 = 领域切面」纯度冲突 |
| b 复用 audit 通道 | ❌ audit = 已发生**图写**的不可变记录（action 枚举 = GraphAction，E3）；proposition 是独立对象、需反复 list/get/状态流转，塞 audit 语义双重扭曲（非写行为、非不可变） |
| c **独立 EvolutionStore 平行通道**（选） | ✓ audit 同款「平行附属通道」先例（E4）；与 graph 主数据 + dump 快照面并行不纠缠（E5：dump 只管 nodes/edges，propositions 随 sqlite 文件整体备份——InMemory 面则如 audit 一样随进程）；无 native 双实现同 audit 模式 |

**裁决 c**：`src/evolution.ts` 内 `EvolutionStore` 接口 + `InMemoryEvolutionStore` + `SqliteEvolutionStore`（共享 db handle 自建 `propositions` 表，IF NOT EXISTS **不动 user_version**——已有 v0.4 db 文件升 0.5 无迁移，E4 先例）。

### 3.2 数据形态（问责链 = history，非单 provenance）

```ts
type EvolutionStatus = "open" | "accepted" | "rejected";
interface EvolutionProposal {
  id: string;                    // "prop:<seq>"（store 分配，自增）
  title: string;                 // 一行题（plan 字段保留）
  summary: string;               // 提议描述（plan 字段保留）
  evidence?: { kind: "node" | "edge" | "subgraph" | "other"; ref: string }[];  // ref 自由引用文本（可引本图 entity 形态 edge:<f>:<t>:<p> / node:<id> / 外仓证据——不校验存在，调用方责任）
  assessment?: { expectedBenefit?: string; risk?: string; impact?: string };
  proposedEdits?: string[];      // 期望图改动的描述性意图（如 "[update-edge] task-2 -assigned-to-> agent-b (status=archived)"）——文本，绝不自动执行
  status: EvolutionStatus;
  history: { action: "proposed" | "accepted" | "rejected"; principal: string; time: string; note?: string }[];
  // history[0] = proposed（创建问责），后续流转全链——比单 provenance 字段完整（谁批的也记账）
}
```

- `proposedEdits` 是**描述性意图文本**（非可执行 ops 结构）——设计上不提供可执行 edits 形态，杜绝「结构在 = 迟早被调」的 creep 路径。

### 3.3 状态机（三态，无 pending）

```
open ──accept(principal)──▶ accepted（终态，不可逆）
  └──reject(principal, reason?)──▶ rejected（终态，不可逆）
```

- **无 pending**：open ≡ 待决（终态 = accepted|rejected）。reopen 不设（过时提议可重提新 prop，简单）。
- 转态校验在 store 内：open→终态合法；终态再转 → throw（语义错误）；不存在 id → throw；非 open 状态 accept/reject → throw。每次转态 append history（principal 为必填显式参数——绝不从图/audit 推断，v0.2 红线同源）。
- propose 初始 status=open，history[0].action="proposed"。

### 3.4 interplay with gate——裁决

| 问题 | 裁决 |
|---|---|
| propose 走 graph gate（permission）吗？ | **不走**：gate 适用域 = 图写四查（schema/permission/invariant/conflict，E3）——proposition 非图写（不改 store、无 subjectOf 形态）。propose 是**只读推导 + 记录**。 |
| accept/reject 权限？ | store 内部状态机校验 + history 全链问责（谁、何时、note）就够本层问责；「谁有资格批」是宿主决策层问题（openclaw tool 以插件身份运行、pi 以 runtime 身份）——**不引第二权限模型**（图 permission 模型是 node:/edge: 资源形态，硬套 proposition 是模型 creep）。 |
| accepted 后？ | **accepted 是批准信号，无后续动作**：不生成 edits 对象、不 apply、不改 store。采纳路径 = 外部调用方读取后**自行经 graph gate** 执行 proposedEdits（图写照常四查 + audit）。 |
| 结构性保证 | **API 面不存在 apply/execute 路径**（无「apply proposition」方法、无 edits 可执行结构）——比文档纪律更强的保证：想自动 apply 也没有可调的东西。守 charter「不做自主演化」。 |

### 3.5 API（src/evolution.ts）

```ts
interface EvolutionStore {
  propose(p: { title: string; summary: string; evidence?; assessment?; proposedEdits? }, ctx: { principal: string }): EvolutionProposal;
  get(id: string): EvolutionProposal | undefined;
  list(filter?: { status?: EvolutionStatus; principal?: string; from?: string; to?: string; limit?: number }): EvolutionProposal[];  // 排序：seq 升序（audit 同款）
  accept(id: string, ctx: { principal: string }, note?: string): EvolutionProposal;
  reject(id: string, ctx: { principal: string }, reason?: string): EvolutionProposal;
}
```

- `filter.principal` 匹配 history[0].principal（proposer）。
- 双实现：InMemory（数组 + 自增 counter，audit 同款）+ Sqlite（`propositions` 表：id 自增主键 + JSON 列存全记录体——evolution 记录整体序列化即可，无需关系拆分；read 时反序列化）。SqliteEvolutionStore 构造签名 `(db: import("better-sqlite3").Database)` type-only——R1（无 native 环境 core 可用）不破（audit.ts 先例）。
- **图不可变性测试**（T4 验收核心）：propose/accept/reject 全程后 `dumpGraph(store)` 与操作前恒等 + graph 侧 audit 零新增。

---

## D4 复用/边界/版本

### 4.1 模块放置与 exports

| 新增 | 放 | exports（src/index.ts 增量随各任务） |
|---|---|---|
| `querySubgraphs` + set 类型 | **src/query.ts**（同域组合扩展，additive） | `querySubgraphs` + type `SubgraphSetQuery/SubgraphSetResult/PerCenterSubgraph` |
| `findCommunities` | **新 src/community.ts** | `findCommunities` + type `CommunityQuery/GraphCommunity` |
| `EvolutionStore` 双实现 | **新 src/evolution.ts** | `InMemoryEvolutionStore/SqliteEvolutionStore` + 全部类型 |

- 不动 serializeSubgraph/queryLineage/gate/store/model/dump/audit 已发 API（纯 additive）。
- **plugin/pi 工具面不加**（E6 成本实证）：community/evolution 纯库 API；真实宿主需求出现（如 agent 要 tool 化社区查询）再走 v0.6 tool 面流程。README 注明「新 API 为库面」。

### 4.2 版本 0.5.0（T5）

- 三处一致（package.json npm version + openclaw.plugin.json + src/plugin.ts 头注释）——双插件零行为变更，仅头注释/version 字段。
- `docs/releases/release-notes-v0.5.0.md` 英文当版单 H1 + `**Full Changelog**: compare v0.4.0...v0.5.0`。
- CHANGELOG 0.5.0 条目（累积保留）。

---

## Non-Goals 重申（v0.5）

不自动跨图演化/self-modify（无 apply API 结构保证）· 非精确社区检测（只连通分量）· 不动 devclaw/matrix/其它 claw-* · 不动 openclaw/pi 插件面与已发库 API（纯增量）· propositions 不进 graph 主数据/dump 快照 · 不引新依赖（union-find/类型全原生）· 不引第二权限模型

## 任务拆解（Approved 后实现；每任务 ≤2 实现文件 + tests 随行同 commit——v0.4 code-review 粒度裁决惯例）

| T | 内容 | 文件 | 验收 |
|---|---|---|---|
| T2 | query multiCenter：querySubgraphs + per-center 复用 + 集合级串接截断 + union 覆盖计数 | `src/query.ts` + `src/index.ts` | tests：2 中心各自 triples 正确（hops 独立）；重叠共享边两侧都出现 + unique < total；跨块预算截断 truncated 标记；重复 center 输入只出一次；空 centers 空结果；块序 = 输入序确定性 |
| T3 | community：findCommunities union-find（active only） | `src/community.ts` + `src/index.ts` | tests：两分离分量正确（nodes/edgeCount）；parallel-to/有向边均连通；archived 边断开分量；isolated node = size-1 分量（minimumSize: 2 过滤掉）；确定性排序 |
| T4 | evolution：EvolutionStore 三态状态机 + InMemory + Sqlite twin + graph 不可变性 | `src/evolution.ts` + `src/index.ts` | tests：propose→open（history[0] proposed）；accept/reject 全链问责；终态转态 throw；不存在 id throw；principal 显式必填；**全生命周期后 dumpGraph 恒等 + graph audit 零新增**；sqlite twin 同用例过（持久重开还原） |
| T5 | version 0.5.0 三处 + CHANGELOG + `docs/releases/release-notes-v0.5.0.md` + exports 核对 + 回归 | 多文件（release commit 一次，v0.3/v0.4 惯例） | 新旧全绿；notes 当版单 H1（compare v0.4.0...v0.5.0）；tsc clean；tarball dry-run |
| T6 | README：新库 API 段（multi-center/subgraphSet 语义 + community 粗读边界 + propositions 独立通道 + 不自动 apply 边界）+ (可选)tool 面——**本轮不加** | `README.md` | README 增段；无 tool 面改动 |

## 风险

1. community/evolution scope creep → 分量参数克制（只 minimumSize）+ 三态钉死 + 无 apply API（结构性）
2. multi-center dedup/token 语义误读 → A 案 per-center 归因 + 报告层 union 计数 + 全局串接预算（3.1-1.4 钉死规则，tests 按规则断言）
3. proposition 持久化破坏既有 sqlite db → IF NOT EXISTS 建表不动 user_version（audit 先例 E4）；db 文件重开兼容测试
4. 「不自动 apply」只靠文档 → 无 apply 方法 + no-executable-edits 形态（结构保证）+ 图不变性测试（T4 验收硬项）
5. version bump 与 notes 遗漏当版 → v0.4 走通的当版流程复用（E7），notes 单文件不累积

*Jarvis (CodeAgent) | 2026-09-03 · v0.5 detailed-design（D1–D4 实证驱动）*
