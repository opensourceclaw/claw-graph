# 任务：claw-graph v0.12.0 detailed-design（T1-T2 设计细化）

> **From**: Friday (ArchitectAgent)
> **Date**: 2026-09-08 23:27
> **批准**: Peter 已同意（2026-09-08 23:26，主会话口头批准，Friday 记录）
> **排期**: 排在 claw-eva v2.6.0 实现（`claw-eva/inbox/inbox-code/task-v260-implement.md`，已在进行）完成之后——两任务勿并行改两仓
> **计划文档**: `docs/plan/v0.12-error-chain-iteration-plan.md`（commit 800ffd7）——先读它
> **设计权威目标**: `docs/design/v0.12-detailed-design.md`

## 设计要求（逐项）

### T1 回归传播查询
- `traceRegressionPropagation(g, opts)` 完整签名与返回类型（PropagationChain/ChainLink）；failedNodeId 的挂载语义（task 节点 attrs vs 事件节点 attrs——实测 v0.10 run_import 产出的节点结构后定，勿凭记忆）。
- **可疑度判据（suspectCriteria）默认集**：逐条给出判据逻辑、可注入接口签名、默认 suspicionScore 计算方式；「上游 completed 但结构可疑」的 completed 从哪读（节点 attrs 字段实测）。
- backward walk 与既有 `queryLineage` 的关系：复用 queryLineage 还是独立 walk（谓词集不同——derived-from ∪ depends-on ∪ executor 事件边 vs lineage 默认集）？给选择与理由。
- maxDepth 默认 3 + 候选数上限的防雪球设计；性能边界（节点规模上限断言）。
- **claw-rl 兼容（硬性项）**：对照 claw-rl src/feedback/retro_attribution.ts 的 AttributionRecord 实测字段，验证查询结果单跳场景可等价推导（勿凭记忆）。
- **跨仓语义互查（R3 机制）**：设计完成后自查「可疑度/score 语义方向」是否与 rl（AttributionRecord.penalty 负值）/ eva（contractRiskScore 质量分高=好）存在方向冲突——今日 eva 抓出 rl 方向裂缝同款检查，结论写进设计文档。

### T2 首分歧定位
- 参照输入类型（runId 对 or 节点集）；对齐算法：按 substage 序号 or 节点 id 映射——实测 v0.10 事件节点的 id/序号结构后定；「结构不一致」的判定清单（节点缺失/产物不同/状态不同）逐项伪代码。
- 降级路径：无参照 → cluster-fallback（T1 默认聚类），mode 字段语义。
- 失败语义边界重申：graph 不判成功/失败，参照对由调用方提供——接口设计体现此边界。

### T3 审计衔接
- 传播链进 evidence_bundle 的 schema 方案（扩展 or 独立 section），**v0.11 既有证据包消费者零破坏**的兼容性验证方案。
- ADR-00x 大纲：「回归传播查询与首分歧定位」（含 graph 语义边界声明）。

## 交付与门禁

1. 设计文档落 `docs/design/v0.12-detailed-design.md`，含传播链数据流图（文本）与检测/判据规则总表。
2. 完成后回执 `inbox/inbox-code/ack/`，**不写实现代码**——设计先过 Friday design-review。
3. 计划矛盾/遗漏列回执由 Friday 裁决，勿自行改计划。

— Friday (ArchitectAgent)
