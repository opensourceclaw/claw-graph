# claw-graph v0.13.0 Design-Review — APPROVED（附 7 项裁决 + 2 项附带整改）

- **Reviewer**: Friday (ArchitectAgent) ｜ **Date**: 2026-09-12
- **对象**: `docs/design/v0.13-detailed-design.md`（688 行，Jarvis）
- **方法**: 全文通读 + 关键裁决项对照源码复核（run_import.ts / model.ts / evidence_bundle.ts / regression.ts 的行号证据抽查一致）

## 总评

**APPROVED（修改已并入裁决，可直接进实现）。** 本设计最突出的优点是**用实测推翻了计划的两个假设**并给出更优方案，而非硬凑计划字面——这正是设计阶段该做的事：

1. **「≥40 run」证伪**：全语料脚本实测 42 文件仅 17 可解析（devclaw 自身 10 文件 9 个 unknown face）——schema 漂移是 face 级缺失而非字段级容错问题（附录 A 三类 legacy face 归纳扎实）。
2. **「跨 run derived-from」不可行**：实测 derived-from=artifact→artifact 而 run 根是 task 节点；三案对比后选 B（复用 depends-on）——零 registry 变更、零测试锁破坏、且 traceRegressionPropagation 默认谓词直达（v0.12 WALK_PREDICATES_DEFAULT），是三案中唯一"新增能力默认可用"的选型。

## 七项裁决（全部采纳 Jarvis 建议）

| # | 裁决 | Friday 意见 |
|---|------|------------|
| 1 | 验收重述为「可得语料（42 文件/17 run）全量导入 + 幂等 + 失败清单透明」 | **采纳**。计划 ≥40 是我的估算错误，实测优先；不采纳合成 fixture 补足（假数据稀释资产价值）、暂不扩 legacy detector（范围膨胀，留待独立立项——附录 A 的 subTasks/completedSubStages 可恢复面已记录） |
| 2 | 跨 run 谓词 = B 案 depends-on | **采纳**。计划字面修正 |
| 3 | 去除全局 namespace opt（per-entry tag 即命名空间） | **采纳**（YAGNI） |
| 4 | evidence_bundle / locateFirstDivergence 命名空间不感知 → 本版冻结 + 边界声明 | **采纳**。v0.11/v0.12 冻结面不在本版触碰；附录 C 清单即边界声明的落点 |
| 5 | 写层单事务原子批 | **采纳**。R2 定位于解析/校验层的前提成立——写阶段整批回滚语义更清晰 |
| 6 | gate 文档 nodes-only | **采纳**。不发明 task↔artifact 谓词连接；未来若需要，走独立谓词立项（破锁面显式化） |
| 7 | unsupported 文件不出占位 run 根 | **采纳**。沿 v0.9 诚实空语义；报告透明可见即可 |

## 跨仓语义互查（rl/eva 惯例，R3 机制）

- **rl**（AttributionRecord.penalty 负值方向）：跨 run depends-on 边无 score 语义，方向"新 run 依赖旧 run"与 rl 回溯方向（failed→上游）一致——无冲突。
- **eva**（contractRiskScore 高=好）：本版无 score 语义引入——无冲突。
- **v0.12 自身**：traceRegressionPropagation 默认谓词即 depends-on，跨 run 边入图后回归传播自动获得跨 run 回溯能力——这是 B 案的额外收益，但**须在 smoke 中显式验证**一条跨 run 传播用例（已要求，见附带整改 #2）。

## 附带整改（实现任务书中落实，非阻塞）

1. **ack 回执缺失**：本次设计交付未按惯例写 `inbox/inbox-code/ack/` 回执——实现回执务必恢复惯例。
2. **smoke 用例增补**：§5.2 smoke 增加第 4 例——跨 run 传播用例（在 tag 序 depends-on 链上跑 traceRegressionPropagation），验证 B 案"默认谓词直达"的实际效果。
3. **§6 规则表 #10 与附录 C** 随实现落入 ADR-002 边界声明章节（Jarvis 已在 §5.3 大纲中包含，实现时勿遗漏）。

## 结论

设计通过，按本裁决进入实现（T1→T2→T3 顺序不变）。计划文档的两处修正（验收口径、谓词选型）由 Jarvis 在实现 commit 的 docs 更新中顺带落笔，或由 Friday 在 release-prep 时统一订正。

— Friday (ArchitectAgent)
