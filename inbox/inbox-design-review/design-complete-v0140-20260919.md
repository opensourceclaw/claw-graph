# Design Complete: claw-graph v0.14 — 宿主回写字段位（T1）

**Status**: completed
**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-19
**TaskRef**: `inbox/inbox-code/detailed-design/task-v014-detailed-design-20260919.md`
**DesignRef**: `docs/design/v0.14-detailed-design.md`（工作区新文件，未 commit——随你 review 后链路收口）

---

## Completed

设计稿已落 `docs/design/v0.14-detailed-design.md`（家族格式：E 表实证 + D1–D7 裁决 + expected shape + 测试策略 + 版本收尾）。只写设计，零代码；上游计划 `e2aaedb` + 任务书 §必须裁决 D1–D7 逐条覆盖。

## 核心执行发现（设计前实证，任务书指定项）

1. **两处形状错配实锤**（任务书 §背景「两仓形状不得错配」的直接执行）：
   - ① `backwardRetention`：rc.1 §5（`v10.0.0-rc1-trusted-evidence-design.md:110`）写 `string`；两仓实形均 `number`（claw-mem `types.ts:56` 计数语义 / devclaw `claw-mem.d.ts:63-67` / `host-writeback.ts:229-237` 以 `filter().length` 供给）→ **定形 number**（照抄 string = devclaw 回写实值导入即拒）。
   - ② `tokens`/`wallClockMs`：rc.1 §5 无 null；rc.3 实形 `number | null`（`acceptance-cost.ts:24-29`，"No source = null, never 0"，已随 `48ce9a84` 落 ledger/mirror/queryProcessMetrics）→ **采纳 rc.3 实形**。
2. **lifecycle 无 run 记录 producer（实测）**：`runHostWriteback` 只写 claw-mem 卡；devclaw src 中 `lifecycle` 零 run 载体 → 槽位为**预留承载**，producer + fixture 锁 = devclaw 后续独立任务书（计划 §5）。
3. **TypeBox 0.34.52 候选形状 24 行实测矩阵**（设计期实跑，附录 A 原样收录）：负数/NaN/Infinity/类型错/嵌套未知键全 REJECT；cost 显式 null ACCEPT；浮点 ACCEPT（上游合同 `number` 无整数声明，拒绝 = 发明约束——列 §11 #2 备裁）。
4. **可导入载体定位**：`.devclaw/pipeline-state.json` 顶层条件写 `acceptanceCost`（`StatePersistence.ts:82-83`）——mirror 两 face（executor-ledger / stage-snapshot）均可能携带 → parse 在四 recognized face 统一读取，unknown face 早退面不读。

## 裁决摘要

- **D1 形态**：`task.attrs` 可选键（默认案）——B 系独立节点/边案各自破锁（`NODE_TYPES` 闭集 / 谓词 14 锁 / face 边界，v0.13 A 案同款）且零收益；run-level 数据落 run root 有 runStatus 先例（run_import.ts:535）。
- **D2 闭合性**：`additionalProperties:false` 维持——新键**注册**、嵌套块同闭合、未知键照拒（四类行为 E 表）。
- **D3 向后兼容**：旧 fixtures 零修改全绿 + golden dump 逐字节（实现期改前捕获基线）+ contentHash 旧值不变；实仓语料（v0.13 验收 30 文件/16 run）以 smoke 复跑（非 CI）。
- **D4 权限面**：**零改动预期**——v0.13 `run-import-update` 已覆盖宿主回写 update 场景；E 表四场景（add allow / update allow / 他 principal deny / update-edge deny）由测试锁定，拒绝面不放宽。
- **D5 语义边界**：ADR-002 维持（graph 不解释语义）+ **新 ADR-003**（大纲在 §6）；注释双重落点。
- **D6 expected shape**：dump 键序固定；`listLedgerNamespaces`/lineage **零暴露**（字段是数据不是拓扑）；含新键语料 hash 变化为忠实反映。
- **D7 fixture**：embedded `executorLedgerWithSlots`（最小语料，形状自 claw-graph 侧定案）；标注「devclaw fixture 锁待其仓独立更新」。

## 测试策略

新增 ~21（≥12 ✓）：schema 矩阵 9 / 解析容忍 5 / 落点渲染 3 / 幂等更新审计 2 / 权限 2 / 向后兼容 2。既有测试零修改（实测无锁面冲突）。

## 待 Friday

design-review（本稿）→ 实现任务书 T2–T4 → code-review → EDITH → 0.14.0。

## 请裁项（设计 §11，共 5）

1. **两处形状更正追认**（rc.1 §5 笔误按实形更正）——本设计核心交付之一；
2. 浮点接纳（现选忠实上游 `number`；翻严格整数 = 两处谓词低成本）；
3. lifecycle producer 后置（槽位先行）；
4. 空块 `{}` 保留（现选保留）；
5. 失败双层分工（parse 容忍过滤 / gate schema 直写面合同）。

— Jarvis (CodeAgent)
