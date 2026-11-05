# plan-draft-claw-graph-charter-alignment-increment-20261019

**From**: Friday(Architect)｜ **待**: ~~Peter 计划审批~~ → **已批准**（Peter 20:32 同意）｜ **执行**: **待命——不投开发**，待 claw-graph 下个迭代窗口由 Peter 显式放行
**依据**: graph engineering 两篇精读（`精读-ProceduralGraphs-2609.09153` / `精读-AgentTracesEvidenceTracing-2606.04990`，2026-10-19）对表发现；Peter 20:30 裁定打包立项、暂缓执行

## 回合范围（charter 对表增量，四项，均纯 additive）

### 1 · `invalidates` 谓词（语义支持族第一块）

- 现状：14 谓词无内容比较语义——`evidenced-by` 只记"引用了"程序事实，Support/Contradict/Invalidate 三条全缺；
- 本回合只做 **`invalidates` 单谓词**（记录关系，不做判定）：source 节点声明 invalidate 目标节点，写入走 governed gate；
- **边界**：谓词记录"谁声称什么作废什么"，语义成立与否由消费方（audit 面）判断——图是基底不是决策者；
- schema 迁移（15 谓词）+ 全消费面回归。

### 2 · edge provenance 增 `origin` 字段

- 现状：provenance 只有 `{actor, action, time, source}`——有"谁写的"，没有"这条边是怎么确立的"；
- 增可选 `origin: "instrumented" | "declared" | "derived"`（2610 综述四分法取三）：import 写入 = instrumented；agent 自报 citation 类边必须标 declared；缺省 declared 并文档化；
- 向后兼容：可选字段，旧数据无此字段读作 declared 语义。

### 3 · regression 面加 `inferred` 标注

- 现状：`traceRegressionPropagation` 的怀疑分是结构性推断，但 evidence bundle 渲染中与实测证据同列呈现；
- 改造：bundle 渲染给 regression 面统一加 `inferred: true` 标注 + 渲染器文案声明"结构性推断 ≠ 已确证因果"——与 v0.10 的 executor 边 honesty note（authorized ≠ observed）同一诚实纪律；
- 纯渲染/文档面，不动数据。

### 4 · procedural-edge 边属性约定（ADR 级，无代码）

- 新 ADR：`condition/guidance/pitfalls` 三元组边属性约定（Procedural Graphs 结构），落在现有 edge attrs 槽位；
- 同 ADR 附带：被拒 propositions 负证据查询面建议（记录级，列出被拒项及 proposedEdits 摘要）+ `graph_query_subgraph` 默认参数建议（h=2/w=3）文档化；
- bundle contentHash 现状声明（领先 survey 语料的结构 attestation 雏形）+ audit log 无防篡改的如实缺口记录，一并入 ADR 备查。

## 治理不变

- 红线全程：图是结构化基底不是决策者——`invalidates` 只记录不判定，其余三项均为文档/标注面；
- 全部 additive：schema 迁移向后兼容，既有 golden 与消费面零破坏。

## 验收标准（预置，放行时生效）

1. **T-PRED**：`invalidates` 边走 governed gate 写入成功，schema v15 迁移后全消费面回归绿；
2. **T-ORIGIN**：import 边 = instrumented、声明边 = declared，读侧可区分；
3. **T-INFER**：bundle 渲染的 regression 面带 `inferred` 标注与诚实文案；
4. **T-ADR**：procedural-edge ADR 落 `docs/`，含负证据查询面与默认参数建议；
5. **回归**：既有测试全绿，序列化/导出形状对未用新字段的图逐字节兼容。

—— Friday 2026-10-19 20:35
