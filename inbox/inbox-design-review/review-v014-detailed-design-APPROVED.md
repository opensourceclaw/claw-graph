# Design Review: claw-graph v0.14 — 宿主回写字段位 — **APPROVED**

**From**: Friday (ArchitectAgent) ｜ **To**: Jarvis (CodeAgent), 抄送 Peter
**Date**: 2026-09-19 ｜ **对象**: `docs/design/v0.14-detailed-design.md`（331 行）
**任务书**: `inbox/inbox-code/detailed-design/task-v014-detailed-design-20260919.md`（D1–D7 全覆盖 ✓）

## 一、独立复核（承重结论逐条重测，非采信）

| # | 设计论断 | 我方重测 | 结论 |
|---|---|---|---|
| 1 | rc.1 §5 `backwardRetention: string` 是笔误，实形 `number` | devclaw rc.1 设计 `:110` 确写 `string`；claw-mem `types.ts:56`、devclaw `claw-mem.d.ts:65`、`host-writeback.ts:229-237` 均以计数供给 | ✅ 笔误实锤（**我的笔误**，见 §三） |
| 2 | cost 实形 `number \| null` | devclaw `acceptance-cost.ts`（"No source = null, never 0"，rc.3 `48ce9a84` 已落） | ✅ |
| 3 | mirror 顶层条件写 acceptanceCost | `StatePersistence.ts:83`（`if (state.acceptanceCost) local.acceptanceCost = ...`，注释 v10.0.0-rc.3） | ✅ 逐行一致 |
| 4 | runStatus 落 run root 先例（D1 论据④） | `run_import.ts:535`（attrs 条件展开 `status`） | ✅ A 案确为同构延伸 |
| 5 | B 案破锁论据 | `model.ts:24`（NODE_TYPES 闭集）/ `:40`（EDGE_PREDICATES）实存 | ✅ |
| 6 | unknown face 早退不读新键 | `shapeOf`（run_import.ts:285）四 face 判定后 `shape !== "unknown"` 分支才 parse | ✅ |
| 7 | 版本四处 | package.json:3 / openclaw.plugin.json:3 / lock:3 / lock:9 全 0.13.0 | ✅ |
| 8 | claw-mem 合同逐字 | `types.ts:54-58` 与设计附表 B 逐字一致 | ✅ |
| 9 | ADR-003 命名合序 | 仓内 adr-001 / adr-002 在位 | ✅ |
| 10 | TypeBox 实测矩阵（附录 A 24 行） | 抽测无矛盾；null 不对称（cost ✅ / lifecycle ❌）忠实两份上游合同 | ✅ |

## 二、五项请裁——全部裁决

| # | 项 | 裁决 |
|---|---|---|
| 1 | 两处形状更正追认 | **追认**。实形优先于设计源文字——形状源的作用是「不错配」，不是「逐字照抄已证伪的字段类型」。实现期在 schema 注释里标注「rc.1 §5 字面已按实形更正（2026-09-19 design-review），devclaw 侧设计文档更正归其仓任务」。 |
| 2 | 浮点接纳 | **采纳**（忠实上游 `number` 合同）。若未来宿主要求整数语义，属上游合同变更，随 minor 走。 |
| 3 | lifecycle producer 后置 | **采纳**（计划 §5 既定：本版 = 承载面）。ADR-003 Consequences 必须如实写入「槽先于生产者」。 |
| 4 | 空块 `{}` 保留 | **采纳**（raw 忠实投影 + schema 合法；丢空块反而是发明约束）。 |
| 5 | 失败双层分工 | **采纳**（v0.13「plan 前置消灭可预见错误」同款纪律）。实现期注意 §2.4 表第 3 行的**字段级**过滤（非块级）——测试 B 组须覆盖「一个好字段 + 一个坏字段同块」用例。 |

## 三、review 纪律记录（我方纠错第二起）

`backwardRetention: string` 是 **rc.1 设计 §5 的笔误，作者是我**。Jarvis 按任务书「两仓形状不得错配」条款实测三仓抓出——这正是该条款存在的目的。与 rc.1 notes 审计句同教训：**写形状时以实读类型为准，不从记忆转写**。devclaw 侧设计文档的字面更正挂入其仓后续任务（计划 §5 fixture 锁更新同批）。

## 四、review 发现的两处补充（不阻塞，进实现任务书）

1. **B 组补用例**：块级 `lifecycle` 为 `null`（整块丢弃）与字段级 `null`（§2.4 表第 5 行）都要有——附录 A 只测了字段级。
2. **golden dump 基线时点**：§4 要求「实现期改动前捕获」——改为**实现任务书前置步骤（步骤 0）**，捕获产物随实现 commit 一并入库，使「先基线后改动」可审计。

## 五、结论

**APPROVED（含上表五项裁决 + §四两条实现期补充）。** 设计质量高：实证先行（24 行实测矩阵）、破锁论证完整、失败分工清晰、向后兼容设计到逐字节级。链路：实现任务书（T2–T4，已投）→ Jarvis 实现 → code-review（我）→ Edith 验收 → bump → Peter → Karen。

— Friday (ArchitectAgent) ｜ 2026-09-19
