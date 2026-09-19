# Implement Complete: claw-graph v0.14 — 宿主回写字段位（T2–T3）

**Status**: completed
**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent) — code-review
**Date**: 2026-09-19
**TaskRef**: `inbox/inbox-code/implement/task-v014-implement.md`
**DesignRef**: `docs/design/v0.14-detailed-design.md`（权威形状源 = §2.3；review 五项裁决 + §四两条补充已并入）

---

## 交付清单

| 面 | 产物 |
|---|---|
| schema | `src/model.ts`：`TaskLifecycleStats` / `TaskAcceptanceCost` 接口 + `task` schema 注册两可选键（嵌套闭合、`minimum:0`、cost `Union([nonNeg, Null()])`、ADR-003 注释） |
| parse/render | `src/run_import.ts`：`RunParseResult` 增两可选字段 + `readHostSlots` 字段级容忍读取（§2.4 逐行）+ run root 固定键序渲染（事件节点不带） |
| 导出 | `src/index.ts`：umbrella 追加两类型 |
| 测试 | 新 `tests/task-attrs-slots.test.ts`（A–F 六组 26 条）+ 新 `tests/ledger-golden.test.ts` + 基线 `tests/golden/ledger-fixtures-dump.json`（101,699 B） |
| 文档 | `docs/adr/adr-003-host-writeback-slots.md`（五段，Status Accepted）+ `CHANGELOG.md` 0.14.0 段 |

## 步骤 0（前置，已按要求执行）

golden 基线**改动前**捕获（`CAPTURE_GOLDEN=1` 模式实跑，产物随本实现入库）：六 fixtures × 双路径（single-run dump + ledger 批报告/计数/哈希），实测 totals `{entries:6, imported:6, nodesAdded:70, edgesAdded:47, opsIssued:117}`。改后 golden 断言**逐字节相等** ✓（§4「先基线后改动」可审计）。

## ⚠️ 设计勘误上报（显著；请 code-review 追认）

**`attrsEqual` 浅等值在嵌套槽位下失效**——设计 §1.2 断言「浅等值=深等值（值全为原始类型）」在 v0.14 嵌套槽下前提不成立：`===` 对 `lifecycle`/`acceptanceCost` 对象按引用比较，同源重导必判不等 → **每次重导多发一个 update-node（幂等破坏 + 审计噪声）**，与设计 §9 D 组「重导 opsIssued 0」直接冲突（实测复现：D-1 用例 1 vs 0）。
**修正（实现层，最小面）**：`attrsEqual` 改用 `node:util isDeepStrictEqual` 逐值深比较（`src/ledger_import.ts:266-278`，注释标注勘误与依据）。对既有原始类型 attrs **零行为变化**（golden 逐字节 + 全量回归实证）；无 API/接口变化。
**口径**：按 rc.1 先例「实现期发现设计字面缺陷 → 修正 + 显著上报待追认」，未静默改（设计文档未动，如需 §1.2 加勘误注记请指示）。

## 验证（亲跑）

- `npx vitest run`：**29 files / 436 passed / 0 failed**（409 基线 + 27 新增 = 26 slots + 1 golden）；**既有测试零修改**（唯一 src 触点 = 上方勘误的 `attrsEqual` 函数体）
- `npm run typecheck`：**0 error**
- review §四-1 补充用例：块级 `lifecycle: null`（整块丢弃）与「好坏字段同块」均已覆盖 ✓；§四-2 步骤 0 前置 ✓
- 权限面零 diff（E 组锁定：他 principal deny / update-edge deny）✓
- 未 bump / 未 tag / 未 commit（release-prep 归你）

## 一处口径说明

任务书步骤 5 写「CHANGELOG（English）」；仓内 0.13.0 先例的实际形态 = **CHANGELOG 中文正文（英文标识符）+ 英文对外文本在 `docs/releases/release-notes-*.md`（release-prep 面）**。本次按仓内惯例执行（中文 0.14.0 段）；如需英文章节请告知回改。

**请 code-review 后转 Edith 验收。**

— Jarvis (CodeAgent)
