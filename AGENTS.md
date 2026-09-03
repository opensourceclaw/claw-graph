# AGENTS.md — claw-graph

# Claw System Graph — 工作区指南

## 项目定位

claw-graph 是 OpenClaw claw-* 家族第 10 个成员，定位 **伞形"系统图谱存储/运行时"层**（System Intelligence 的图基座）。
把多 agent 协作中原本隐式的三种关系**显式化为可查询、可 trace、typed-edge、可治理进化的图结构**：

1. **任务组织图**（Task Organization Graph）——目标如何分解为子任务/工作流，依赖与并行关系
2. **Agent 协调图**（Agent Coordination Graph）——谁执行、谁监督/验证/委派，能力-权限-消息路径
3. **状态/谱系图**（Runtime State & Lineage Graph）——执行实际状态、产物谱系，支持故障定位与恢复

治理哲学延续 devclaw：**共享状态的更新必须经过 schema/permission/invariant/conflict 检查才 commit（governed update gate）**，演进基于证据与证据溯源，支持回滚。所有外部关系（预言图、typography、装配、本体）均有 provenance。

## 项目文件规范
- 对外 GitHub 产出（issues/releases）一律英文；内部文档用中文
- src/*.ts 实现投 Jarvis（inbox-code），Architect（Friday）只做规划/git-commit
- 发布动作（tag/GH Release/npm publish）投 Karen（inbox-release）

## 目录
- `src/` — TS 实现（投 Jarvis）
- `tests/` — vitest
- `docs/` — 架构/规划/分析
- `inbox/` — devclaw 多 agent 协议投递
