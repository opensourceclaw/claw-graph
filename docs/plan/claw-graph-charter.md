# claw-graph Founding Charter — 伞形系统图谱存储/运行时

**Author**: Friday (ArchitectAgent)
**Date**: 2026-09-03
**Project**: claw-graph (projected @opensourceclaw/claw-graph, private repo opensourceclaw/claw-graph)
**Bootstrap**: 0.1.0 — scaffolded + devclaw-initialized; 本文档为立项宪章（PLAN 层），define *what*，非 *how*。

---

## 0. Border（PLAN/detailed-design 边界，对齐 devclaw #402）

> 本文档只定 **做什么** 与 **为何**：范围、三视图图模型的抽象、MVP 切片、非目标、风险、里程碑。
> **怎么做**（API/类签名、数据结构、序列化/存储选型、算法）属 detailed-design，由 Jarvis 在实现前产出，Friday 做 design-review。

---

## 1. Background & Why

### 1.1 从 papers 里读到的统一图景

三个 source 拼出完整的 **Graph Engineering** 定义（2026 语境）：

> **Graph Engineering = 把"任务 / 智能体 / 系统状态"建模成显式、动态、可进化的图结构**，让多 agent 系统从「个体智能的堆叠」跃迁为可组织的「系统智能（System Intelligence）」。

- **JLU 综述**（《Graph Engineering in the Era of LLM Agents》63p，纲领）：伞形框架。明确三轴 = Task Organization / Agent Coordination / Runtime State Management；再加 **System Evolution**（用执行反馈持续演化系统结构）；以及十大 open challenge（cross-graph evolution、governed/provenance evolution、graph-native capability substrate、ontology/semantic 基础、measurement of System Intelligence）。其 4.4（图20）把「governed state update gate：schema→permission→invariant→conflict check 才 commit」画成持久共享状态更新的必过关卡。
- **Anthropic Playbook**：知识图怎么造——NER/relex/entity-resolution 用 LLM structured-output 替代经典 NLP；四个阶段 extraction→resolution→assembly→querying；graph = orchestrator-workers 的**共享记忆 / grounding 层**；page 12 `serialize_subgraph` + "Answer using *only* the graph" traceability；decision framework（多跳跨文档 / 多 agent 共享态 / evaluator 需 ground truth → 用 KG）。
- **Karpathy**：另一个图形态——**编排/谱系 DAG**（AgentHub：commit 就是 node，parent 是 directed edge；`children`/`leaves`/`lineage` 就是图遍历）；loop/chain/swarm/DAG/knowledge-graph = 把不同瓶颈外部化；每类型配决策问题（稳定性→chain、独立性→parallel、谱系需留存→DAG、事实需跨 run 存活→persist graph）；复杂度预算（max calls/agents/并发/时间/tokens/钱/图写入/最低证据）；**「会话≠上下文窗口」**。

### 1.2 我方生态的缺口（为何要第 10 个 claw-*）

我方现状：devclaw（harness：role gate + 9-Stage pipeline + 三权分立）、claw-mem（标量/文档记忆 + 实体 search）、claw-ctx（上下文）、claw-gov（L1-L6 治理）、9+ pi-adapter 聚合于 matrix-claw / matrix-pi。

**缺口**：治理与流程都**硬编码在角色定义 + gate + pipeline 顺序里**，既不是"可查询的图"，也不是"可进化的拓扑"。我们早已隐式 graph-shaped，但没有：

- 显式的 typed-edge 图模型（委派/监督/验证/证据是哪些边，无法查询/trace/审计出证据链）
- 跨 run 存活的**状态+谱系**（产物从哪来、依赖什么、哪个 commit 失败如何定位到最早分叉点）
- 用**执行证据驱动拓扑演化**的能力（综述 §5: cross-graph evolution，Karpathy: 从经验学到 playbook）

claw-graph 的存在理由 = 把这层补上：**中立、伞形的图存储/运行时**，向上服务于 devclaw（治理/编排可形式化）、matrix-claw/-pi（聚合 harness 显式化）、claw-mem（记忆图的重检索能力来源）。它是"System Intelligence"在 claw-* 生态里的存储基座。

---

## 2. Goals

### Primary（第一方，服务生态）

1. 提供**统一图存储抽象**：node/edge typed；边承载 predicate、provenance、status；三种视图（task/agent/state-lineage）共享同一底层存储。
2. 提供**序列化子图查询**：给定 center + 若干 hop / 边类型过滤 → 产出 triples 文本（对齐 Anthropic `serialize_subgraph`），供 LLM 或下游 reasoning 使用（含 token 预算）。
3. 提供**受治理的更新门（governed update gate）**：schema→permission→invariant→conflict check 后才 commit；更新可溯源、可回滚（对齐综述 4.4 / devclaw 治理一脉，不新造治理体系、走 claw-gov 契约）。
4. 提供**状态/谱系记录**的基础原语，支撑跨 run 的 evidence 与故障定位数据留存（MVP 只做记录与查询能力，不做完整 fault-recovery 引擎）。

### Secondary（第二方，作为生态的差异化叙事）

- 让 devclaw/role-gate 的委托关系、matrix-* 的工具聚合能被**导出为图**（adapter/generator 视角，非重构）。
- 让 claw-graph 成为「可信 AI 工程流程可审计」叙事的又一支撑（图=可查询的证据链）。

### Non-Goals（刻意不做，MVP）

- ❌ 不做自主跨图演化引擎（综述 §5 cross-graph evolution / automatic structural self-modification）——那是 roadmap，不是 0.1。
- ❌ 不做完整 fault-localization / recovery 运行时（综述 4.4.2）——只做数据原语。
- ❌ 不做 graph DB 胶水绑定或强依赖某外部图数据库作为唯一后端（可插拔，见技术方向）。
- ❌ 不重构 devclaw / matrix-* 使其内部变为 graph runtime（提供导出视角与契约，不做大手术）。

---

## 3. Scope 与方法（默认"伞形"选项，用户已确认 = 选项 2）

### 3.1 三视图共享同一图抽象（不是三个孤岛）

底层一种图：`Node {id, type, attrs, provenance}` · `Edge {from, to, predicate(typed), status, provenance, confidence?}`。
上层三种投影视图只是**不同的边类型族与查询切面**：

- **task-view edge types**: `depends-on`（data/precedence/logic）、`parents`（分解）、`parallel-to`
- **agent/coordination-view**: `assigned-to`、`delegates`、`supervises`、`verifies`、`reports-to`、`has-capability`、`can-access`
- **state/lineage-view**: `produces`（artifact）、`derived-from`（commit/lineage）、`evidenced-by`、`recovery-frontier`（预留）

typed edges + provenance = 边级引用（citation）的基础，正是"可查询证据链"要做到的事。

### 3.2 治理：接 claw-gov 契约，不另起炉灶

共享状态写入走 **governed update gate**（保留 claw-gov 的 L1-L6 或仅引用其 schema/permission/invariant/conflict 四查作为契约接口）。此部分在 detailed-design 澄清 claw-gov 的具体耦合方式（依赖 claw-gov npm 包 vs 定义最小接口让上层 clip），不在本文定死。

### 3.3 边界语言：为什么是伞形而非只做编排/记忆一侧

综述证明 task/agent/state 三者相互耦合（改动任务图会改变所需能力，换 agent 会失效通信/权限/状态）。单一伞形存储才能承载 **cross-graph 一致性**；拆成两个仓会造成"任务的投影无法引用状态图里的事实"这类硬伤。这也是用户选 2 而非 1/3 的理由被架构证实。

---

## 4. MVP（0.1.0 之后首个实现切片 — 名称待详细迭代定，此处给内容）

MVP 目标 = 一个**可跑的 graph 核心库**（纯内存存储可先用，接口抽象持久化）：

1. 图模型 ADT：typed Node/Edge、schema 化字段、provenance 附着。
2. 受治理写入 API（四查门 + transaction/rollback 原语）。
3. **序列化子图查询**（center + hop + 边类过滤 → triples），对齐 Anthropic 的 traceable-answer 消费方式。
4. 基础 two-view 演示查询（至少 task + state-lineage 两族边），证明"一图多用"。
5. vitest 单测 + 最小 export（plugin kit 骨架 + pi adapter 骨架预留）。

**协调边纳入 MVP**：coordination 是最贴近 devclaw 价值的一族，MVP 至少应含 assigned-to / delegates / verifies / supervises 几个核心边，做可查询的委托图样例，并可直连 devclaw 的 role map 导出做 demo；capability 全量建模与消息拓扑留后续。

---

## 5. Milestones（roadmap 骨架）

| 里程碑           | 内容                                                         | 说明                       |
| ------------- | ---------------------------------------------------------- | ------------------------ |
| **≤0.2（MVP）** | 图 ADT + 四查写门 + 子图序列化 + 状态谱系 + task/coordination 边样例        | 首版可交付内核                  |
| **0.3**       | 持久化后端（本地文件/sqlite 起步，可插拔）+ provenance/审计                   | 跨 run 存活                 |
| **0.4**       | devclaw role-map / pipeline 导图标(adapter) + trace 接入        | 与 harness 真耦合、可观察        |
| **0.5+**      | evolution 原语 + 复杂查询（hop/community）+ matrix-* / claw-mem 消费 | 进 System Intelligence 上层 |

（具体版本增长位以 future 发布惯例与 Kanban #xxxx 为准，此处仅方向。）

---

## 6. Use Cases（后续 GitHub Issue 种子）

| ID  | Title                                                     | Prio | Effort |
|:---:| --------------------------------------------------------- | ---- |:------:|
| UC1 | 序列化子图查询 produce triples(center,hops,filter)               | P1   | M      |
| UC2 | governed write gate(schema/permission/invariant/conflict) | P1   | M      |
| UC3 | typed-edge model + provenance 基础                          | P1   | S      |
| UC4 | state-lineage 记录原语（produces/derived-from/evidenced-by）    | P1   | M      |
| UC5 | devclaw role-map → coordination-graph 导出 adapter          | P2   | M      |
| UC6 | 持久化后端（sqlite/file 可插拔）                                    | P2   | L      |
| UC7 | trace/审计：who-when-what edge 级证据                           | P2   | M      |

---

## 7. 风险

1. **范围蔓延成"再造 devclaw"**：伞形图若被无限拉宽会与 devclaw/matrix-* 职责撞车 → 靠 Non-Goals §2 硬约束 + 里程碑顺序守住"存储/运行时，非流程引擎/决策器"。
2. **与 claw-mem/claw-ctx 功能边界模糊**（记忆图 vs 系统图）：claw-mem 管**agent 的记忆**（个人事实/偏好），claw-graph 管**系统级协作结构**（任务/agent/状态），界面对齐在 0.3 的 detailed-design，先不相容地合并。
3. **治理重复建设**：绝不重造 governance 轮子，走 claw-gov 契约（详细 coupling 在 design 澄清），否则角色混乱。
4. **graph DB 选型过早锁定**：MVP 用内存/简单存储，先证模型价值，再谈后端。

---

## 8. Background 一致性备注

- 立项源自 2026-09-03 探索「将 graph engineering 融入 devclaw/matrix-*/体系」；先读 3 篇论文，后定 claw-graph 为伞形第 10 个 claw-* 仓。
- 与 2026-09-03 commercialization 战略独立但互补：claw-graph 是可审计证据链叙事的又一引擎。

## Approval

**Status**: ⏳ 待 Peter（及本仓 Friday plan 门）approve 后拆执行任务。
