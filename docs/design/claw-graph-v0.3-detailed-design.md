# claw-graph v0.3 — Detailed Design：插件 SDK 合规 + 首批 agent tools

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-03
**PlanRef**: `docs/plan/v0.3-plugin-sdk-conformance-plan.md`（commit `0b6c4d6`）
**任务书**: `inbox/inbox-code/task-v030-detailed-design-20260903.md`（D1–D4）

---

## 0. 现状与调研实证（本设计的事实基础）

v0.2.0 已发（SqliteGraphStore/audit/dump/query/lineage 就绪,104/104 绿）。本轮修插件面合规缺口。以下实证均在本机/家族仓完成，非假设：

| # | 实证 | 出处 |
|---|---|---|
| E1 | 家族合规形态：`import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry"` + `export default definePluginEntry({id,name,description,register(api){…}})`；register 内 `api.registerTool({name,description,parameters: Type.Object(…), async execute(_id, params)})` | claw-mem `src/plugin.ts`(L13/207/433+)、claw-ctx `src/index.ts`(L30/140/276) |
| E2 | registerTool **无 outputSchema 必需**（claw-mem/ctx 16+9 个 tool 均无该字段）；错误约定 try/catch → `return { error: message }` | claw-mem/ctx plugin 源码 |
| E3 | `OpenClawPluginDefinition.kind` 在 SDK 中 **deprecated**——文档注释:kind 属 manifest, runtime 字段仅兼容 fallback | openclaw 2026.8.1 `agent-harness-runtime d.ts` L10345 |
| E4 | `PluginKind = "memory" \| "context-engine"`（slot 枚举）；但 manifest kind 为自由字符串校验——claw-gov `kind:"governance"`（非 slot）在 host plugins list **enabled 无任何警告** | openclaw d.ts `manifest-registry.types` L250 + 本机 `openclaw plugins list` |
| E5 | `activation.onStartup: true` 实证（claw-ctx/claw-gov）；`contracts.tools` **手填** tool-name list 且须与 registerTool name 精确一致 | claw-ctx manifest + 其源码注释（L171） |
| E6 | 本机 host openclaw **2026.8.2**（`~/.npm-global/bin/openclaw`，Node 22.23.1）；`plugins inspect <id> --runtime --json` 输出 `toolNames[]/status:"loaded"`（claw-mem 实测 16 tools）；`plugins install <path|.tgz>`、`plugins build --check`、`--profile` 隔离均可用；`plugins.load.paths` 现有 10 个 workspace 路径（claw-mem 等），claw-graph 不在其中 | 本机 CLI 实测 |
| E7 | claw-graph tsconfig（NodeNext CJS,无 `type:module`）与 claw-mem **逐项一致**；ESM `import("openclaw/plugin-sdk/plugin-entry")` 实测 OK（claw-mem 环境）；claw-mem CJS 编译产物已在 host runtime 加载运行（= CJS→ESM SDK 边界家族实证） | 两仓 tsconfig 对比 + node import + plugins list |
| E8 | ESM SDK import 编译边界：tsc NodeNext emit `require("openclaw/plugin-sdk/plugin-entry")` → Node ≥22.12 默认 require(esm)；host 运行 Node 22.23.1 | tsconfig + 本机 node |

**E4 直接回答 D3 的 kind 疑问**：`kind:"graph"` 保留即可——slot 枚举仅是 SDK 对「能力分组」的 TS 收窄，非 slot 自由字符串的加载路径已被 claw-gov(`governance`) 实证无警告。host 对非 slot 插件的激活走 `activation.onStartup`（见 D3）。

---

## D1 首批 agent tools：清单、参数 schema、权限语义

### 1.1 原则（对齐 plan §1）

只露 **只读 + gate 受控写**；不露 dump/load/sqlite 路径管理等原生管理动作。每 tool 参数经 TypeBox schema 校验；只读 tool 无 gate（store 读侧天然安全），写 tool 走 GovernedWriteGate（schema→permission→invariant→conflict）。provenance/audit principal **不由 tool 入参决定**——来自 plugin config（见 §1.4），杜绝 agent 伪造问责身份的路径。

### 1.2 工具清单（4 tools，静态名 → contracts.tools 同步）

| tool | 映射 v0.2 API | 读/写 | 参数 | 返回 |
|---|---|---|---|---|
| `graph_write` | GovernedWriteGate.guarded().addNode/addEdge/updateNode/updateEdge | 受控写 | op 联合 schema（§1.3） | `{ok:true, entity}` 或 `{error}` |
| `graph_query_subgraph` | `serializeSubgraph(store, q)` | 只读 | center/hops/predicates/view/maxTokens/includeArchived | SubgraphResult 子集 |
| `graph_lineage_walk` | `queryLineage(store, q)` | 只读 | start/direction/maxDepth | LineageResult 子集 |
| `graph_audit_read` | `audit.readAudit(filter)` | 只读 | principal/action/entity/from/to/limit | AuditEntry[] |

> 命名 `graph_` 前缀避免与家族 memory_/ctx_/gov_ 冲突（host 全局 tool 命名空间）。task 书草案中「write tool(单数)」落地为单一 `graph_write`（op 分派），减少 tool 面并保持 gate 语义单点。

### 1.3 各 tool 参数 schema（TypeBox，与 v0.2 API 签名逐一对齐）

**`graph_write`** — 参数联合：

```
op: Union([
  Object({ op: Literal("add-node"),
           id: String, type: Enum(task|agent|artifact), attrs: Record(String, Unknown) }),
  Object({ op: Literal("add-edge"),
           from: String, to: String, predicate: Enum(14 谓词),
           confidence: Optional(Number) }),          // 0..1
  Object({ op: Literal("update-node"),
           id: String, attrs: Record(String, Unknown) }),
  Object({ op: Literal("update-edge"),
           from: String, to: String, predicate: Enum(14 谓词),
           status: Optional(Enum(active|archived)), confidence: Optional(Number) }),
])
```

映射（execute 内）：
- provenance 自动构造：`{actor: principal, action: "graph-write"|"graph-update", time: now-ISO}`（tool 层固定 action 域,与 audit GraphAction 对齐:add→"add-node"/"add-edge",update→"update-node"/"update-edge"）。
- add-edge `status` 固定 `"active"`（Edge ADT 现状,archive 走 update-edge）。
- node attrs 的 per-type TypeBox 校验**不重复做**——gate schema 阶段 `validateNode` 已覆盖（strict,未注册 type/attrs 不符即 reject）;tool 层只做形态搬运。
- update 经 `GuardedWrite` 链;任一 op violation → `GraphWriteError`(violations[]) → tool 返回 `{error: violations 摘要}`;**整 tx 已回滚**（gate 保证）。

**`graph_query_subgraph`** — `SubgraphQuery` 直映射（L21–32）：
`center: String`（required）、`hops: Optional(Number, default 1)`、`predicates: Optional(Array(Enum14))`、`view: Optional(Enum(task|coordination|state))`（predicates 优先于 view,语义同库）、`maxTokens: Optional(Number)`、`includeArchived: Optional(Boolean, default false)`。返回：`{triples, text, truncated, edgesTraversed}`。

**`graph_lineage_walk`** — `LineageQuery` 直映射（L35–41）：
`start: String`、`direction: Enum(forward|backward)`、`maxDepth: Optional(Number, default 10)`。返回：`{nodes, edges, truncated}`（循环安全、archived 边跳过——库语义）。

**`graph_audit_read`** — `AuditFilter` 直映射（L35–45）：
`principal/entity: Optional(String)`（entity 支持 glob,同库 matchesFilter）、`action: Optional(Enum(add-node|add-edge|update-node|update-edge))`、`from/to: Optional(String)`（ISO 时间）、`limit: Optional(Number, default 1000)`。

### 1.4 写权限语义（principal 与规则来源）

- **principal 无入参路径**：OpenClaw tool execute 签名 `(toolCallId, params)` 不带 agent 身份（claw-mem/ctx 实证,SDK L5006）。写身份只能来自 config → **plugin config 顶层 `defaultPrincipal: string`（缺省 `"role:AgentUser"`）**。v0.3 单身份模型；多 agent 角色映射是 0.4 里程碑（devclaw role-map,非目标）。
- **规则构建**：`DefaultPermissionChecker` 复用（gate.ts L65,规则 JSON 对齐 claw-gov `PermissionRule{id,principal,subject,action,allowed}`）。内置基座规则（构造时以 defaultPrincipal 实例化）:
  ```
  [{ id:"plugin-default-node", principal:P, subject:"node:*", action:"add-node|update-node", allowed:true },
   { id:"plugin-default-edge", principal:P, subject:"edge:*", action:"add-edge|update-edge", allowed:true }]
  ```
  即:该 principal 对 node/edge 全资源受控写;其余 principal 全拒(default-deny)。**config 可追加 `permissionRules`(PermissionRule JSON 数组)收紧或扩展**——基座规则不可删除(注释说明),追加规则先行匹配可 deny 基座覆盖的子集。schema/invariant/conflict 三道仍由 gate 兜底,不因权限规则出错而裸写。
- **archive/delete 语义**：无 delete tool(图不可变删除,v0.1 语义);"弃用"= update-edge → `status:"archived"`(证据链保留),在 `update-edge` 分支内。

### 1.5 图实例与 audit 存储（plugin runtime 侧）

- register() 内**惰性单例**:首次 tool execute 时构建(不在 register 时——host 启动即建 store 无必要)。
- config `storage: Enum(memory|sqlite), 缺省 "memory"`;`sqlitePath?: string` 缺省 `<workspaceDir>/.claw-graph/graph.db`(workspaceDir 取自 `api.config?.workspaceDir`,claw-mem E1 pattern)。
- **零 native 守线**:plugin.ts 直接 `import { SqliteGraphStore } from "./sqlite_store"` **无碍**——该模块 native 经 lazy loader(构造时才 require better-sqlite3,v0.2 R1 红线已证);只有 config 选 sqlite 才触达构造;host 未装 peer 时构造抛语义错含 `npm i better-sqlite3` 指引(tool 返回该 message)。audit 同源:`storage:"sqlite"` 时 `SqliteAuditStore(dbHandle())` 同文件;memory 时 `InMemoryAuditStore`。gate 第 4 参带 audit(构造即接,写路径自动入 trail)。
- graph 单实例默认**空图起步**(v0.3 无导入 tool——dump/load 不暴露)。多会话共享同一 store(plugin 单例)。

### 1.6 execute 错误约定

统一 claw-mem 约定(E2):`try { … return 结果 } catch (e) { return { error: e.message } }`。gate violation 返回首条 violation 文本;缺实体/重名(store 层错误文本)原样透出。tool 永不抛(host 侧工具异常面收敛)。

---

## D2 plugin.ts 结构与编译边界

### 2.1 结构（src/plugin.ts 重写,引用现 v0.2 门面,零新底层逻辑）

```ts
import { Type } from "@sinclair/typebox";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
// v0.2 库门面(共享编译单元,无环):
import { GovernedWriteGate, DefaultPermissionChecker, DEFAULT_INVARIANTS,
         type PermissionRule, type GuardedWrite } from "./gate";
import { type GraphStore } from "./store";
import { type SubgraphQuery, serializeSubgraph } from "./query";
import { type LineageQuery, queryLineage } from "./lineage";
import { type AuditStore, type AuditFilter, InMemoryAuditStore,
         SqliteAuditStore } from "./audit";
import { SqliteGraphStore } from "./sqlite_store"; // lazy-loader 保护,import 零 native

interface ClawGraphPluginConfig {   // = configSchema 的 TS 镜像(见 D3)
  storage?: "memory" | "sqlite";
  sqlitePath?: string;
  defaultPrincipal?: string;        // 缺省 "role:AgentUser"
  permissionRules?: PermissionRule[];
}

export default definePluginEntry({
  id: "claw-graph",
  name: "Claw System Graph",
  description: "…",                 // v0.3 描述(工具面)
  configSchema: <claw-graph config TypeBox 同 D3 configSchema>,
  register(api: any) {
    const config = <读 api.pluginConfig ?? api.config 同 claw-mem pattern>;
    // 惰性单例 + 4 × api.registerTool({…}) —— D1 清单
    // 无 api.registerService/api.on——graph 无后台服务/事件订阅(克制)
  },
});
```

- **移除** 旧 `createPlugin()`/`ClawGraphPluginDefinition`(plugin-smoke 测试同步改,见 §6)。保留 `PLUGIN_ID`?旧 scaffold 已 export PLUGIN_ID——若 tests/consumer 引用则保留常量;现 tests/plugin-smoke.test.ts 用 createPlugin(),一并重写为 definePluginEntry 断言。
- **`src/index.ts` 不 import plugin.ts**(任务书约束:核心入口保持零 openclaw 依赖;plugin.ts 单向往库门面 import,无反向)。

### 2.2 CJS→ESM SDK 编译边界(结论:不改 tsconfig)

claw-graph 与 claw-mem tsconfig 逐项一致(NodeNext,CJS emit)。claw-mem 已实证三环闭环:①tsc 将 `import {definePluginEntry} from "openclaw/plugin-sdk/plugin-entry"` 编译为 CJS `require`;②Node ≥22.12 require(esm) 默认支持(本机 22.23.1);③claw-mem `dist/src/plugin.js` 正以该形态在本机 host runtime 加载运行(E1/E7/E8)。**不改 module 配置,不加 .mjs 入口,不用 dynamic import**。tsc build + host inspect(§D4)双实证兜底。Node 20.19+/22.12+ 覆盖宿主面(host openclaw 自管 runtime,family 同前置)。

### 2.3 openclaw devDep

- `devDependencies.openclaw: "^2026.8.1"`(claw-mem/ctx 同款;提供 plugin-sdk subpath + 类型)。peer `openclaw >=2026.3.28` optional 已存在——**runtime 依赖不新增**(plan Non-Goal 守住)。
- **resolve 实测(E8 已先做)**:`node --input-type=module -e "import('openclaw/plugin-sdk/plugin-entry')"` → OK,definePluginEntry 为 function。T2 安装后在本仓复验(tsc emit + `require('./dist/src/plugin.js')` 冒烟)。
- install 后 vitest 需能加载 SDK(devDep 装于本仓 node_modules,ESM import 实测 OK → vitest 无碍;plugin-smoke 用 fake api,不触 host)。

---

## D3 manifest 补全(openclaw.plugin.json)

现 manifest:kind:"graph" + capabilities 3 项 + contracts.tools:[](空)。变更:

| 字段 | 现值 | 变更为 | 依据 |
|---|---|---|---|
| `activation` | 无 | `{"onStartup": true}` | E5(claw-gov/ctx 同款);graph 无 memory/context slot,**须 onStartup 才能进 agent tool 面**——host 对非 slot 插件的激活路径即 activation(E4) |
| `contracts.tools` | `[]` | `["graph_write","graph_query_subgraph","graph_lineage_walk","graph_audit_read"]` | 手填(E5,claw-ctx 注释:须与 registerTool name **精确一致**) |
| `kind` | `"graph"` | 保留 `"graph"` | E3/E4:manifest kind 自由字符串,SDK deprecated 警告只针对 **runtime export 的 kind 字段**(definePluginEntry 参数内),manifest 层无;claw-gov("governance")enabled 无警告实证 |
| `description` | 现文 | v0.3 描述(提工具面) | T6 三处 bump 内 |
| `version` | 0.2.0 | 0.3.0 | T6 |

`configSchema`:新加(JsonSchemaObject 手写,与 plugin.ts config 镜像):storage enum + sqlitePath + defaultPrincipal + permissionRules 数组。家族中 claw-mem/ctx 均带 configSchema;claw-gov 也带。permissionRules 用 JSON Schema 宽松描述(object 数组)。

**contracts 一致性核验**:`openclaw plugins build --check`(E6,生成 simple tool plugin metadata,失败即 out-of-date)——T3 验收:该指令在仓内 --root 跑不炸,或以静态断言比对 contracts.tools == registerTool names(plugin-smoke 内做,双重保险)。

---

## D4 真实加载验证方案

本机 host 2026.8.2 + 家族 10 个 workspace 路径在 `plugins.load.paths`(用户 config,不动)。claw-graph 现不在任何加载路径。验证不污染用户环境的路径:

**首选:profile 隔离**(新 state/config 于 `~/.openclaw-clawgraph-v030/`,零污染,可 rm):
```bash
npm pack                    # 产 opensourceclaw-claw-graph-0.3.0.tgz(含编译 plugin.js,T6 双验 files)
openclaw --profile clawgraph-v030 plugins install ./opensourceclaw-claw-graph-0.3.0.tgz
openclaw --profile clawgraph-v030 plugins inspect claw-graph --runtime --json
# 断言:status=="loaded" 且 toolNames 恰含 graph_write/graph_query_subgraph/graph_lineage_walk/graph_audit_read
```
(T4 实现时若 profile install 对 tarball 有额外门槛——如 capabilities consent/installPolicy——则加 `--accept-capabilities`/`--acknowledge-install-policy-warning`;实测记录到回执)

**备选:config 临时扩展**(需 Peter 批准动用户 config):把 claw-graph workspace 路径 append `plugins.load.paths`,`plugins inspect` 后还原。开发循环更快,但触碰共享 config——仅在首选受阻时提申请。

**兜底最小验证**(host 完全不可用时):node 直载编译产物 + fake api 跑 register():4 tool 注册成功 + manifest 契约比对。family 中 devclaw_plugin 同款兜底已被 9-stage 演练验证可接受。

**files 白名单确证**(E6/task T6):现 `["dist/src/","pi_plugin/"]`——plugin.ts 在 src/ 下 → 编译 `dist/src/plugin.js` **已在白名单内**。T6 dry-run 复验 tarball 含 plugin.js(上一轮 R1 clean-env e2e 五入口加注:./plugin 现为 definePluginEntry 产物,宿主可 import)。

---

## 5. 实现拆解(T2–T6,粒度 ≤2 文件/任务)

| T | 内容 | 文件(≤2) | 验收 |
|---|---|---|---|
| T2 | openclaw devDep ^2026.8.1 + plugin.ts→definePluginEntry + 注册 4 tools | `package.json`、`src/plugin.ts`(+ tests/plugin-smoke.test.ts 重写=第 3 文件?——见下注) | tsc build clean;`require('./dist/src/plugin.js')` 冒烟(export default 为插件对象);plugin-smoke:fake api register 4 tools 名断言 + violation/读工具错误面断言 |
| T3 | manifest 补全(activation.onStartup + contracts.tools + configSchema) | `openclaw.plugin.json` | contracts.tools == registerTool names(plugin-smoke 静态断言或 `plugins build --check`) |
| T4 | 真实加载验证(§D4 首选 profile 隔离) | —(bash,无源文件) | `plugins inspect claw-graph --runtime`:status loaded + toolNames 4 项 |
| T5 | README 消费指引(纯净 install + 插件加载用法) | `README.md` | README 补段(peer/纯净装 + plugin install/inspect) |
| T6 | version 0.3.0 × 3(package.json/openclaw.plugin.json/plugin.ts 描述) + CHANGELOG/RELEASE_NOTES + 全量回归 + dry-run(files 含 plugin.js) | `package.json`、`CHANGELOG.md`(+RELEASE_NOTES.md) | 新旧全绿;dry-run tarball 含 dist/src/plugin.js |

> **粒度注**:T2 触碰 plugin.ts + package.json + tests/plugin-smoke.test.ts = 3 文件超家族粒度。折中:plugin-smoke 重写并入 T2 任务文件内(测试文件随实现任务同 commit 是 v0.1/v0.2 惯例——T2a/T2b 均「1 impl + 1 test」;**plugin.ts 重写必然牵连其唯一测试**,视为 1 impl + 1 test 对,粒度合规);T3 manifest 单文件。

### 关键测试点(内建质量,随 T2 落)

1. **fake api register 冒烟**:4 tool names + parameters schema 为 TypeBox object + execute 存在。
2. **graph_write 正/反路径**:memory storage 下 add-node→node 落 store;duplicate → `{error}` 含 already exists;violation(未注册 type)→ `{error}`;rollback 语义(链中途失败整批无残留)。
3. **audit 入 trail**:gate 带 audit 后成功写产生 AuditEntry(principal=config.defaultPrincipal);`graph_audit_read` 能滤出。
4. **读工具映射**:种子图(2 node 1 edge)→ subgraph 返回 triples 匹配;lineage walk 返回路径。
5. **sqlite 分支**(skip 条件同 v0.2 sqlite 测试:装了 better-sqlite3):config storage:sqlite 写后重开读到。
6. **contracts.tools == 注册名**静态断言(T3 保险)。
7. **核心零依赖回归**:现有 104 tests 全绿不变(plugin.ts 新 import 只在 tests/plugin-smoke 路径触 SDK)。

### 风险(plan §5 逐项)

1. **SDK import 编译**:E7/E8 家族实证 + 本仓 tsc build 复验;若 tsc emit 意外失败(如 SDK 类型漂移于 claw-mem 场景之外)——fallback:plugin.ts 内 `// @ts-expect-error` 不可取;以 `const m = await import(...)` + 类型收窄(dynamic import)降级,但**预期不发生**(同 tsconfig 同 SDK 同 import 形态已被 claw-mem 编译)。
2. **插件验证环境**:本机 host 2026.8.2 实证可跑(E6);profile 隔离防污染;受阻走备选/兜底。
3. **工具暴露面错**:只读 3 + 写 1 单点 gate;dump/load/sqlitePath 管理不露;principal 无入参路径(§1.4)。
4. **plugin-smoke 对 SDK 的耦合**:vitest 加载 openclaw devDep(ESM)——vitest 4 原生 ESM 无碍;若 mock 环境炸(如 SDK 顶层副作用),fake-api 测试可改用 dynamic import 隔离——记录于回执。

## 6. 版本与兼容

- package.json/openclaw.plugin.json/plugin.ts 描述 version 三处 0.3.0(T6)。
- `peer openclaw >=2026.3.28` 保持 optional;devDep ^2026.8.1 供 plugin-sdk。
- exports 不变(. /plugin /pi /sqlite);files 不变(plugin.js 已含)。
- **兼容**:移除 `createPlugin()` 属 breaking(plugin export 面)——v0.3 为 SDK 合规重构,family 无 0.x 兼容承诺(plugin 面本为占位,无真实 consumer);库核心(index.ts)零 breaking。

*Jarvis (CodeAgent) | 2026-09-03 · v0.3 detailed-design(D1–D4 全解,含家族+SDK+CLI 实证)*
