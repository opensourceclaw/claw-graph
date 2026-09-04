# claw-graph v0.9 — devclaw run-record field-gap report（T4 产出, L1b 决策依据）

**依据**: docs/design/claw-graph-v0.9-detailed-design.md（D5）
**数据来源**: 实测 —— 20 文件 schema 勘察 + 三型 fixture 镜像（DEVCLAW_RUN_FIXTURES, 2026-09-04）
**License**: Apache-2.0

---

## TL;DR

v0.9 run-import 的诚实克制产出了能证明什么、不能证明什么的清晰边界。能:run 推进链
（substage-chain/stage-history）+ stage 状态快照落 task 视图,provance/audit 全程可查。
不能:回答「谁执行了什么」「为什么暂停」「产物在哪」「授权依据是什么」——这些字段在
真实 devclaw 记录里不存在或非结构。本报告把每个缺口落到 devclaw 侧最小增强建议,供
L1b 决策（下一轮 devclaw 记录增强 or claw-graph 适配扩展）。

## 缺口清单（实测驱动）

### G1 富 coordination:executor / codeAgent 归属缺失

- **实测**:20 文件全扫 E7 确认 —— 无 executor/codeAgent/author 字段;substage 过渡只有
  from/to/timestamp/gateChecked/gatePassed。链是「序」不是「人做的序」。
- **落图影响**:run-import 只产 task 视图 depends-on 链;agent/executor 型节点零产
  （D3 有则加、无则省）;解析层遇真实含 executor 的记录只记 warning,不半实现。
- **证明局限**:问「这段由谁完成 / 是否 AgentUser 在跑」图上无答。
- **devclaw 增强候选（L1b）**:subStageHistory 过渡条目 + `executor: {role, name, id?}`
  或事件级 `codeAgent`;claw-graph 侧解析后映射 agent 节点 + `executed` 谓词或
  attribution 边。

### G2 叙述缺口:note / reason 无槽位

- **实测**:stage-snapshot 的 PLAN stage 带 note（如「v0.9 devclaw run import PLAN(user 授权第一步)」）;
  E8 task schema = {name, status?} additionalProperties:false —— note/reason **无模型槽位**。
- **落图影响**:note 宽容丢弃（不逐条 warning,归本报告）;run 根/事件节点 attrs 无法携带
  叙述性上下文,「为什么停在 PLAN」图上无答。
- **devclaw 增强候选（L1b）**:模型槽位（E8 需动 NodeTypeSchemas.task 加 note? /
  reason?）或独立 note 查询面;动模型 = 全仓 schema 升级评估,不进 v0.9。

### G3 commit-artifact:产物引用缺失

- **实测**:过渡记录无 commit/artifact 字段;「git-commit」只是 substage 名,不是 commit
  引用。「acceptance → git-commit」链无法带 commit sha / artifact id。
- **落图影响**:artifact 型节点零产;「这版代码在哪」图上无答。
- **devclaw 增强候选（L1b）**:过渡条目 + `commit: {sha, repo?}` / artifact 引用;
  claw-graph 已有 artifact 型 + 谓词面,解析层扩展即可落图。

### G4 authorization:授权记录缺失

- **实测**:全扫无 authorization/approval 字段;stage-snapshot 有 status 但无「谁授权的
  进展」证据。
- **落图影响**:授权事件（Peter approve 等）不可建模;治理链（plan-approval-gate 等
  devclaw 概念）与图无桥。
- **devclaw 增强候选（L1b）**:run 记录 + authorization 事件面（actor/action/gate）;
  与 role-map/persona 面（已有授权图能力）对接。

### G5 快照覆盖史:stage-snapshot 只有当下、无历史

- **实测**:E2 实证 —— `.devclaw/pipeline-state.json` 是每 run 覆盖式快照（v0.8 内容已被
  v0.9 覆盖,勘察时 pipelineId=v090）;stages 对象只含当前 status,无前值。
- **落图影响**:stage-snapshot 零边（status 快照不伪造序,D2）;跨 run 进展史不可重建
  （多 run 合并图是 v0.9 Non-Goal）。
- **devclaw 增强候选（L1b）**:stageHistory 累积（transition 追加不清空）或 stage 级
  status 变更 sidecar（append-only）;stages 数组 + stageHistory 面已在解析层支持,
  devclaw 一补即导出更富的图。

## L1b 决策建议（承接方:Friday）

| 方向 | 覆盖缺口 | 量级评估 |
|---|---|---|
| devclaw harness 记录增强（G1/G3/G4 结构性字段） | coordination/artifact/authorization | 动 devclaw 记录 schema + 写入方,单独迭代 |
| claw-graph 模型槽位（G2,E8 需放宽 task schema） | note/reason 叙述 | 动模型 = 全仓 schema 升级评估 |
| 快照累积史（G5,devclaw 侧 append-only sidecar） | 跨 run 进展 | devclaw 侧写入改造 + claw-graph 多 run 导入评估 |
| 维持现状（缺口文档化,零改） | —— | v0.10 前默认;读真实记录的诚实边界已充分 |

v0.9 保持「只读真实记录 + claw-graph 侧 adapter」定案不变:以上任何增强都动 devclaw 或
模型,属 L1b 单独迭代,不回流 v0.9。

## 流程状态

- [x] v0.9 run-import 实现（T2–T4 本报告随行,commit 独立）
- [ ] code-review（Friday）→ EDITH 独立验收 → v0.9.0 发布
- [ ] L1b 立项（基于本报告缺口清单,另开 pipeline）
