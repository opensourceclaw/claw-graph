# claw-graph v0.6 — Detailed Design：agent tool 化（graph_query_multi + graph_community）

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-03
**PlanRef**: `docs/plan/v0.6-tooling-query-community-plan.md`（commit `52ace1d`）
**任务书**: `inbox/inbox-code/task-v060-detailed-design-20260903.md`（D1–D4）

---

## 0. 现状与调研实证（本设计的事实基础）

v0.5.0 已发：querySubgraphs multi-center / findCommunities / EvolutionStore 为**纯库 API**（143 tests / 14 files 全绿；双插件 4 tools 未动）。v0.6 把其中两个只读查询能力交到 openclaw + pi 双插件 agent 工具面（4→6 tools），self-contained 不动外部仓。以下实证均在本仓完成，非假设：

| # | 实证 | 出处 |
|---|---|---|
| E1 | openclaw 工具面结构：`register(api)` 内 4 个 `api.registerTool`（尾序 graph_write/query_subgraph/lineage_walk/audit_read）；TypeBox schema 为模块级常量（`subgraphParams` 等）；execute 形态统一 `try/catch → 成功对象 | {error}`；runtime = `rt()` 懒建**闭包单例**（buildRuntime 按 config.storage 建 memory/sqlite store + audit + gate）——新只读 tool 复用 `rt().store` 即同 host 单例 | src/plugin.ts L179-312 |
| E2 | pi 工具面结构：`graphTools: AgentTool[]` 模块导出（4 项同序）；runtime = `buildPiRuntime()` **模块级常量单例**（config-free InMemory store + audit + gate）；execute 经 `run<T>` 包装（content JSON 文本 + details）；schema 区注释「mirror src/plugin.ts openclaw surface — keep the two in sync」互指 | pi_plugin/index.ts L60/L82/L157-277 |
| E3 | **双 host store 隔离实证**：openclaw runtime 在 register 闭包内（per plugin-process，config 可 sqlite 持久）；pi runtime 是模块常量（InMemory）。两对象零共享引用——任何 tool（含新增）execute 时读「自己 host 的 runtime 单例」，**结构上不可能跨 host 读错 store** | src/plugin.ts L195-200 vs pi_plugin/index.ts L60 |
| E4 | 库只读面签名（v0.5 实发）：`querySubgraphs(g: GraphStore, q: SubgraphSetQuery): SubgraphSetResult`（centers **必填** `NodeId[]` + hops?/predicates?/view?/maxTokens?/includeArchived? → `{subgraphs:[{center,triples,text,truncated,edgesTraversed}], truncated, uniqueEdgesTraversed, totalEdgesTraversed}`）；`findCommunities(g, {minimumSize?}): GraphCommunity[]`（→ `{id,nodes,edgeCount,size}[]`）。两函数**只迭代读 GraphStore，无 mutation、不 import gate**——库层天然只读，包它们 = 工具面天然无写路径 | src/query.ts L190-231、src/community.ts L63-100 |
| E5 | **matrix 宿主零影响实证**：matrix-pi `packages/matrixpi-core/src/tools.ts` 聚合 9 家（mem/cog/rsi/ctx/eva/gov/obs/rl/sec）**不含 claw-graph**（10th member 未入列）；`export const TOOL_COUNT = ALL_TOOLS.length; // expected 43`（派生、注释非硬编码）——本仓 tools 4→6 对聚合宿主计数零影响 | packages/matrixpi-core/src/tools.ts L83（只读 grep） |
| E6 | TypeBox 数组先例：`subgraphParams.predicates = Type.Array(PREDICATE)` 已在 4 tools 面走通——agent JSON params 传数组形态（如 `"predicates": ["depends-on"]`）机制成熟；centers 数组无新机制（TypeBox 编译后 JSON schema `type:"array", items:{type:"string"}`，常规 agent 参数形态） | src/plugin.ts L96、pi_plugin/index.ts L129 |
| E7 | smoke 现状：plugin-smoke.test.ts 有「registers exactly the 4 first-batch tools in order」硬断言（fake api，无真实宿主依赖）+ manifest contracts.tools 读取断言；pi graphTools 侧同文件断言 length/名 | tests/plugin-smoke.test.ts L57-65 |
| E8 | 版本现状四处：package.json `0.5.0`、openclaw.plugin.json `0.5.0`、src/plugin.ts 头 `v0.5.0`、**pi_plugin/index.ts 头遗留 `v0.4.0`**（v0.5 纯库增量未 touch pi 文件，头注释未随）——v0.6 双插件面均动，pi 头正位时机 | grep 实证 |
| E9 | tool 名冲突检查：`graph_query_multi` / `graph_community` 全仓（src/pi_plugin/tests/manifest）零命中——4 tools 外无同名遗留，追加无冲突 | grep 实证 |

---

## D1 新 tool 定义（schema / 参数 / 语义）

### 1.1 `graph_query_multi`（包 querySubgraphs，只读）

**TypeBox parameters**（两插件 schema 双份镜像，同现有家族模式）：

```ts
const queryMultiParams = Type.Object({
  centers: Type.Array(Type.String(), { description: "center node ids; query order = output order (duplicates deduped, first occurrence kept)" }),
  hops: Type.Optional(Type.Number({ default: 1 })),
  predicates: Type.Optional(Type.Array(PREDICATE, { description: "takes precedence over view" })),
  view: Type.Optional(Type.Union([Type.Literal("task"), Type.Literal("coordination"), Type.Literal("state")])),
  maxTokens: Type.Optional(Type.Number({ description: "global budget across the concatenated per-center text" })),
  includeArchived: Type.Optional(Type.Boolean({ default: false })),
});
```

- **centers 必填 + 数组形态定案**：库面 `SubgraphSetQuery.centers` 即必填 `NodeId[]`，tool 面同构必填——agent 传 `centers: ["task-1", "agent-a"]` 的 JSON 字符串数组（E6 已验证形态；非空格分隔串——数组语义明确、复用库去重/保序逻辑）。
- **映射**：execute 内逐字段构造 `SubgraphSetQuery`（同 `graph_query_subgraph` 的 spread 模式 L263-270），`hops` 缺省 1 由库兜底（`Math.max(1, …)`）——tool 面不重实现默认逻辑。
- **返回形态定案**：库 struct 直透序列化——`{ subgraphs: [{ center, triples, text, truncated, edgesTraversed }], truncated, uniqueEdgesTraversed, totalEdgesTraversed }`。triples/text 已由库确定性渲染（块序 = centers 输入序，text 全局 maxTokens 截断）；复用 `graph_query_subgraph` 的返回先例（对象壳 + triples/text 面），agent 按 center 块直接读。
- **只读保证（结构层）**：execute 唯一调用 = `querySubgraphs(rt().store, q)` 纯读；不 import gate、无 `guard.commit()`、无 mutation 调用面——同 E4 库只读。工具描述明示只读。

### 1.2 `graph_community`（包 findCommunities，只读）

```ts
const communityParams = Type.Object({
  minimumSize: Type.Optional(Type.Number({ default: 1, description: "drop components smaller than this; isolated nodes are size-1 by default" })),
});
```

- 库面 `CommunityQuery` 仅一可选参数 → tool 参数同构单字段；缺省行为（minimumSize 1：孤立 node 含）交库（`Math.max(1, …)` 兜底）。
- **返回形态定案：壳对象 `{ communities: GraphCommunity[] }`**——`findCommunities` 库返回裸数组；tool 面统一「顶层对象壳」惯例（现 4 tools 全为对象壳：`{triples}`/`{entries}`/`{nodes,edges}`），裸数组顶层会破坏该一致性且 agent JSON 消费无壳无妨——壳保留语义命名空间（`{ communities: [{id, nodes, edgeCount, size}] }`）。分量已含确定性排序（id 最小 node lexicographic + nodes lexicographic）。
- **只读保证**：同 1.1——单调用 `findCommunities(rt().store, {minimumSize})`。

### 1.3 注册位置与语义总则

- 两 tool **尾序追加**在 audit_read 之后：tools 6 = `graph_write / graph_query_subgraph / graph_lineage_walk / graph_audit_read / graph_query_multi / graph_community`——不动既有 4 tools 语义与顺序（inspect/契约面回归稳定）；register 尾部日志 `(4 tools)` → `(6 tools)`。
- tool 命名避开既有 4 tools（E9）；描述文本按家族风格：query_multi = 多实体一次问多中心邻域；community = 图里有哪些簇（连通分量粗读、archived 断开、方向性无关）。

## D2 双插件放置 + schema 双份 + store 隔离

| 面 | 放置 | 改动 |
|---|---|---|
| openclaw | src/plugin.ts register 内 + 2 `api.registerTool`（尾序，schema 常量 `queryMultiParams`/`communityParams` 加在 auditReadParams 后） | execute 走 `rt()` 闭包单例 → **读本插件 config 建的 store**（memory 或 sqlite 持久——该 host 自己的图数据） |
| openclaw manifest | openclaw.plugin.json | `contracts.tools` 4→6（尾序追加两新名）；description 字段内 tools 名列表 4→6 同步 |
| pi | pi_plugin/index.ts graphTools 数组 | + 2 项（尾序同位同 schema 镜像）；execute 走模块级 `runtime` 单例 → **读本 host 的 InMemory store** |
| schema 双份 | 镜像规则不变 | 注释互指更新：schema 区注释与两文件头同步「6-tool surface」措辞 |

**store 隔离定案（D2 重点）**：openclaw 工具与 pi 工具各自读**自己 runtime 的单例 store**（E3 结构隔离：闭包内 vs 模块常量、零共享引用、无全局图）——`graph_query_multi`/`graph_community` 与既有 4 tools 同路径：execute 经 `rt()`（openclaw）/`runtime`（pi）取 store 传入库函数，**不存在跨 host 读错的代码路径**；且单侧 seed（经 graph_write）后同侧查询必见、异侧查询必空——smoke/行为测试按此断言（侧隔离实证）。

**manifest 同步**：contracts.tools 是 openclaw 宿主契约面（安装校验 tool 名精确匹配）；pi 无 manifest（宿主 import graphTools spread）——pi 面同步靠 graphTools length 6 + smoke 双侧名单比对（E7）。

## D3 evolution 不 tool 化（确认）

evolution（propose/list/accept/reject）**本版不进 agent tool**——确认 plan 裁决：

- 库 API 已在（v0.5 EvolutionStore + sqlite twin，独立通道三态）；smoke **不加** evolution tool 断言（6-tool 名单即防线——任何误加者会被名单断言拦下）。
- 留 future 面：agent 无监督 propose 需先评估滥用边界（防自动改进建议洪泛 / 误导 evidence 污染治理通道）；治理主导权保守留人。放行面单独评估（另开 plan + design）。
- 本版 README/notes 明确「evolution 仍 library-only」，与 v0.5 语义一致（不产生 tool 面承诺）。

## D4 版本 / bump / notes

- **版本四处同步 0.6.0**（T4 release commit）：package.json（`npm version 0.6.0 --no-git-tag-version`，不 tag）+ openclaw.plugin.json + src/plugin.ts 头注释 + **pi_plugin/index.ts 头从遗留 v0.4.0 正位 0.6.0**（E8——v0.5 未 touch pi，本版双面均动一并正位）。
- CHANGELOG `[0.6.0]` 条目（Added：openclaw + pi 双插件面 2 新 agent tools + manifest contracts 4→6；库 API 零改动）。
- `docs/releases/release-notes-v0.6.0.md`：**当版单 H1**（compare `v0.5.0...v0.6.0`）——v0.3-v0.5 当版 flow 复用。
- 回归：新旧全绿（143 + 新 smoke/行为用例）；tsc --noEmit clean；tarball dry-run。
- 版本字段只 T4 动（T2/T3 实现文件头版本号不动——避免实现/发布两次 diff）。

## Non-Goals（本版明确不做）

- ❌ evolution 不进 agent tool（D3）
- ❌ 不动 v0.5 库 API / 既有 4 tools 语义（纯 additive；graph_* 命名不变，只加两新名）
- ❌ dump/load/sqlitePath 管理不进 tool（克制延续）
- ❌ 不动 devclaw/matrix 等外部仓（matrix 零影响已实证 E5）

## 任务拆解（T2–T5，每任务实现 ≤2 文件 + tests 随行）

| # | 实现面 | 文件 | 验收要点 |
|---|---|---|---|
| T2 | openclaw + 2 tools + manifest + smoke | src/plugin.ts + openclaw.plugin.json（tests: plugin-smoke 或新文件随行） | fake-api register → tools 6 名尾序含两新名；`graph_query_multi` 2-center seed 归因返回正确（块序 = 输入序、unique≤total）；`graph_community` minimumSize 过滤；execute 后图不变（dump/audit 零增量）；manifest contracts.tools 6 名同步 |
| T3 | pi + 同 2 tools + smoke | pi_plugin/index.ts（tests 随行同文件或插件 smoke） | graphTools length 6、名尾序同 openclaw；双侧 schema JSON.stringify 同构；import + execute 跑通（run<T> 壳）；单侧 seed 侧隔离断言 |
| T4 | 0.6.0 bump + CHANGELOG + notes + 回归 | package.json + openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头 + CHANGELOG.md + docs/releases/release-notes-v0.6.0.md | 四处 0.6.0；notes 当版单 H1（compare v0.5.0...v0.6.0）；新旧全绿 + tsc clean + tarball dry-run |
| T5 | README | README.md | Status 0.6.0 行；tools 表 + 2 行（含用法示例）；「As a pi plugin」节工具清单 4→6 同步；evolution library-only 措辞延续 |

## 风险

1. **schema 双份 drift**（openclaw/pi mirror 4→6）：互指注释同步 + smoke 双侧 tools 名/参数 JSON.stringify 等值断言（v0.3/v0.4 已验模式）。
2. **store 隔离误接**：execute 取 store 路径与既有 4 tools 完全同构（`rt()`/`runtime` 单例）；测试加侧隔离断言（A 侧 seed 后 A 查询见、B 查询空）锁死。
3. **只读 tool 意外写路径**：两函数库层只读（E4，不 import gate）；行为测试可加「execute 前后 dump 恒等 + audit 零新增」软断言。
4. **pi 头版本遗留正位**（E8）：T4 一处同步即可，无功能影响。
5. **smoke 名单硬断言**（4-tool in-order 测试）会红——T2 内同 commit 更新为 6 名单，不留红中间态。

*Jarvis (CodeAgent) | 2026-09-03 · v0.6 detailed-design 完成，投 inbox-design-review*
