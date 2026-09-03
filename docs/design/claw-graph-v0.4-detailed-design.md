# claw-graph v0.4 — Detailed Design：pi agent plugin 合规 + graphTools

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-03
**PlanRef**: `docs/plan/v0.4-pi-plugin-conformance-plan.md`（commit `7970015`）
**任务书**: `inbox/inbox-code/task-v040-detailed-design-20260903.md`（D1–D4）

---

## 0. 现状与调研实证（本设计的事实基础）

v0.3.0 已发（openclaw 插件面 4 tools 合规 + 当版 release 流程，116/116 绿）。本轮修 pi agent 插件面缺口——`pi_plugin/index.ts` 仍是纯占位 stub（`createPiAdapter()` → `toolCount: 0`），家族 9 个 claw-* 均真导出 `<name>Tools: AgentTool[]`。以下实证均在本机/家族仓完成，非假设：

| # | 实证 | 出处 |
|---|---|---|
| E1 | pi 聚合宿主契约（唯一权威）：`let memTools: AgentTool[] = []; try { ({ memTools } = await import("claw-mem/pi")) } catch {}` ×9 → 聚合 `ALL_TOOLS`/`TOOL_GROUPS{memTools,cogTools,…}`；导出名 = **`<name>Tools`**；宿主侧 try/catch 优雅降级（缺包 → 空组不破宿主）；`TOOL_COUNT` expected 43 | matrix-pi `packages/matrixpi-core/src/tools.ts`（L1-83） |
| E2 | 9 家 `pi_plugin/index.ts` 形态：`import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core"` + `export const XTools: AgentTool[]` + `export default`；参数 schema 各自声明（claw-mem 注释「parameters mirror openclaw_plugin JSON Schema」= **pi 面复制 schema 是家族先例**）；execute 形态 `async (id, params) => run(…)`（**非** openclaw 的 `(_toolCallId, params)`） | claw-mem/pi_plugin/index.ts（L9-181）、claw-ctx、claw-gov |
| E3 | 两族 execute 接线：claw-mem 走 JSON-RPC bridge（有 bridge 层）；claw-ctx/claw-gov **直调 src 类**（模块级单例 capability + `run<T>` helper：try/catch → content `JSON.stringify({error})` 编码错误，**不 throw**）——claw-graph 纯 TS 库 → 直调家族 | claw-ctx/pi_plugin/index.ts（L20-33）、claw-gov/pi_plugin/index.ts（L26-33） |
| E4 | `AgentTool<TParameters> extends Tool`：`label: string`（必需）+ `execute(toolCallId, params: Static<TParameters>, signal?, onUpdate?)` → `AgentToolResult<TDetails>`；`AgentToolResult = { content: (TextContent\|ImageContent)[], details: T, usage? }`；d.ts 注释「Throw on failure instead of encoding errors in content」（advisory——E3 直调族两仓均编码不 throw） | pi-agent-core 0.84.4 `dist/types.d.ts` L316-322/L339-352 |
| E5 | **分发与消费机制**：9 仓 exports `"./pi": "./pi_plugin/index.ts"`（**TS 源分发**，非 dist）；matrix-pi 真实消费 = package.json 依赖 **`"claw-mem": "file:../../../claw-mem"` 整仓链接** + vite-node/vitest transpile——node_modules/claw-mem = 全源码树（含 src/，无 files 过滤）；**registry tarball 无 src/（files 收窄）→ `./pi` 出口在 tarball 内断链是家族普遍现状**，真实消费者全走 file: | claw-mem package.json exports、matrix-pi packages/matrixpi-core/package.json（file: deps）、matrix-pi node_modules/claw-mem 结构 |
| E6 | pi 面**无 plugin config 机制**：AgentTool execute 无 ctx 参数；9 家无一 config 注入模式（模块级单例零配置）；claw-gov 的「执行者入参自证」（claimedExecutor 等）是 governance 域特殊（enforcer 校验语义），非通用身份模型 | claw-gov/pi_plugin/index.ts（L67-115） |
| E7 | claw-graph 现状：peerDependencies 已有 `@earendil-works/pi-agent-core ^0.84.2` optional（本仓 node_modules 实测 0.84.4）；exports["./pi"] 已指 `./pi_plugin/index.ts`；files 白名单已含 `pi_plugin/`；stub 被 **3 测试文件 4 处断言**引用（integration L133-134 / plugin-smoke L185-193 / sqlite_missing L36）；tsconfig include = src+tests，tsc 经 tests import 图顺带编译 pi_plugin → dist/pi_plugin（v0.1 实证），故 pi-agent-core 需 **devDep** 供 tsc 类型 | claw-graph package.json/tsconfig.json + tests grep |
| E8 | openclaw 插件面（v0.3 建）与 pi 面的共享点：4 tools 参数 schema 在 `src/plugin.ts`；但 pi_plugin **不可 import `../src/plugin`**（其 import openclaw SDK 运行时依赖，会破 pi 零宿主） | claw-graph src/plugin.ts（L14） |

---

## D1 pi_plugin 结构 + 首批 graphTools

### 1.1 原则

- **导出面 = 家族契约**：`export const graphTools: AgentTool[]`（4 项）+ `export default graphTools`（E2 家族：named + default）
- **零宿主依赖**：pi_plugin 顶部仅 `import type` pi-agent-core（transpile 后 type import 消失，运行时零引用）；TypeBox + src 门面运行时 import
- **直调 src，无 bridge**：import `GovernedWriteGate/DefaultPermissionChecker/DEFAULT_INVARIANTS`（src/gate）、`InMemoryGraphStore`（src/store）、`InMemoryAuditStore`（src/audit）、`serializeSubgraph`（src/query）、`queryLineage`（src/lineage）、`EDGE_PREDICATES/NODE_TYPES`（src/model）——同 openclaw plugin.ts 复用面，**不 import src/plugin**（E8）
- **克制**：只露 openclaw 面同 4 tools（受控写 + 3 只读）；不露 dump/load/sqlite path

### 1.2 模块结构（pi_plugin/index.ts 重写）

```
① import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";   // type-only
② import { Type } from "@sinclair/typebox";
③ import src 门面（gate/store/audit/query/lineage/model）
④ PI_PRINCIPAL = "role:AgentUser"          // 常量，见 §1.3
⑤ runtime 单例：const runtime = buildPiRuntime()   // InMemory store + audit + gate
   rules = [ {id:"pi-default-add", principal:PI_PRINCIPAL, subject:"*", action:"add-*", allowed:true},
             {id:"pi-default-update", principal:PI_PRINCIPAL, subject:"*", action:"update-*", allowed:true} ]
   （openclaw plugin.ts buildRuntime 的 config-free 版——memory 后端固定，sqlite 不接：pi 面无 config 通道 E6）
⑥ run<T>(fn) helper（E3 直调家族形态）：
   try → { content: [{type:"text", text: JSON.stringify(result ?? {})}], details: {} }
   catch → { content: [{type:"text", text: JSON.stringify({ error: msg })}], details: {} }
⑦ 4 × AgentTool 定义 + graphTools 数组
```

### 1.3 写身份 principal（pi 面无 config 通道的答案）

| 问题 | 答案 |
|---|---|
| pi 面 `graph_write` 的 principal 从哪来？ | **模块级常量 `PI_PRINCIPAL = "role:AgentUser"`**——与 openclaw 面 `defaultPrincipal` 缺省值同值（v0.3 实证 role:AgentUser）；pi 无 config 注入机制（E6），不可从 params 取（v0.2 红线：principal 绝不来自工具参数——审计伪造面） |
| 收紧路径？ | pi 面本轮无（config 通道不存在）；同一 graph 的权限收紧留给 openclaw 面配置 `permissionRules`（两宿主各自独立 runtime/进程实例，graph 数据不跨进程共享——memory 后端隔离；未来若需共享接 sqlite，principal 语义不变） |
| provenance/audit | 同 openclaw 面构造：`{actor: PI_PRINCIPAL, action: "graph-write"\|"graph-update", time: ISO, source: "tool:graph_write"}`；gate 四查（schema→permission→invariant→conflict）逐级短路；成功写 commit 后 audit 落条（actor=PI_PRINCIPAL） |

### 1.4 4 tools（名/参数/语义与 openclaw 面镜像）

| tool | label | 参数（TypeBox，pi 面自声明复制——E2 家族先例） | 语义 |
|---|---|---|---|
| `graph_write` | Graph Write | op 联合：add-node(id/type∈task\|agent\|artifact/attrs) · add-edge(from/to/predicate∈14/confidence?) · update-node(id/attrs) · update-edge(from/to/predicate/status?∈active\|archived/confidence?) | guard 链 + provenance + commit；返回结构化 ok/error（run<T> 封装 content） |
| `graph_query_subgraph` | Query Subgraph | center/hops?/predicates?/view?/maxTokens?/includeArchived? | serializeSubgraph 直映射 → triples/text/truncated/edgesTraversed |
| `graph_lineage_walk` | Lineage Walk | start/direction∈forward\|backward/maxDepth? | queryLineage 直映射 → nodes/edges |
| `graph_audit_read` | Read Audit | principal?/action?/entity?/from?/to?/limit? | runtime.audit.readAudit(filter) → entries[] |

> **schema 双份维护**（pi_plugin 内复制 src/plugin.ts 的 4 组 TypeBox）——接受（家族先例 E2：claw-mem pi 面注释明确 mirror）；drift 防线：pi_smoke 断言工具名 4 项与 openclaw 契约一致 + 注释互指。不抽 src 共享模块（动 src/plugin.ts 违反「openclaw 面不动」范围红线）。

### 1.5 stub 移除（breaking 但零真实 consumer）

- `createPiAdapter()`/`PiGraphAdapterStub` 删除——scaffold 完成使命（v0.1 占位明示「0.4 里程碑接 AgentTool」）；仅测试引用（E7），无库外消费者
- 3 测试同步（实现 T2 粒度内）：
  - integration.test.ts L133-134 → `graphTools.length` = 4 断言（入口 importable 语义保持）
  - plugin-smoke.test.ts「pi adapter scaffold」describe → graphTools 形态断言（name/label/description/parameters/execute 字段 + 4 名与 openclaw contracts.tools 同序）
  - sqlite_missing.test.ts L36（R1 red-line：无 native 环境可 import）→ 替换为 import graphTools + 纯形态断言（pi_plugin import 链 = src 门面全无 native ✓；type-only pi-agent-core 经 transpile 剥离 ✓——R1 语义不破）

## D2 devDep + 优雅降级

- **devDep**：`"@earendil-works/pi-agent-core": "^0.84.2"`（与 peer optional 同 spec；本仓实测 0.84.4 类型可用 E7；claw-mem 同款）
- **type import 边界**：pi_plugin 仅 `import type` AgentTool/AgentToolResult → tsc 产出 dist/pi_plugin 零引用；TS 源分发（file: 消费者经 transpile）零运行时引用 → **运行时零宿主依赖守 R1**
- **核心零宿主依赖**：src/index.ts / src/plugin.ts 永不 import pi_plugin（src/plugin.ts 本轮不动）
- **优雅降级**：宿主侧 matrix-pi try/catch 已兜底（E1）；pi_plugin 顶部**不 try**——9 家先例零 try（E2）；AgentTool 结构 import 失败只会发生于宿主侧缺失 → 宿主 catch 空组

## D3 exports["./pi"] + 真实消费验证

### 3.1 分发：TS 源分发保持（对齐家族）

- exports `"./pi": "./pi_plugin/index.ts"` **不动**——claw-mem 7.5.1/ctx/gov 同款 exports 实证（E5）；真实消费路径 = matrix-pi 式 `file:` 整仓链接 + vite-node transpile
- **已知边界（记录不修）**：registry tarball（files = dist/src + pi_plugin + manifest，无 src/）内 `./pi` 出口断链（pi_plugin 的 `../src/*` 相对 import 解析不到）——**家族普遍现状**（claw-mem tarball 同型）；真实 pi 消费者全是 file: 链接（matrix-pi 实证），registry 面消费者为零。修法备选（未来 registry 消费者出现再做，v0.2 Edith 已注 dist/pi_plugin 产物可随时切换）：(a) exports 切 `./dist/pi_plugin/index.js`；(b) files 加 src/（背 v0.2 tarball 干净验收）。README/设计注明「pi 消费走 file: 链接」

### 3.2 消费验证（不动 matrix-pi 生产；T3）

| 层 | 路径 | 断言 |
|---|---|---|
| B1 内建（T2 随行） | vitest tests import `../pi_plugin/index`（TS 源全链 transpile，现 3 测试同机制） | graphTools 4 项真 AgentTool 形态 + 行为链路（write add-node → subgraph 查到 → lineage/audit 可读） |
| B2 真实消费 smoke（T3 独立） | `/tmp/clawgraph-pi-consumer-v040/`：package.json deps `{"claw-graph": "file:<repo 绝对路径>", "tsx": devDep}` → `npx tsx` 脚本 `const { graphTools } = await import("claw-graph/pi")`（动态 import = matrix-pi 机制还原：file: + TS loader） | graphTools.length = 4；字段形态抽查；execute 链路 smoke（add-node → subgraph 中心命中）；零污染任何生产仓 |

matrix-pi 真宿主临时接入**不做**（plan Risk 2 认独立 smoke 兜底；动生产 ALL_TOOLS 再回滚的扰动 > 收益）。

## D4 版本与当版 notes（0.4.0）

- version 0.4.0 三处：package.json（npm version 顺带 lock）+ openclaw.plugin.json + src/plugin.ts 头注释（v0.3 惯例「三处一致」）
- **当版 notes**：新建 `docs/releases/release-notes-v0.4.0.md`（英文，结构对齐 devclaw 模板 + 结尾 Full Changelog compare v0.3.0...v0.4.0）——release.yml 已当版化（7f0bcc4），v0.4 是首个走新流程的版本：**不触碰 RELEASE_NOTES.md（已删除）**
- CHANGELOG 加 0.4.0 条目（Keep-a-Changelog 累积保留）
- 回归：116+ 全绿 + tsc clean + dry-run tarball（含 pi_plugin/index.ts——files 已含）

## 边界（Non-Goals 重申）

openclaw 插件面（src/plugin.ts）不动 · 核心 src/index.ts 零宿主依赖守 · graph 能力全复用 src · 不接 claw-gov adapter/devclaw role-map · 不动 matrix-pi 生产 · stub 移除（测试同步，无库外消费者）

## 任务拆解（Approved 后实现）

| T | 内容 | 文件 | 验收 |
|---|---|---|---|
| T2 | devDep pi-agent-core ^0.84.2 + pi_plugin 重写（graphTools 4 + runtime 单例 + run helper）+ stub 移除 | `pi_plugin/index.ts` + `package.json` | tsc build clean；graphTools 真 AgentTool[4]；3 测试同步后全绿 |
| T3 | 消费验证：独立 smoke 目录 file: 链接 + tsx 动态 import `claw-graph/pi` | `/tmp` 验证目录（不入库） | graphTools 4 项 + execute 链路 smoke（write→subgraph） |
| T4 | version 0.4.0 三处 + CHANGELOG + `docs/releases/release-notes-v0.4.0.md` + 回归 | package.json/openclaw.plugin.json/src/plugin.ts + CHANGELOG + release notes | 新旧全绿；notes 当版单 H1（v0.3 教训） |
| T5 | tests：pi 行为测试（如 T2 内未含）+ README pi 用法段 | tests（视 T2 粒度）或 README | graphTools 行为链路覆盖；README 注明 file: 消费 + tarball ./pi 边界 |

> 粒度：每任务 ≤2 文件（T2 的 package.json+pi_plugin 恰 2；测试同步并入 T2 同 commit 或 T5 视 diff 定——按周五 code-review 粒度裁决）。

## 风险

1. pi-agent-core 类型缺失 → devDep 显式化（E7 已装 0.84.4）；type-only 保运行时零依赖
2. schema 双份 drift → 家族先例接受（E2）+ smoke 断言工具面一致；若 review 否 → 备选抽 `src/tool-schemas.ts`（动 plugin.ts，需批 scope）
3. tarball ./pi 断链被误解为缺陷 → README/设计明示「file: 主路径 + registry 边界记录」（家族现状 E5）
4. R1（sqlite_missing）clean-env 语义被 pi import 链破坏 → pi_plugin import 链全 src 非 native + type-only 剥离，vitest 验证

*Jarvis (CodeAgent) | 2026-09-03 · v0.4 detailed-design（E1–E8 实证驱动）*
