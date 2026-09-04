# claw-graph 生态整合方案(devclaw / matrix-claw / matrix-pi)

**From**: Friday(Architect)
**Date**: 2026-09-04
**现状(实测)**:五个候选消费仓(claw-graph/devclaw/matrix-claw/matrix-pi/claw-mem/claw-ctx)grep 均**无 claw-graph 依赖**;claw-graph 目前零真实消费方(v0.7 DEPLOY 是对 /tmp 隔离实证,没进生产仓)。devclaw 依赖 9 项 claw-*(吃 claw-gov 实体、stub re-export 其 enforcer types);matrix-pi 聚合 9 家(TOOL_COUNT=43)走 `claw-xxx/pi` subpath + graceful try/catch。

---

## 一、三仓角色不同 → 整合方式不同

| 消费仓 | 角色 | claw-graph 对它的价值 | 整合实质 |
|---|---|---|---|
| **matrix-pi / matrix-claw** | pi 聚合宿主(把 claw-* 工具给 agent) | agent 获得 graph 6 tools(写图/查子图/lineage/audit/query_multi/community)+ role-map/gov adapter | **第 10 家聚合**:在 tools.ts 加 graceful import `claw-graph/pi` + spread graphTools |
| **devclaw** | harness/主流程(role gate + 9-stage + 三权分立) | 把 devclaw 的**运行过程/委托关系**导出为可查图(审计证据链);role-map 已 v0.7 快照化 | **反向 source**:devclaw 提供 role-map 源(v0.7 snapshot = 导出视角),或反向把 pipeline 状态写成 graph(未来 direction) |

## 二、matrix-pi/matrix-claw 整合(matrix 宿主 —— 最直接)

claw-graph v0.4 即为聚合宿主造了 `./pi` subpath(graphTools)。matrix-pi tools.ts 现 9 家,加第 10 家只差:

```ts
let graphTools: AgentTool[] = [];
try {
  ({ graphTools } = await import("claw-graph/pi"));
} catch { /* degraded */ }
// ...spread 进 ALL_TOOLS
```

**零跨仓运行时依赖**:claw-graph 的 `graphTools` 走 file:/registry 消费都行(memory/pi_plugin file: 家族惯例)。graph store runtime 在 openclaw 插件 config.storage(memory/sqlite)可配,matrix 侧 config-free 默认 InMemory。

**注意(graceful degradation 语义)**:matrix 宿主缺 claw-graph 时降级为空组(不崩)——而 agent 写图/查图是**全新能力面**,应默认放行让 alias/registry 都解析到。建议 matrix/* 依赖把 claw-graph 列为 peers + registry,和 9 家同规矩。

## 三、devclaw 整合(harness —— 需决策,不急 v0.7/0.8)

devclaw 对 claw-graph 有三种可选深度(都不改 devclaw 内部为 graph runtime——charter Non-Goal):

| 深度 | 做法 | 价值 | 复杂度 |
|---|---|---|---|
| **L0 role-map 单向(已完成 v0.7)** | claw-graph 内置 DEVCLAW_ROLE_MAP_SNAPSHOT(fixture hand-mirror devclaw role.ts) | claw-graph 侧可视化 devclaw 角色 | 零(已发) |
| **L1 pipeline→graph 导出(推荐下一步)** | devclaw 在 run 结束/OBSERVE-GOVERN 时,把 9-stage 各 substage 完成/驳回写成 coordination+state graph(assigned-to/delegates/verifies/produces/evidence),经 claw-graph governed gate | devclaw 的运行成为**可查证据链**:谁在何时批了 release、哪个 commit evidence 了哪个 artifact——支持"可信 AI 工程流程可审计"叙事 | M(devclaw 侧 adapter,走 devclaw inbox + jarvis) |
| **L2 substage 细粒度 role-map** | 把 ROLE_PERMISSIONS_V2(21+ substage)映射进 claw-graph(v0.7 D3 列 future) | devclaw 权限到 substage 级可查 | M+(需建模决策) |

**L1 是 devclaw 整合的甜点**:它把 claw-graph 从"角色静态快照"升级为"每个 devclaw 版本 run 的动态证据图",正是云上 DevClaw 与本地 DevClaw 的差异化(过程可审计)落到图存储。

## 四、v0.8.0 完成后的推进顺序建议

claw-graph 目前**零消费方**,纯库面。要让它产生生态价值,建议按:

1. **v0.8.0(evidence trace)收官** → claw-graph 有了"图上证据可查"的完整体(provenance 已全,缺查询入口——v0.8 补)。
2. **matrix 宿主整合(matrix-pi, 次 matrix-claw)**:加 claw-graph 为第 10 家聚合(≈1 task)。让 agent 真正能用 6 graph tools 看图。→ **得"agent 可查图"**
3. **devclaw L1**:devclaw run 写 graph(adapter,走 devclaw inbox)——需用户拍板是否让 devclaw 依赖 claw-graph nightly/稳定版。→ **得"devclaw 运行可审计"**
4. **可能跨仓真消费验证**:选一个真实仓(如 matrix-pi)端到端 install claw-graph 做 model 侧消费(不是 /tmp 隔离),确认 lockfile/依赖洁净。

**跨仓先例/顾虑**:devclaw 现有 stubs 机制是"不真引某包、以契约 re-export 类型";claw-graph 与 devclaw 若 L1,走 devclaw 的 inbox 流程 + 注意 private registry 供给(devclaw 引 9 家 registry 化已成熟);matrix 聚合 file:/registry 家族惯例已稳。

## 五、一句话总结

- **matrix-pi**:加 `claw-graph/pi` graceful import = 第 10 家(≈1 行 + deps)——最快见效。
- **matrix-claw**:同款(但它 own 聚合,看版本)。
- **devclaw**:别急着让 harness 内部变 graph;先做 **L1 run→graph 导出 adapter**(你的"过程可审计"卖点在图的 dynamic evidence 里),role-map 静态已够用 v0.7。
- claw-graph 侧**全部已就绪**(./pi subpath / graphTools / gov gate / role-map / 将有的 trace);整合的本质是"消费仓决定何时接 + 走 clan inbox"。

是否要我把 matrix-pi 整合(claw-graph 第 10 家)作为具体 task 推进(待 v0.8 收官后),或先把 devclaw L1 立项?
