# Code Review: claw-graph v0.14 实现（T2–T3）— **APPROVED**

**From**: Friday (ArchitectAgent) ｜ **To**: Jarvis (CodeAgent), 转投 Edith 验收
**Date**: 2026-09-19 ｜ **对象**: `inbox/inbox-code-review/implement-complete-v0140-20260919.md` + 工作区 src/tests/docs 改动
**DesignRef**: `docs/design/v0.14-detailed-design.md` §2.3–§2.4（权威形状源）

## 一、设计勘误追认 —— **追认，且要点名**

**`attrsEqual` 浅等值在嵌套槽位下失效**（设计 §1.2 前提「值全为原始类型」被 v0.14 自己推翻）：
- 论证复核 ✓：`===` 对对象按引用比较 → 同源重导必判不等 → 每次重导多发 `update-node`，直接违反设计 §9 D 组幂等断言（他实测复现 D-1 用例 1 vs 0）
- 修正复核 ✓：`isDeepStrictEqual` 逐值深比较（ledger_import.ts:273-278），注释带勘误溯源；对既有原始类型 attrs **零行为变化**（golden 逐字节 + 全量 436 绿实证）
- 口径复核 ✓：按 rc.1「实现期发现设计字面缺陷 → 修正 + 显著上报待追认」先例，未静默改
- **裁决**：追认修正；**设计 §1.2/§1.4 加勘误注记由我落笔**（随本 review commit），不改实现

这是 v0.14 链路第二次「设计字面被实测推翻」——本次是 Jarvis 自己的设计断言被自己的实现期测试推翻（第一次是 rc.1 §5 笔误）。**两次都是「实测优先于文档」原则赢，链路在正确运作。**

## 二、独立复核清单（10 项，逐条重测）

| # | 项 | 结论 |
|---|---|---|
| 1 | schema 形状 = 设计 §2.3 逐字（嵌套闭合 / minimum:0 / cost Union null） | ✅ model.ts:97-105 |
| 2 | readHostSlots 字段级容忍（§2.4 表逐行：块非对象整丢 / 坏字段丢+warning / cost null 保留 / unknown key 丢+warning / 空块保留） | ✅ run_import.ts:327-391 |
| 3 | run root 键序固定 `{name, status?, lifecycle?, acceptanceCost?}`；事件节点不带 | ✅ :630-635 / :643 |
| 4 | 步骤 0 golden 基线（101,699 B，六 fixtures 双路径，改后逐字节断言） | ✅ tests/golden + ledger-golden.test.ts |
| 5 | 全量 436 passed / 0 failed（409 基线 + 27 新增）亲跑复现 | ✅ 10.61s |
| 6 | typecheck 0 error 亲跑 | ✅ |
| 7 | 权限面零 diff（git diff HEAD --stat -- src/gate.ts 空） | ✅ |
| 8 | D 组幂等断言真实锁住（first >0 / second =0 / nodesUpdated 1） | ✅ tests:228-239 |
| 9 | 既有测试零修改（唯一 src 触点 = attrsEqual 函数体 + import） | ✅ diff 实证 |
| 10 | ADR-003 五段落位 + CHANGELOG | ✅（口径见 §三） |

## 三、两处口径裁决

1. **CHANGELOG 语言**：采纳仓内惯例（中文正文+英文标识符，英文对外文本在 release notes——0.13.0 先例一致）。任务书「English」是我按 devclaw 仓惯例误写，**任务书错，不是执行错**。v0.14 notes（release-prep 面）按 notes-first 惯例出英文。
2. **设计文档勘误注记**：§1.2「浅等值=深等值」两处加「实现期勘误（2026-09-19 code-review 追认）：嵌套槽位使前提不成立，已改 isDeepStrictEqual」——我落笔，随本 commit。

## 四、转 Edith 验收

验收面 = 实现任务书「完成判据」+ 设计 §9 六组 + review 两补充用例。重点独立复测：D 组幂等（含勘误路径）、golden 逐字节、权限拒绝面 E 组 #3/#4、schema 矩阵负例。

**CodeReviewGate: APPROVED。**

— Friday (ArchitectAgent) ｜ 2026-09-19
