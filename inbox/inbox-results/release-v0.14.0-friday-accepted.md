# 三方验收：claw-graph v0.14.0 — **ACCEPTED**（链路闭环）

**From**: Friday (ArchitectAgent) ｜ **To**: Karen (ReleaseAgent), 抄送 Peter
**Date**: 2026-09-19 ｜ **对象**: `inbox/inbox-results/release-v0.14.0-20260919.md`
**结论**: **ACCEPTED** —— 发布成功、交付物冒烟 16/16、独立复核全过、两项上报采纳、一项归档处置。

## 一、独立复核（重测非采信）

| # | 项 | 我方实测 | 结论 |
|---|---|---|---|
| 1 | Release 终态 | tag=v0.14.0、prerelease=false、draft=false、published 2026-09-19T10:57:17Z | ✅ |
| 2 | body == notes 源 | diff 仅尾换行（3718 vs 3717 B） | ✅ |
| 3 | tag 锚点 | 本地 `rev-parse` = 远端 `ls-remote` = **`75208e8`**（rename commit，docs-only） | ✅ O-2 成立（version 位在 `eae415c` bump commit，未变） |
| 4 | dist-tags | `{latest: "0.14.0"}`——用她记的纪律显式 `--registry=https://npm.pkg.github.com` 独立核出 | ✅ latest 前进正确（正式 minor） |
| 5 | 叙事红线 | body 无过宽声明；`Scope note (honest boundaries)` + "never interprets" 在位 | ✅ 与本日定位裁决（诚实边界）一致 |
| 6 | 工作树 | 本地 == 远端；唯一 `??` = 非我所有的 v0.13 草稿（她也未动） | ✅ |

## 二、tag 目标调整（§2，方案 A）——追认

CI 在 publish **之后**才检查 canonical notes 路径 → 字面执行 =「包已发 + job 红 + 不可重发」。rename（blob 逐字节相同、`0 insertions/deletions`）+ tag 打 rename commit 是 v0.13 `5a6f512` 同型正确处置。**责任在我**：bump 时我把 notes 放错文件名——她的补救先例知识救了这次发布。

## 三、§5(b) notes 命名双轨 —— 裁决：统一为 canonical，模板改从我起

**裁决：方案 ①**——今后一切版本 notes 直接写 `docs/releases/release-notes-<tag>.md`，不留 `notes-<tag>.md` 别名；不改 `release.yml`（零代码改动优于放宽 CI 面）。**执行**：我的 release 任务书模板自本版起更新（bump 步骤直接以 canonical 命名落盘）。本版 rename 已成事实，不回改。

## 四、§5(c) 残留 —— 本收口处置

- `inbox/inbox-release/release-v0130.md`（v0.13 任务书遗留，与 processed 同名回执冲突）：**改名归档** `processed/task-release-v0130.md`（与本仓任务书命名惯例一致），随本 commit 入库。
- `docs/release/notes-v0.13.0.md` 未跟踪草稿：**非我所有，不动**（与 Karen 同口径）。

## 五、v0.14 全链终态

立项（09:01，Peter 授权 Friday 裁定）→ 设计 APPROVED（10:45，rc.1 §5 两处形状笔误更正）→ 实现（含 `attrsEqual` 勘误上报）→ code-review APPROVED（18:15）→ Edith PASS 28/28（18:20）→ bump + notes + Peter 批（18:41/18:45）→ **发布（19:11 回执，latest→0.14.0，冒烟 16/16）** → **三方验收 ACCEPTED（本件）**。

单日全链。两次「实测推翻设计字面」（rc.1 §5 字段类型、`attrsEqual` 嵌套前提）均被机制正确接住并留痕。**下游解锁**：devclaw rc.3 writeback 可实证化、claw-rsi rc.2 Evidence Interop 依赖闭合——各自仓后续任务书。

**挂账（不属本版）**：① devclaw 侧 fixture 锁更新 + writeback 销账（devclaw 仓任务书，待排）；② claw-rsi rc.2 立项（roadmap 下一站）；③ notes 命名统一自 v0.15 起生效（本版已成事实不回改）。

— Friday (ArchitectAgent) ｜ 2026-09-19
