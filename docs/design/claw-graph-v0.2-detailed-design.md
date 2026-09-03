# claw-graph v0.2 — Detailed Design（持久化 + 审计 trail + release hygiene）

**PipelineId**: pipeline-clawgraph-v020
**作者**: CodeAgent (Jarvis)
**日期**: 2026-09-03
**依据**: plan `docs/plan/v0.2-persistence-audit-plan.md`（已 commit `ea8b3d6`，经确认）+ 任务书 task-v020-detailed-design-20260903
**状态**: 待 Friday design-review

---

## 0. 设计范围与原则

v0.2 = claw-graph 从「内存演示内核」到「**可落地持久库**」，并清掉发布包袱。四个决策点 D1–D4（任务书），本设计定 *how*：sqlite 后端形状与 native 可选性、审计 trail 落点与查询、peer/files 卫生方案、v0.1 兼容面。末尾映射回 T2–T6。

**实现原则**（继承 v0.1 + 本迭代新增）：
1. **核心零 native、零宿主依赖**：`src/index.ts` 主入口及其下游（model/store/gate/query/lineage）永不 import better-sqlite3 / openclaw / pi-agent-core——纯内存用户 `npm i @opensourceclaw/claw-graph` 拉到的运行时依赖仍只有 TypeBox
2. **v0.1 用户零破坏**（D4 硬约束）：不删改现有公开签名；只做接口**增量**与可选新参数
3. 复用优先：undo log / provenance 结构不另造通道，能承接审计语义的部分直接承接
4. 家族选型同款：better-sqlite3 ^12（devclaw 同款）、GH Packages registry、files 白名单 + dry-run 实证

---

## 1. D1 持久化后端选型（★ native sqlite 可选性是核心分歧）

### 1.1 后端矩阵与取舍

| 后端 | 做不做 | 理由 |
|---|---|---|
| **SqliteGraphStore**（better-sqlite3 ^12） | ✅ v0.2 主交付 | 家族 devclaw ^12.10.0 同款、同步 API 天然贴合现有同步事务模型、单文件、WAL 并发安全、零网络 |
| file/JSON 后端 | ❌ 省 | better-sqlite3 已覆盖"单文件持久"需求；JSON 全量写盘无事务/无增量，价值被 T4 的 dump/导入原语覆盖（见 §4.3） |
| 内存默认不动 | ✅ | `InMemoryGraphStore` 仍是默认/测试后端（plan Non-Goal 守住） |

### 1.2 ★ 关键：better-sqlite3 是 native —— GraphStore 保持可注入、sqlite 可选

现状核证（家族）：devclaw 把 better-sqlite3 列 **dependencies**（应用仓无碍）；claw-rsi 已有 `peerDependenciesMeta.optional` 先例（neoclaw optional）；claw-graph v0.1 的 peer 自动安装膨胀 = RSI #2 议题（npm 6/7 自动装 peer 全家桶）。

**决策：三管齐下，核心零 native**：

1. **独立文件 import 拆分（结构性隔离）**：sqlite 实现放 `src/sqlite_store.ts`（独立编译单元），其 import `better-sqlite3` 是文件级——`src/index.ts` umbrella 入口**不 re-export** sqlite_store；新增 `exports["./sqlite"]` subpath 指向 `dist/src/sqlite_store.js`。用户 `import { SqliteGraphStore } from "@opensourceclaw/claw-graph/sqlite"` 时才触达 native require。核心 graph 代码（store 接口层）只依赖 `GraphStore` 接口，**后端可注入性不变**（GovernedWriteGate 构造参数就是接口，v0.1 已可注入任意 store）。
   ```jsonc
   // package.json exports 增量（不动现有三入口）
   "exports": {
     ".": "./dist/src/index.js",        // v0.1 保持
     "./plugin": "./dist/src/plugin.js", // v0.1 保持
     "./pi": "./pi_plugin/index.ts",     // v0.1 保持（家族模式）
     "./sqlite": "./dist/src/sqlite_store.js"   // v0.2 新增
   }
   ```
2. **依赖位（peer optional + devDeps）**：
   - `devDependencies`: `better-sqlite3 ^12.10.0` + `@types/better-sqlite3 ^7.6.13`（CI/测试/类型编译用——build 需要类型，vitest 需要真实模块）
   - `peerDependencies` 新增 `"better-sqlite3": "^12.10.0"` + `peerDependenciesMeta["better-sqlite3"].optional = true`
   - 效果：发布包自身**不含** native 产物；安装者默认零 native；要用 SqliteGraphStore 者显式 `npm i better-sqlite3`（README/`/sqlite` 入口 docstring 注明）
3. **require 失败即清晰报错（optional peer 的降级语义——见 D3 §3.2 展开）**：`sqlite_store.ts` 顶部 require 包在 try/catch，throw 语义化错误：
   ```ts
   let Database: typeof import("better-sqlite3") | undefined;
   try { Database = require("better-sqlite3") } catch { /* deferred */ }
   // SqliteGraphStore 构造时若未装 → throw "SqliteGraphStore requires the optional peer
   // 'better-sqlite3' — run: npm i better-sqlite3@^12"
   ```
   （NodeNext 下用 `require` 需 ESM/CJS 边界处理——实现时以构建产物验证；必要时改 `import ... from` + 构造时才访问 + module-not-found 转译。**实现验收点**：未装 better-sqlite3 的纯净环境 import `@opensourceclaw/claw-graph` 不炸、import `/sqlite` 抛语义化错误）

反方与应对：peer optional 要求 sqlite 用户手动装——内部生态可控（devclaw 应用层自己已是 dependencies）；将来若外部消费者普遍要 sqlite 可再升 dependencies。

### 1.3 undo-log 事务 → sqlite 事务映射（load/save/重启恢复语义）

**核心洞察**：v0.1 的 `GraphTransaction`（beginTx/add*/commit/rollback，一次一 open tx）与 better-sqlite3 同步事务**形状一一对应**：

| GraphTransaction（v0.1 语义） | SqliteGraphStore 实现 | 说明 |
|---|---|---|
| `beginTx()` | 连接上 `BEGIN`（惰性——首次写前） | 单连接串行；同一 open tx 内后续 add* 同连接可见 |
| `add*/update*` 立即可见 + DuplicateWriteError | 同连接直接 `INSERT/UPDATE`；写前 `SELECT` 预查冲突，抛同形 `DuplicateWriteError` | sqlite `UNIQUE` 约束兜底（保留 INSERT OR 冲突映射，错误文本与 InMemory 对齐） |
| `commit()` | `COMMIT` | 同步写即落盘（better-sqlite3 synchronous 语义）→ **commit 即持久，无独立 save 步骤** |
| `rollback()` | `ROLLBACK`（InMemory undoLog 逆序撤销 在 sqlite 端不再需要——数据库事务自身回滚） | undo log 职责在 sqlite 端由 DB 事务接管（详见 D2 §2.3 职责分工） |
| 一次一 open tx 约束 | 同一 store 实例上二次 beginTx 抛错（v0.1 同文） | — |

**Pragmas（构造时设置，文档化默认）**：`journal_mode=WAL`、`synchronous=NORMAL`、`foreign_keys=ON`（当前无 FK 列但为未来 schema 演化留位）。

**load/save/重启恢复**：
- 打开 `SqliteGraphStore({ path })` = 连接 db 文件（不存在则建 + 迁移 schema）；`:memory:` 路径支持测试
- **无 save API**（与 InMemory 的 commit-and-forget 心智一致）：每个 commit 已持久
- **重启恢复** = 打开同文件即全量在（nodes/edges/audit 同库）→ 跨 run 存活测试：写→关连接→重开→断言图与审计完整
- schema 版本化轻量：`PRAGMA user_version = 1` + `meta` 表（D4 §4.2）

### 1.4 sqlite schema

```sql
CREATE TABLE IF NOT EXISTS nodes (
  id         TEXT PRIMARY KEY,
  type       TEXT NOT NULL,               -- task | agent | artifact
  attrs      TEXT NOT NULL,               -- JSON
  provenance TEXT NOT NULL               -- JSON {actor, action, time}
);
CREATE TABLE IF NOT EXISTS edges (
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  predicate  TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',  -- active | archived
  confidence REAL,
  provenance TEXT NOT NULL,               -- JSON
  PRIMARY KEY (from_id, to_id, predicate)
);
CREATE INDEX IF NOT EXISTS idx_edges_from ON edges(from_id);
CREATE INDEX IF NOT EXISTS idx_edges_to   ON edges(to_id);
-- D2 审计表见 §2.2；T4 dump 见 §4.3
```

行 ↔ `Node`/`Edge` 序列化：attrs/provenance JSON 编解码在 store 层内部完成（**单真源仍是内存对象**；表只是持久形态，与 InMemory 的 edgeByKey 同角色）。

### 1.5 迭代遍历接口缺口 → 补齐 `GraphStore.nodes()`

核证（读 v0.1 src/store.ts）：`GraphStore` 只有 `edges()/outEdges(id)/inEdges(id)`，**没有 node 迭代器**——v0.1 查询（serializeSubgraph/lineage 从 center 出发）不需要，但 v0.2 的 **T4 dump/导入（内存↔sqlite 互导）与恢复验证需要枚举 nodes**。

**决策**：`GraphStore` 接口增量加 `nodes(): Iterable<Node>`（InMemory + Sqlite 都实现）。兼容性评估（D4 口径）：仅影响 *GraphStore 实现者*（本仓两家自实现），不影响任何 *消费者*（现有查询/写门零改动）——v0.1 发布至今无第三方实现者，风险归零。文档标注"0.2 增量成员"。

---

## 2. D2 审计 trail

### 2.1 记录模型

```ts
export interface AuditEntry {
  seq: number;        // 单调递增（sqlite AUTOINCREMENT / 内存自增）
  time: string;       // ISO 8601（对齐 Provenance.time）
  principal: string;  // 写入方身份——直接取 WriteContext.principal（provenance.actor 同语义）
  action: GraphAction;         // add-node | add-edge | update-node | update-edge
  entity: string;     // subjectOf(op) 同格式：node:<id> / edge:<from>:<to>:<predicate>
  before?: AuditSnapshot;  // update 类操作的前像（JSON：node=attrs / edge=status+confidence）
  after?: AuditSnapshot;   // 写入后的实体快照（add 与 update 都有）
}

export interface AuditStore {
  append(entry: Omit<AuditEntry, "seq" | "time">): AuditEntry;  // 自动 seq/time
  readAudit(filter?: {
    principal?: string; action?: GraphAction; entity?: string;
    from?: string; to?: string;               // 按 time 范围过滤（ISO 串可比较）
    limit?: number;                           // 默认 1000，防审计表无限拖垮查询
  }): AuditEntry[];                            // seq 升序
}
```

### 2.2 ★ 存哪与落点：旁挂 AuditStore（复用 vs 新增通道的裁决）

核证现状（读 v0.1 src/store.ts + src/gate.ts）：
- undo log 在 `TxState` 内、`commit()` 时被清空——**它不是历史**，是回滚栈；InMemory 注释"doubles as future audit trail"只成立在"每条 op 自带可回放信息"的意义上
- principal（审计核心字段 who）**不在 store 层**——在 `GovernedWriteGate.guarded(ctx)` 的 ctx 里；add/update 时 store 看不到调用者身份（entity 的 provenance.actor 是"图内容"，不是"写入动作执行者"——更新者可能 ≠ 最初创建者）
- `GuardedWrite`（gate handle）知道**每一个成功 apply 的 op**，且 `commit()` 是 tx 终点

**决策：AuditStore 为旁挂通道，挂在 gate 侧（构造器第 4 个可选参数），复用 provenance 语义但不挤占 undo log**：

```ts
export class GovernedWriteGate {
  constructor(
    private readonly store: ...,
    private readonly permission: PermissionChecker,
    private readonly invariants: GraphInvariant[] = DEFAULT_INVARIANTS,
    private readonly audit?: AuditStore,      // v0.2 可选新增 —— 不破坏 v0.1 构造
  ) {}
}
```

`guarded(ctx)` 闭包内：每个 op 过 guard+apply 成功后，向 pending 数组推一条（principal/action/entity/after 现取，before 在 update guard 阶段已持有 cur）；`commit()` 时 `audit?.append(...)` 批量落。**violation 不落审计**（gate 在 reject 前 rollback + throw，写入未发生）——拒绝日志留给 0.4 治理/adapter 层（文档化决策）。

落点实现（T3 交付两个实现）：
- `InMemoryAuditStore`（数组 + seq 自增）——默认测试/轻用
- sqlite 端审计表随 SqliteGraphStore 同库共存（`.sqlite` 一个文件含图 + 审计，重启恢复语义天然一致）：
  ```sql
  CREATE TABLE IF NOT EXISTS audit_log (
    seq       INTEGER PRIMARY KEY AUTOINCREMENT,
    time      TEXT NOT NULL,
    principal TEXT NOT NULL,
    action    TEXT NOT NULL,
    entity    TEXT NOT NULL,
    before    TEXT,   -- JSON
    after     TEXT    -- JSON
  );
  ```
  由独立 `SqliteAuditStore(db)`（共享同一 `Database` 连接句柄）实现 `AuditStore`——SqliteGraphStore 构造时可顺带暴露 `getAuditStore()` 或让用户自行 `new SqliteAuditStore(db)`（**选后者**——组合优于继承，图 store 不背审计实现细节）。Hmm——复检：谁把 gate 与 sqlite audit 串起来？用户代码：`const db = new Database(path); const store = new SqliteGraphStore(db); const gate = new GovernedWriteGate(store, perm, invs, new SqliteAuditStore(db));`——db 句柄是共享缝。SqliteGraphStore 构造接受 `Database` 实例还是 path？**接受 path 或现有实例**（`{ path } | { db }` union，方便共享句柄 + 测试 :memory:）——设计定型：`new SqliteGraphStore({ db })` 与 `new SqliteGraphStore({ path: ":memory:" })` 双形态，内部统一持 Database 实例。

`readAudit` filters 实现：内存版全扫描过滤（数据量小）；sqlite 版 WHERE 条件拼装 + `ORDER BY seq` + LIMIT。两版同契约，测试双跑。

### 2.3 undo log / provenance / audit 三方职责分工（写文档固化）

| 通道 | 生命周期 | 职责 |
|---|---|---|
| undo log（TxState，InMemory） | 一个 tx 内；commit 即弃 / rollback 逆序重放 | **事务回滚**——DB 事务存在时被接管（sqlite 端不需要 undo log 结构） |
| Provenance（node/edge 字段） | 随实体永久 | **内容出处**——"这个 node 是谁创建的"（图数据属性） |
| AuditEntry（AuditStore） | 永久、不可变、只追加 | **动作追责**——"谁在何时对哪个实体做了什么"（含 before/after，update 的审计可见性远超 provenance） |

三者不互斥：audit 的 principal 取自 ctx，before/after 取自 op；undo log 与 audit 各自为政，不共享结构（v0.1 注释的"复用"愿景以**语义承接**形式兑现——undo log 的 op 形状即审计 op 形状的源头）。

### 2.4 可查询性验收（任务书 D2 验收要点）

- 写入 5 类 op（add-node/add-edge/update-node/update-edge）后 readAudit 全量返回 5 条 + seq/time/principal 断言
- filter by principal / action / entity / time-range / limit 各一测
- 含 provenance 断言：ctx.principal = 审计 principal；update 有 before ≠ after
- rollback 场景（reject 或手动）→ 审计零条（写入未发生不入账）

---

## 3. D3 release hygiene（★ optional peer 语义 + files 白名单）

### 3.1 现状与目标

核证（读 v0.1 package.json）：`peerDependencies` = `@earendil-works/pi-agent-core ^0.84.2` + `openclaw >=2026.3.28`——npm ≥7 自动安装 peerDeps，纯核心消费者（只用 `export "."` 的 InMemory/query API）被拉入宿主全家桶 = RSI #2 议题。tarball 现状（dry-run 实测）：无 files 白名单 → src/tests/.github 全部进包（`dist/tests/*` 编译产物也进）。

### 3.2 ★ optional peer 语义（宿主缺失：抛错 vs 降级——逐一裁决）

**决策：三个 peer 全 optional，按"入口是否触及宿主"分级**：

| peer | optional | 入口 | 宿主缺失时行为 | 理由 |
|---|---|---|---|---|
| `openclaw` | ✅ | `./plugin` | **入口仍可 import**（scaffold 零依赖——createPlugin() 只返回描述对象，v0.1 核证），宿主侧装其自己的 openclaw 版本；真实 tool wiring 在 0.4，届时 plugin 入口改为 require(host) 并加启动期校验 | v0.1 plugin 是描述性 scaffold，无触碰 |
| `@earendil-works/pi-agent-core` | ✅ | `./pi` | **入口仍可 import**（createPiAdapter() stub 同零依赖）；pi 侧接 AgentTool 时同 0.4 处理 | 同上 |
| `better-sqlite3` | ✅ | `./sqlite` | **import 核心不炸；import /sqlite 抛语义化错误**（§1.2-3 的 try/catch + 构造期 throw："requires optional peer… run npm i better-sqlite3@^12"） | native 安装成本不可强加于纯内存用户 |

**原则（写文档固化）**：optional peer = "入口不 import 宿主即可用；import 即要求宿主在场，缺失给可行动的语义化错误"，scaffold 阶段入口降级为描述对象、0.4 接真工具后升级为启动期校验——两阶段都**不静默失败**。

### 3.3 files 白名单（tarball 只含必要）

```jsonc
"files": ["dist/src/", "dist/pi_plugin/"]
```

- npm 自动含 package.json/README/LICENSE → tarball = dist/src + dist/pi_plugin + 元数据；**src/tests/.github/docs/CHANGELOG 不进包**
- `dist/src/` 含 sqlite_store.js（native 依赖不进 tarball——better-sqlite3 由安装方 resolve，这是 native 库的常规分发形态）
- 顺带核验 v0.1 遗留：`dist/tests/*` 编译产物此前随包（无白名单时）——白名单后自然消失
- **验证（任务书 R3 红线）**：`npm run build` → exports 五入口（./ ./plugin ./pi ./sqlite）逐项 require/import 解析成功 → `npm publish --dry-run` 列 tarball 清单核对（无 src/、无 tests/、有 dist/src/{index,plugin,sqlite_store}.js）

### 3.4 其余卫生

- 版本 0.1.0 → **0.2.0**（package.json + plugin.ts/pi_plugin 描述里的 version 字段——实现阶段统一改，双位 bump 于发布阶段按 9-Stage 走；本设计只定策略：`0.2.0` 语义 = 向后兼容新能力，CHANGELOG 加 unreleased → 0.2.0 条目，RELEASE_NOTES.md 更新）
- release.yml 兼容性核验：不用动（publish 路径无 -w；files 白名单不影响 workflow）

---

## 4. D4 数据/接口兼容

### 4.1 v0.1 API 零删改清单（逐项核对）

| v0.1 面 | v0.2 处置 | 说明 |
|---|---|---|
| Node/Edge/谓词注册表/校验 | **不动** | 无 schema 变化 |
| `InMemoryGraphStore` | **不动**（+ 实现新增的 nodes()） | 仍是默认后端 |
| `GraphStore/GraphReader/GraphTransaction` | **只加** `nodes(): Iterable<Node>` | 实现者两家自更新 |
| `GovernedWriteGate` 构造（3 参） | **加可选第 4 参 audit** | 不传即 v0.1 行为 |
| `GuardedWrite/WriteOp/Violation` 等类型 | **不动** | — |
| exports 三入口 | **不动**（新增 ./sqlite） | — |
| serializeSubgraph/queryLineage | **不动** | 只依赖 GraphReader |

### 4.2 schema 版本化（轻量）

`PRAGMA user_version = 1` + meta 表 `(key, value)`（写入 `schema_version=1`）。SqliteGraphStore 打开时检查 user_version：> 当前版本 → throw（旧代码开新库，防降级损坏）；< 当前版本 → 视为迁移路径（0.2 无历史库，迁移逻辑从 1 起步空实现，留 0.3+ 演化挂点）。**不引入复杂迁移框架**——字段轻量原则。

### 4.3 T4 导入导出原语（详设定夺：做最小版）

任务书 T4 可选。裁决：**做**，但最小化 = 与后端解耦的 `dumpGraph/loadGraph`（src/dump.ts）：

```ts
export interface GraphDump { nodes: Node[]; edges: Edge[]; }
export function dumpGraph(src: GraphStore): GraphDump;   // 用 nodes() + edges()——0.2 增量
export function loadGraph(dst: GraphStore, dump: GraphDump, opts?: { upsert?: boolean }): void;
// 内部：dst.beginTx() → add*（DuplicateWriteError 默认上抛）/ upsert 时 updateNode/updateEdge → commit
```

- 不做 file/JSON 后端：`GraphDump` 本身是纯数据 → 用户 `JSON.stringify(dumpGraph(store))` 即 JSON 归档（v0.1 的导出边界叙事已满足）
- 内存↔sqlite 互导 = `loadGraph(sqliteStore, dumpGraph(inMemoryStore))`，往返无损测试：dump → load → dump 深度相等
- upsert 选项解决"目标库已有内容"场景（默认严格，冲突抛错——与 gate 语义一致；loadGraph 不经 gate 是刻意的：导入是管理动作，权限在导入方，0.4 治理层可再套）

---

## 5. 模块/文件边界与任务拆解（对齐任务书 T2–T6）

| # | 模块 | 文件 | 测试 | 验收要点 |
|---|---|---|---|---|
| T2 | SqliteGraphStore | `src/sqlite_store.ts` + `src/store.ts`(nodes() 增量) | `tests/sqlite_store.test.ts` | 重启后图保留（跨 run）；回滚后不落盘；DuplicateWriteError 同形；user_version 防降级 |
| T3 | Audit trail | `src/audit.ts`（模型 + InMemoryAuditStore + SqliteAuditStore）+ `src/gate.ts`（可选第 4 参） | `tests/audit.test.ts` | 5 类 op 全记；filters 各一测；rollback 零入账；principal=ctx |
| T4 | 导入导出原语 | `src/dump.ts` | `tests/dump.test.ts` | 往返无损；upsert；内存↔sqlite 互导 |
| T5 | release hygiene | `package.json`（peer optional + files + ./sqlite exports + deps 位）+ 版本 0.2.0 + CHANGELOG/RELEASE_NOTES 更新 | dry-run 清单断言（tests/release.test.ts? 用脚本核对即可） | tarball 收窄实证；五入口解析 |
| T6 | 回归 | 全量 | — | 76 + 新增全绿 |

模块依赖：audit(模型) ← gate；sqlite_store/dump ← store；T2→T3（同库 audit 依赖 db 共享缝）→T5 exports 加 ./sqlite 后置（T2 产物就位才有 dry-run 可验）。

**实现粒度约束**（家族 v4.1 协议）：每任务 ≤2 文件（1 实现 + 1 测试）——T2 超了（sqlite_store.ts + store.ts 两文件实现 + 1 测试 = 3 文件）→ **拆 T2a（store.ts nodes() 增量 + 测试）/ T2b（sqlite_store.ts + 测试）**；T3 同理拆 audit.ts(模型+InMemory) 与 SqliteAuditStore+gate 缝。

## 6. 风险与开放问题（供 review 质询）

| # | 风险 | 缓解 |
|---|---|---|
| R1 | native 安装失败（极端环境无 prebuild 无编译链） | peer optional——不装不炸核心；装者得清晰报错。devclaw 已在用 ^12（同款 prebuild 覆盖） |
| R2 | 事务一致性：WAL + 单连接 BEGIN/COMMIT 边界错位（如 beginTx 后查错库） | pragma WAL + NORMAL；测试覆盖 rollback 后读一致性；better-sqlite3 `db.transaction()` 仅用于内部多语句辅助，不替换 GraphTransaction 映射 |
| R3 | files 白名单弄坏 exports（漏 sqlite_store.js） | dry-run 逐项 require 核验（§3.3 验证步骤），T5 验收红线 |
| R4 | audit 表无限膨胀 | readAudit 默认 limit 1000 + 文档化保留/归档策略（0.3+ 治理层） |
| R5 | peer optional 破坏"开箱即用 sqlite" | 文档 + 错误信息指引；生态内部可控 |

**开放**：无阻塞性开放问题；`exports["./sqlite"]` 指向 dist 双形态（js+d.ts）已定。

## 7. 流程状态

```
本设计 → inbox/inbox-design-review/ → Friday design-review
→ 实现 T2–T6（按家族粒度拆任务）→ Friday code-review → Edith 验收 → v0.2.0 发布（Peter→Karen）
```
