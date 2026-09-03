# claw-graph — Complete 9-Stage Pipeline Execution (Stage 6–9)

**Author**: Friday (ArchitectAgent)
**Date**: 2026-09-03
**Project**: claw-graph v0.1.0
**Type**: 流程完整性演练 — 走完 devclaw 全 9-Stage（DEPLOY→OPERATE→OBSERVE→GOVERN）
**PipelineId**: pipeline-20260903-v010-mvp+full9stage

---

## 0. 背景

claw-graph v0.1.0 已于今日完成 stage 1–5（PLAN→CODE→BUILD→TEST→RELEASE，实质经 inbox 完成并经 Friday 复核 / Edith 验收 / Peter 批准 / Karen 首发）。`.devclaw/pipeline-state.json` 已补镜像 1–5 为 completed，stage 6–9 待执行。

**为何走全 9-stage**：claw-graph 是第 10 个 claw-* 仓，作为新流程落点，完整走一遍 devclaw 9-Stage（含过去常被跳过的 DEPLOY/OPERATE/OBSERVE/GOVERN）可验证流程模型对"库项目"的完整覆盖与 gate 逐一通过。

## 1. 库项目语义映射（stage 6–9 对 claw-graph 的含义，非空转）

| Stage | Substage | Executor | claw-graph 具体含义 | 验收标准 |
|---|---|---|---|---|
| **6 DEPLOY** | deploy + deploy-verify | Karen | 让发布产物 @opensourceclaw/claw-graph**真正被消费方部署集成**（库的"投产"= 有可 import 的 registry 依赖被某仓安装验证）而非仅 publish 成功 | ✓ registry package 可被 `npm install @opensourceclaw/claw-graph@0.1.0` 真实拉到 ✓ 消费方(devclaw 或 matrix-claw,选择合适者)能 import 库入口(dist/src/index.js)跑一次 serializeSubgraph/queryLineage ✓ install 无 401/依赖缺失 |
| **7 OPERATE** | operate + health-check | Karen | registry 上已发布包的运行时健康巡检 | ✓ npm view/registry 可达,0.1.0 可见 ✓ dist 入口(resolve exports . )可 require 不炸 ✓ 无 peer/运行时缺失 ✓ git/gh repo 健康(无游离/冲突) |
| **8 OBSERVE** | observe + metrics-collect | Friday | 观察/度量收集发布后系统状态 + 流程复盘留痕 | ✓ 产出观察记录(registry 元数据、下游依赖现状=0、repo 健康、当轮 9-stage 时间线)写入 docs/observe 或 memory ✓ 识别改进候选(metrics) |
| **9 GOVERN** | govern + rsi-trigger | Friday | 治理审计 + RSI 改进提案触发 | ✓ 合规审计(license/卫生/.devclaw region/secret 泄漏扫) ✓ 产出 RSI 改进提案(从本轮流程挖 1-3 条) ✓ govern 记录 |

## 2. 任务分派（按 executor）

| 批次 | 目标 | 执行 | 投递 |
|---|---|---|---|
| Batch-1 | Stage 6 DEPLOY + Stage 7 OPERATE | Karen | inbox-deploy/ + inbox-operate/ |
| Batch-2 | Stage 8 OBSERVE + Stage 9 GOVERN | Friday 自执行 | 直接产出 docs + memory（Friday 职责合法） |

**依赖**：Batch-1 须先完成（DEPLOY/OPERATE 给 OBSERVE/GOVERN 提供数据来源如 registry 状态/health 结果）。

## 3. 关键决策点（需 Owner 知情）
- **DEPLOY 消费实证目标仓**：选择 devclaw 还是 matrix-claw 作为"第一个消费 claw-graph 的仓"做集成安装验证？(devclaw=role-map 导图 0.4 的自然宿主；matrix-claw=聚合宿主)。本演练建议用**一次性临时验证**(在 /tmp 或独立验证目录安装 import,不污染 devclaw/matrix 的 lockfile)——避免为了演示而给生产仓加未规划依赖。→ 待 Karen 执行时确认此做法合理。
- OBSERVE/GOVERN 产出为 Friday 自产文档/记录，不入 src（文档进 docs/，提案进 inbox-govern 或 RSI 通道）。

## 4. 边界
- 本演练不改 src 业务代码、不产生新发布（release 已完成 v0.1.0）。
- 6–9 阶段性 gate 各自判 passed 后,pipeline-state 更新到 GOVERN completed,完成"首个完整走通 9-Stage 的 claw-* 仓"记录。

## Approval
本计划为流程执行案，Friday 自管推进（OWNER 已授权"走完 stage6–9"）。逐 stage 产出与验收随 inbox 流转。
