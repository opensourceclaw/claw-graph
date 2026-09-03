# claw-graph v0.1.0 MVP — Detailed Design

**PipelineId**: pipeline-clawgraph-mvp-detailed-design
**作者**: CodeAgent (Jarvis)
**日期**: 2026-09-03
**依据**: charter（docs/plan/claw-graph-charter.md，APPROVED）+ 任务书 task-mvp-detailed-design-20260903
**状态**: 待 Friday design-review

---

## 0. 设计范围与原则

MVP = 一个**可跑的 graph 核心库**（纯内存起步，存储抽象化）。本设计定 *how*：类型签名、数据结构、算法、存储边界、claw-gov 耦合方式。五个决策点 D1–D5 依次展开，末尾映射回任务书 T1–T5。

**实现原则**：

1. 无重依赖（不引 graph DB / 不依赖 claw-gov npm 包）；运行时依赖仅 TypeBox（schema 校验，脚手架 devDeps 已预置 ^0.34.52，实现时移入 dependencies）
2. 每谓词/每类型的语义集中注册（注册表模式），杜绝散落的无类型字符串图
3. id 显式、确定、可复现（外部导入图可稳定重建，对齐 Karpathy commit-as-node 以 hash 为 id 的思路）
4. 查询输出确定性（排序稳定），LLM/下游可依赖

---

## 1. D1 图数据模型（核心）

### 1.1 底层 ADT（一种图，三视图）

```ts
// src/model.ts
type NodeId = string;   // 显式、图内唯一、不可变；如 "task-42"、"agent-edith"、"commit-abc1234"

interface Node<T extends string = string> {
  id: NodeId;
  type: T;                              // 注册表类型：task | agent | artifact（可扩展）
  attrs: Record<string, unknown>;       // 按 type 的 schema 校验（§1.3）
  provenance: Provenance;
}

interface Edge {
  from: NodeId;
  to: NodeId;
  predicate: EdgePredicate;             // 注册表谓词（§1.2）
  status: "active" | "archived";        // archived = 软撤销（保留证据链，不物理删除）
  provenance: Provenance;
  confidence?: number;                  // 0..1，可选（证据强度）
}

interface Provenance {
  actor: string;      // 写入主体（agent/role/工具），如 "agent:jarvis"
  action: string;     // 写入动作（add/derive/import...）
  time: string;       // ISO-8601
  source?: string;    // 来源引用（commit hash / 文档 id / 工具调用 id）
}
```

**边唯一性决策**：一图内 `(from, to, predicate)` 唯一（同依赖只声明一次）；重复 addEdge 触发 conflict violation（§3.1）。撤销用 `status: "archived"` 而非删除——provenance/证据链不丢。自环（from === to）为不变量 violation。

**id 语义**：NodeId 为调用方提供（不自动生成）。生成仅发生在显式 edgeId 扩展场景（MVP 不提供，见 §3.1 冲突定义）。

### 1.2 三视图谓词 → 单一注册表（不散落）

**决策**：底层不区分视图，只有一套 **EdgePredicate 注册表**。每个谓词声明：方向性、可逆谓词、domain/range 节点类型、归属视图。视图 = 谓词族的**查询/导出切面**，不是存储分区。

```ts
type EdgePredicate =
  // task-view
  | "depends-on" | "parents" | "parallel-to"
  // coordination-view
  | "assigned-to" | "delegates" | "supervises" | "verifies"
  | "reports-to" | "has-capability" | "can-access"
  // state/lineage-view
  | "produces" | "derived-from" | "evidenced-by" | "recovery-frontier";

interface PredicateDef {
  domainTypes: string[];   // 允许的 from 节点类型（空 = 任意）
  rangeTypes: string[];    // 允许的 to 节点类型
  inverse?: EdgePredicate; // 逆谓词（如 supervises ⇄ reports-to）
  symmetric?: boolean;     // 对称（parallel-to：无向语义，MVP 存一条边、查询双向）
  view: "task" | "coordination" | "state";
}
```

谓词注册表（MVP 初始 14 谓词，`registerPredicate()` 可扩展，未注册谓词 **reject**——schema violation）：

| 谓词                | domain → range      | 逆谓词        | 视图           | 约束                                            |
| ----------------- | ------------------- | ---------- | ------------ | --------------------------------------------- |
| depends-on        | task → task         | —          | task         | 有向；variant 语义（data/precedence/logic）放 attrs   |
| parents           | task → task         | —          | task         | 有向（父子分解，parents = 唯一父，1 对 1 反查子用 children 查询） |
| parallel-to       | task → task         | self       | task         | 对称                                            |
| assigned-to       | task → agent        | —          | coordination | 有向（任务委派给 agent）                               |
| delegates         | agent → agent       | —          | coordination | 有向（授权下级）                                      |
| supervises        | agent → agent       | reports-to | coordination | 有向                                            |
| reports-to        | agent → agent       | supervises | coordination | 有向（逆边不强制物化，查询自动反走 inverse）                    |
| verifies          | agent → artifact    | —          | coordination | 有向（验收/证据方）                                    |
| has-capability    | agent → task?       | —          | coordination | MVP 保留注册，样例可不建                                |
| can-access        | agent → artifact    | —          | coordination | MVP 保留注册（权限投影预留）                              |
| produces          | agent → artifact    | —          | state        | 有向（产出物）                                       |
| derived-from      | artifact → artifact | —          | state        | 有向（谱系：file/commit 链）                          |
| evidenced-by      | artifact → artifact | —          | state        | 有向（证据回指：产物 → 依据文档/commit）                     |
| recovery-frontier | artifact → artifact | —          | state        | 预留注册，MVP 不建样例                                 |

**MVP 谓词裁剪决策**：注册表全 14 项（契约完整、schema 可校验），但 T5 样例图只建 **task-view + coordination-view 核心子集**（charter §4："协调边纳入 MVP"）：

- task: depends-on / parents / parallel-to
- coordination: assigned-to / delegates / verifies / supervises（+逆 reports-to 查询演示）
- state: produces / derived-from / evidenced-by（T4 谱系验收用）
- has-capability / can-access / recovery-frontier：仅注册与校验测试，不建业务样例

### 1.3 Schema 校验（schema-driven，避免无类型图）

TypeBox 定义节点类型 schema + 校验器，Node/Edge 构造与 gate 第一查共用：

```ts
import { Type, Static } from "@sinclair/typebox";

// NodeType 注册表：每 type 一份 attrs schema
const NodeTypeSchemas = {
  task:     Type.Object({ name: Type.String(), status: Type.Optional(Type.String()) }),
  agent:    Type.Object({ name: Type.String(), role: Type.Optional(Type.String()) }),
  artifact: Type.Object({ name: Type.String(), kind: Type.Optional(Type.String()) }),
} as const;
type NodeType = keyof typeof NodeTypeSchemas;

// 校验 API
function validateNode(n: Node): { valid: boolean; errors: string[] };
function validateEdge(e: Edge): { valid: boolean; errors: string[] };
// 检查项：
//  - type/predicate 已注册（未注册 → 非法）
//  - attrs 通过 type schema（多字段/缺字段 → 非法）
//  - domain/range 节点类型匹配（谓词注册表约束）
//  - from ≠ to（不变量，放在 gate 第三查，构造层也提示）
```

**边界**：Node/Edge **构造即校验**（fail-fast，防脏数据入库），gate 第一查对同一校验器做**二次确认**（面向"门"的完整路径——含图级约束，见 §3.1 分工）。查询/序列化层只读、不再校验（性能）。

---

## 2. D2 受治理写门（governed update gate）

### 2.1 四查接口、顺序与责任分工

```
GovernedUpdateGate.write(mutation, ctx)
  1. schema      → validateNode/validateEdge + 图级结构预检（如 archive 目标存在）
  2. permission  → PermissionChecker.check(principal, action, subject)   （§2.3）
  3. invariant   → InvariantChecker 注册表（默认：无自环、无悬垂引用、无平行同谓词边）
  4. conflict    → 事务内重复/冲突检测（同一 tx 对同 key 二次 add）
  全部通过 → 应用到 store（事务内）→ commit
  任一失败  → 抛 GraphWriteError{stage: 1..4, violations: Violation[]}，tx rollback
```

**失败语义**：四查**短路**（schema 失败不再跑 permission），错误带 stage，调用方可分层处理。violation 结构：

```ts
type GraphAction = "add-node" | "add-edge" | "update-node" | "update-edge";
interface Violation { stage: "schema" | "permission" | "invariant" | "conflict"; message: string; }
class GraphWriteError extends Error { violations: Violation[]; }
```

### 2.2 transaction / rollback 原语

**决策**：store 提供 `beginTx()` 返回事务句柄；事务内写入走**变更日志（undo log）**——每个 mutation 记逆操作。commit = 日志清空并落盘（MVP 内存即应用）；rollback = 逆序执行逆操作。选 undo log 而非全量快照：内存增量小，且日志即 0.3 审计底料（一份产物两个用途）。

```ts
interface GraphStore {
  beginTx(): GraphTransaction;
  // 只读查询（事务外可用）
  getNode(id: NodeId): Node | undefined;
  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined;
  edges(): Iterable<Edge>;
}

interface GraphTransaction {
  addNode(node: Node): void;        // 逆 op: removeNode(id)
  addEdge(edge: Edge): void;        // 逆 op: removeEdge(from,to,predicate)
  updateNode(id: NodeId, patch: Partial<Node>): void;  // 逆 op: 恢复原 node
  updateEdge(...): void;            // 逆 op: 恢复原 edge
  commit(): void;                   // 校验后调用：清日志，完成
  rollback(): void;                 // 逆序撤销全部
}
```

### 2.3 ★ claw-gov 耦合决策（本设计最关键分歧点）

**现状核证**（读了 claw-gov v7.5.0 源码）：

- claw-gov `PermissionMatrix.checkPermission(role, resource, action)`：语义 = role（**AgentRole typed**，绑定 devclaw substage 角色）× resource 精确串或 `"*"` × action → `{allowed, reason}`；规则 JSON = `{version, rules: [{id, role, resource, action, effect, conditions?}]}`
- claw-gov 顶层 API 是 L1–L6 全栈（constitution/audit/ethics/... + governAction bridge）——为治理体系服务，非 graph 写门
- devclaw 侧增强版 PermissionMatrix：同语义 + regex conditions + 双源（TS 权威源 + JSON 配置）

**决策：轻耦合最小接口 + 数据契约对齐（不依赖 npm 包）**，落任务书"倾向后者"与 charter 风险 3：

1. **claw-graph 自有最小接口**（gate 依赖它，闭包内聚，可单测可 mock）：
   
   ```ts
   // src/gate.ts
   interface PermissionChecker {
     check(principal: string, action: GraphAction, subject: string): { allowed: boolean; reason?: string };
   }
   ```
   
   - `principal`: 自由字符串（对齐 provenance.actor 语义，如 `agent:jarvis` / `role:ArchitectAgent`）
   - `subject`: 图资源地址（`node:<id>` / `edge:<from>:<predicate>:<to>` / `graph:*`）

2. **默认实现 `DefaultPermissionChecker`**：MVP 语义 = 配置驱动白名单，**JSON 规则形状与 claw-gov `PermissionConfig` 对齐**（{id, principal, subject-pattern, action, effect}）——pattern 走简单 glob（`*` 前缀/后缀匹配），不做 regex 泛化（MVP 不引复杂度）。空规则 = default-deny（与 claw-gov 一致的安全默认）。示例：
   
   ```json
   { "rules": [{ "id": "GRAPH-01", "principal": "role:ArchitectAgent",
                 "subject": "graph:*", "action": "add-*", "effect": "allow" }] }
   ```

3. **ClawGovAdapter 文档化为后续路径**（0.4 里程碑，devclaw role-map 导入时实现）：把现有 `PermissionMatrix`/claw-gov 包映射到 `PermissionChecker` 接口——`check(principal, action, subject)` → `matrix.checkPermission(principal→role, subject→resource, action→action)`。因第 2 点已对齐数据契约，adapter 只做**命名映射**，零格式转换。MVP 不写 adapter 代码（保持 0 依赖），接口已为其留位。

**不依赖的理由**（写进文档供 review 质询）：

- 语义不匹配：graph 写门的 principal/subject 是图域概念（actor × node/edge 地址），claw-gov 的 role/resource 是治理域概念——硬搬需双向翻译层，且 AgentRole 类型不可扩展
- 依赖成本：引入 L1–L6 全栈 + 锁版本；MVP 只需 allow/deny 判定
- 演进安全：接口隔离后，未来换 gov 版本/换策略引擎零侵入（gate 只认 5 行接口）

### 2.4 写门应用形态

```ts
interface WriteGate {
  guarded(tx: GraphTransaction, ctx: WriteContext): WriteGate;  // fluent：带上下文开启受管事务
  addNode(node: Node): this;   // 四查后入 tx
  addEdge(edge: Edge): this;
  commit(): void;              // 全过 → tx.commit；否则 rollback + 抛 GraphWriteError
}
// ctx: { principal: string; action → 由写方法推导 }
```

---

## 3. D3 序列化子图查询

对齐 Anthropic `serialize_subgraph` 消费形态：**center ± hops 无向扩张取边集 → triples 文本**，供 LLM traceable answer（只喂图）。

```ts
// src/query.ts
interface SubgraphQuery {
  center: NodeId;
  hops?: number;                 // 默认 1，0 = 仅 center 自身边？
  predicates?: EdgePredicate[];  // 边类型过滤（默认全部 active 边）
  view?: "task" | "coordination" | "state";  // 便捷：view 名 → 该族谓词
  maxTokens?: number;            // token 预算（§4.2 估算截断）
  includeArchived?: boolean;     // 默认 false
}
interface SubgraphResult {
  triples: Triple[];            // { subject, predicate, object, hop, from, to }
  text: string;                 // 拼接 triples 文本
  truncated: boolean;
  edgesTraversed: number;
}
function serializeSubgraph(g: GraphStore, q: SubgraphQuery): SubgraphResult;
```

**算法**：

1. BFS 自 center 扩张 `hops` 层（无向邻接——依赖方向不关心，关心连通），收边集 E
2. 过滤：archived 剔除、`predicates` 或 `view` 过滤
3. 排序（确定性）：`(hop, from, to, predicate)` 字典序
4. 文本化：逐行 `(subject, predicate, object)`

**行格式**（对齐 traceability，节点渲染 id + label）：

```
(subject, predicate, object)
task-42 → build step, depends-on, task-43 → integration test
```

节点渲染：`<id>`（无 attrs.label）或 `<label> (<id>)`；**MVP 决策：只输出 id**——attrs.label 是可选的，id 是唯一确定契约；label 消费者可自己查（后续版本加 renderer 选项）。predicate 原样输出。

```text
(task-42, depends-on, task-43)
(task-42, assigned-to, agent-edith)
(agent-edith, produces, artifact-e2e-report)
```

**token 预算（maxTokens）**：估算 `tokens ≈ chars / 4`（英文保守率；中文场景写文档注明为近似，MVP 用统一率）。逐行累加，**超出即截断**：剩余预算不足整行 → 停，`truncated: true`。截断偏好按 hop 增序（近的优先留全）——排序已保证该偏好。

---

## 4. D4 状态谱系原语

**Non-Goal 边界**（charter）：只做**记录 + 查询原语**，不做 fault-recovery 引擎。记录 = 普通受管写边（produces / derived-from / evidenced-by，带 provenance），无新机制；查询 = 方向化 lineage 遍历：

```ts
// src/lineage.ts
interface LineageQuery {
  start: NodeId;
  direction: "forward" | "backward";   // forward: start → 下游产物；backward: 追溯来源
  predicates?: EdgePredicate[];        // 默认按方向取谱系谓词集
  maxDepth?: number;                   // 默认 10
}
interface LineageResult {
  nodes: NodeId[];                     // 拓扑序（依赖侧先出）
  edges: Triple[];                     // 组成谱系的边（含 hop 层）
}
function queryLineage(g: GraphStore, q: LineageQuery): LineageResult;
```

**方向语义**（谓词注册表的 inverse 能力在此复用）：

- forward: 沿 `produces` / `derived-from` 正向（agent → artifact → artifact）
- backward: 沿 `derived-from` / `evidenced-by` 反走（artifact 追溯其依据链）
- 反走 = 读边的"反向指针"，**无需物化逆边**：遍历时按谓词注册表查 inverse 或按 from/to 反查（InMemoryGraphStore 维护 from-索引 + to-索引双索引，见 §6）

**MVP 验收形态**（对齐 T4）：建 `agent-edith produces report-1`、`report-1 derived-from report-0`、`report-1 evidenced-by doc-spec`，前向从 agent-edith 得 [report-1, report-0]；后向从 report-1 得依据链 [report-0, doc-spec]。

---

## 5. D5 存储与导出边界

### 5.1 GraphStore：接口抽象持久化（MVP 内存实现）

```ts
// src/gate.ts 内聚（接口 + InMemory 实现 + 写门同模块，见 §7 文件映射）或独立 store.ts（见 §7 建议）
interface GraphStore {
  beginTx(): GraphTransaction;
  getNode(id: NodeId): Node | undefined;
  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined;
  edges(): Iterable<Edge>;
  // 内部供 lineage/subgraph 高效遍历：
  outEdges(id: NodeId): Iterable<Edge>;   // from = id
  inEdges(id: NodeId): Iterable<Edge>;    // to = id（反向谱系不物化逆边）
}
```

**InMemoryGraphStore**：Map<id, Node> + 三索引（from → edges、to → edges、(from,to,predicate) → edge）。undo log 事务（§2.2）。~200 行内可完成。

**持久化留口**：0.3 里程碑实现 FileBackedStore/SQLiteStore 实现同一接口（charter 里程碑 0.3），MVP 不引任何后端依赖。

### 5.2 导出面（三入口 + 骨架）

| 文件                   | 内容                                                                                                                                          | MVP 状态                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/index.ts`       | 库入口：export { InMemoryGraphStore, GovernedWriteGate, serializeSubgraph, queryLineage, validateNode/Edge, NodeTypeSchemas, PREDICATES/VIEWS } | 实现（T5）                                                                                          |
| `src/plugin.ts`      | openclaw plugin kit 骨架（kind:graph，openclaw.plugin.json extensions 指向 dist/src/plugin.js）                                                    | 占位 export（T5）：`export function createPlugin(): PluginDefinition`（注册 info，无工具实现）——保持 import/构建可用 |
| `pi_plugin/index.ts` | pi adapter 骨架（package.json exports "./pi" 已指向）                                                                                              | 占位：export 类型/桩函数，可 import（T5）                                                                   |

**视图便捷导出**：`VIEWS: Record<view, EdgePredicate[]>` + `viewOf(predicate)` 常量在 model.ts（谓词注册表自带 view 归属，VIEWS 由注册表派生，不手写第二份列表）。

---

## 6. 任务拆解映射（对齐任务书 T1–T5 验收）

| #   | 模块                  | 实现文件                                                    | 测试文件                        | 验收要点（测试）                                                                                                                                                                                |
| --- | ------------------- | ------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | 图 ADT + schema 校验   | `src/model.ts`                                          | `tests/model.test.ts`       | typed Node/Edge 构造读写；未注册 type/predicate reject；attrs schema 不符 reject；provenance 附着；validateEdge domain/range 校验                                                                        |
| T2  | governed write gate | `src/gate.ts`                                           | `tests/gate.test.ts`        | 四查逐级拦截（schema→permission→invariant→conflict 短路各 case）；violation 拒写后 store 不变；rollback 后状态不变；undo log 逆序恢复                                                                               |
| T3  | 序列化子图查询             | `src/query.ts`                                          | `tests/query.test.ts`       | center±hops 子图 triples；predicates/view 过滤；hops 截断；maxTokens 截断 truncated 标记；确定性排序（同图两次输出逐字符等）                                                                                           |
| T4  | 状态/谱系原语             | `src/lineage.ts`                                        | `tests/lineage.test.ts`     | produces/derived-from/evidenced-by 记录；forward/backward 链正确；maxDepth；无物化逆边的反向遍历                                                                                                          |
| T5  | 导出面 + 边样例           | `src/index.ts` + `src/plugin.ts` + `pi_plugin/index.ts` | `tests/integration.test.ts` | task-view（parents 分解 + depends-on 链）+ coordination-view（supervises/delegates/assigned-to/verifies）样例建图成功；两视图 + state 一图多查（同一 store 三个 view 过滤出各自边集）；导出入口 import 成功（index/plugin/pi 三入口） |

**模块依赖顺序**：model → gate（依赖 model）→ query/lineage（依赖 store）→ index（组装）。T2 需依赖 T1；T3/T4 依赖 T2 的 store（或 store 接口在 T1 先立——实现任务拆解时由 Friday 定先后，设计建议：T2 内聚 store 接口+内存实现，T3/T4 在其后）。

**v4.1 任务粒度**：T5 实现文件 3 个超 2 文件上限，拆实现任务时建议 T5a（index.ts + integration 测试）/ T5b（plugin.ts + pi_plugin 占位 + import 冒烟）或将 plugin/pi 占位并入 T5a 后单独小任务收尾（Friday 酌情）。

---

## 7. 风险与开放问题（供 review 质询）

| #   | 风险/开放问题                                                  | 设计中的处理                                                                                    |
| --- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| R1  | 谓词注册表 14 项是否过度（MVP 只需 ~8）                                | 注册 ≠ 建样例；契约完整防"无类型图"蔓延；未注册谓词 reject 保住 schema 底线。若 review 裁定收紧，删到实际样例集即可（注册表 API 不变）      |
| R2  | 边唯一性 (from,to,predicate) 是否过严（如多 agent 多次 verifies 同一产物） | 目前 verifies 仅 1 条样例；若需多证据，演进路径 = 显式 edgeId + 允许平行边（schema 版本升级，契约 API 预留）。MVP 从严，冲突语义可测   |
| R3  | token 估算率 chars/4 对中文失真                                  | MVP 文档化近似率；0.3 换真实 tokenizer 钩子（serializeSubgraph 增加 tokenizer?: (s)=>number 参数可插拔）——设计已留 |
| R4  | DefaultPermissionChecker 规则加载源                           | MVP 构造参数注入 rules 数组（无文件 IO）；持久化规则文件随 0.3 存储后端                                             |
| R5  | supervisor/reports-to 逆边是否需物化                            | 不物化：inverse 在注册表声明，查询反走 inEdges/outEdges（§4 已验证反向遍历可行）                                    |
| R6  | attrs.label 与 id 的展示策略                                   | MVP 只输出 id（唯一契约）；renderer 选项后置                                                            |

---

## 8. 流程状态

- [x] charter APPROVED（Peter 2026-09-03 09:49）
- [x] detailed-design 产出（本文档，CodeAgent）
- [ ] **design-review**（Friday，inbox-design-review 回执已投）
- [ ] 实现 src/ + tests/（Approved 后按 §6 T1→T5 拆任务）
- [ ] Edith 独立验收
