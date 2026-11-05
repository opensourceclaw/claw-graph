# claw-graph 理论待研究清单（graph engineering）

**日期**: 2026-10-19｜ **维护**: Friday｜ **触发**: Peter 18:56 要求
**对象**: claw-graph = 系统 Graph 存储/运行时（任务组织 / Agent 协调 / 运行时 Lineage 三视图；provenance、回归传播、证据包、治理演化门）

## 已本地化（`研究论文/graph engineering/`）

1. **Graph Engineering in the Era of LLM Agents**（2608.21156，吉林大学）✅ 本地已有
   - **claw-graph charter 的概念出处**（README 明示引用）。三关注点框架（Task Organization / Agent Coordination / Runtime State Management）与我们的三视图一一对应。
   - 待研究：v2 相对我们 charter 落地时新增了什么（clinical/enterprise 章节、capability-aware assignment、"更多边不等于更好"的协调成本论）——可能产出 charter v2 的对表修订。
2. **From Agent Traces to Trust: Evidence Tracing and Execution Provenance survey**（2606.04990）🆕
   - 与 claw-graph 的 evidence/trace/audit 面最直接相关。框架：claim 级事后归因 vs 运行时参数级 provenance 按风险分级选择；**记忆写入的 lineage**（文档→摘要→profile 的派生链，无显式 lineage 的派生记忆会被当可靠事实复用）——与 L5 观察清单的"派生物 provenance"互证。标准对照表：W3C PROV-DM / OpenTelemetry / OpenLineage / TRAIL / MAST。
   - 待研究：对照表逐项核对 claw-graph 的 14 谓词边模型与 `traceEvidence`——确认缺口（大概率缺 claim 级 support/contradiction/invalidation 类型边）。
3. **Seeing the Whole Elephant: Failure Attribution in MAS benchmark**（2604.22708）🆕
   - 多 agent 失败归因基准 + middleware 记录全请求的取证架构。与 `traceRegressionPropagation`（怀疑链回溯）/`locateFirstDivergence`（首次分歧定位）直接可比。
   - 待研究：其归因指标（first-fault accuracy）作为我们回归传播面的**外部基准**——我们只有结构性怀疑分，无 golden 集合，可考虑建一个小标注集对表。
4. **Causal Past Logic for Runtime Verification of Distributed Agent Workflows**（2605.20923）🆕
   - 异步执行中"决策只依赖因果可见事件"——日志顺序 ≠ 因果序。CPL 时序逻辑做运行时验证 guard。
   - 待研究：claw-graph 的 lineage walk 目前假设边即因果；多 agent 并发写入时同前缀日志可能不可见——**governed gate 是否需要因果可见性检查**是潜在 ADR 主题。
5. **Knowledge Graphs, the Missing Link in Agentic AI-based Formal Verification**（2605.06434，Infineon/IEEE ICICDT）🆕
   - KG 作为形式验证 agent 工作流的 traceable substrate：需求→IR→属性全程 tracelinks。
   - 待研究：tracelinks 模式对我们 evidence bundle 的"GitHub anchors + raw-mirror 之外"的第三类锚（规格/判据锚）有参考价值。

## 目录内已有、纳入同批研究

- **Procedural Graphs: Self-Evolving Execution Structures**（2609.09153）——自进化执行结构，与 claw-graph 的 governed evolution propositions 直接相关；
- Anthropic 知识图谱 playbook、Karpathy agent-DAG lineage——charter 另两个出处，charter v2 对表时一并复核。

## 精读状态更新（2026-10-19 晚 · 第三批完成）

- ✅ **TraceElephant（2604.22708）已精读**：recoverability-aware 失败步语义必须写进 locateFirstDivergence 的 ADR（否则怀疑分与外部 golden 不可比）；**edge/provenance 建议加 `inputRef`（决策时可见上下文引用）**——全观测下 step 级归因 16%→30% 的来源；开源 220 条标注 trace 可做怀疑分外部对表。
- ✅ **因果过去逻辑 CPL（2605.20923）已精读**：lineage 边因果语义未定义是潜在 ADR（单写者现状够用；多 agent 并发需向量时钟）；`invalidates` 谓词获得精确场景形态（episode 边界+身份匹配）；查询面缺失引用采用安全默认（不可见=不成立）；guard 本体踩红线不吸收，吸收为审计回放面。
- ✅ **KG 形式验证 tracelinks（2605.06434）已精读**：工具输出=持久可查询图内容、失败工件与成功工件同级建模、有限重试+显式降级（3 次禁用+人工）——三条均可作 evidence bundle/演化门的 charter 对表参考。

**graph engineering 目录 8 份文件全部完成精读/吸收**（3 旧吸收于 charter、5 新精读笔记齐备）。

## 历史状态（2026-10-19 晚·第二批）

- ✅ **Procedural Graphs（2609.09153）已精读**：`精读-ProceduralGraphs-2609.09153-20261019.md`。红线确认——在线指导回路整体不可吸收（图是决策者一部分）；可抄项全为小工作量：procedural-edge 边属性约定（condition/guidance/pitfalls，ADR 级）、被拒 propositions 查询面、h=2/w=3 默认参数文档化。
- ✅ **From Agent Traces to Trust（2606.04990）已精读**：`精读-AgentTracesEvidenceTracing-2606.04990-20261019.md`。三个高价值发现：①**最大缺口 = 语义支持族三谓词全缺**（Support/Contradict/Invalidate；可先做 `invalidates` 单谓词，小-中）；②edge provenance 建议加 `origin` 字段（instrumented/declared 区分，小）；③bundle contentHash 已领先 survey 语料（可升 ADR 声明），但 audit log 无防篡改如实记缺口；④regression 怀疑分在 bundle 中应加 `inferred` 标注（结构性推断≠已确证因果，小）。
- ## 待精读余（✅ 2026-10-19 晚已全部完成）

- ✅ **2604.22708 TraceElephant**（`精读-TraceElephant失败归因-2604.22708-20261019.md`）：失败步定义须采用 recoverability-aware 语义（错过恢复点=决定性步，非最早可见错误），locateFirstDivergence 需 ADR 明确；高价值可抄 = provenance 加 inputRef（决策时可见输入，step 级准确率 16%→30% 的来源）；外部基准可用其开源 220 条标注 trace 对表怀疑链算法。
- ✅ **2605.20923 CPL**（`精读-因果过去逻辑CPL-2605.20923-20261019.md`）：日志顺序≠因果序，lineage 边因果语义等级（串行/向量时钟）是待写 ADR；在线 guard 不可吸收（决策者红线），可吸收为审计回放面 + gate 第五查（因果可见性）的数据底座；`invalidates` 与其 episode 定界模式（pending 重置+身份等式）互证，缺失引用=支持不成立的安全默认值得采纳。
- ✅ **2605.06434 KG 形式验证**（`精读-KG形式验证tracelinks-2605.06434-20261019.md`）：第三类锚（判据/criterion 锚）确认可抄，小-中；invalidates 传播语义采用 property-granular 下游闭包模式写 ADR；run-context 锚（工具版本+配置哈希）补 bundle 可复现性；警示 = 其 tracelinks 自建自链无 ground truth，判据锚需防伪证据面。

## 外围观察（未下载，低优先）

- MAS-on-the-Fly（测试时动态适配 MAS）、CARD（条件拓扑设计）、Self-Organizing Agents（去层级自组织优于设计结构）——协调拓扑理论，claw-graph 目前是被动记录面，若未来做"图驱动编排"再启用；
- Helicase（不确定性引导 KG 构建）——KG 构建方法论，与我们"从 ledger 导入"模式差异大。

## 研究纪律

- claw-graph 是**结构化基底，不是决策者**（charter 原文）——任何"图上做推理/决策"的论文吸收都要先过这条红线；
- 每篇产出：charter/ADR 对表差异清单，不直接改代码。

—— Friday 2026-10-19 19:00（摘要级核读）
