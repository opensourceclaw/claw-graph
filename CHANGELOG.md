# Changelog

本仓遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [Semantic Versioning](https://semver.org/lang/zh-CN/)。发布版本文本见 `docs/releases/release-notes-v<tag>.md`（英文当版文件，供 GitHub Release body；每版一文件、不累积）。

## [0.3.0] — 2026-09-03

### Added

v0.3 把插件面从 scaffold 修为 SDK 合规插件：真实 OpenClaw 运行时可注册即用的 4 个 agent tools、manifest 补全（activation/contracts）、纯净消费指引。核心库零行为变更。

- **SDK 合规插件入口**（`src/plugin.ts`，经 `./plugin` subpath 暴露）
  - 改用 `definePluginEntry`（openclaw plugin-sdk；CJS→ESM 边界经 Node ≥22.12 require(esm) 实测）
  - register 时注册 4 个首批 tools，均带 TypeBox 参数 schema：
    `graph_write`（governed add/update node/edge，principal 恒取配置 role:AgentUser）、
    `graph_query_subgraph`、`graph_lineage_walk`、`graph_audit_read`（只读）
  - 插件运行时懒建（config 驱动：storage memory/sqlite + defaultPrincipal + permissionRules）
- **manifest 补全**（`openclaw.plugin.json`）
  - `activation.onStartup: true`：独立 pack-install 路径开机即加载（真实加载验证实证）
  - `contracts.tools`：4 个 tool 名精确契约（plugin-smoke 静态断言与注册表一致）
  - `configSchema`：storage/sqlitePath/defaultPrincipal/permissionRules JSON schema
- **真实加载验证**（T4，profile 隔离）：`openclaw plugins install <tgz> --force --accept-capabilities` → `inspect --runtime` 断言 status loaded + 4 toolNames
- **纯净消费指引**：README Status/Consumption 重写；`files` 白名单补 `openclaw.plugin.json`（此前 tarball 缺 manifest 导致 install 失败——T4 实证修复）
- **质量基线**：116 tests / 11 files 全绿（vitest 4 + tsc clean）；plugin-smoke 覆盖注册序/schema/审计 principal

## [0.2.0] — 2026-09-03

### Added

v0.2 补齐持久化与问责层：sqlite 后端、审计跟踪、导入导出原语与发布卫生（peer optional + files 收窄）。仍零运行时原生依赖强制（sqlite 为可选 peer）。

- **SqliteGraphStore 持久后端**（`src/sqlite_store.ts`，经 `./sqlite` subpath 暴露）
  - 完整实现 `GraphStore` 接口：同一 `beginTx`/add/update/commit/rollback 语义，BEGIN IMMEDIATE 事务，commit 即落盘
  - better-sqlite3 ^12（可选 peer + devDeps），native 隔离：core entry 永不 import；缺 native 时构造即抛语义错误并附安装指引
  - WAL + synchronous NORMAL、`user_version` 降级防护；同一文件重开 = 数据还原
- **GraphStore.nodes() 迭代 API**（`src/store.ts`）：`nodes(): Iterable<Node>` 加入接口与 InMemory 实现，后续迭代/导出用
- **审计跟踪**（`src/audit.ts` + `src/gate.ts`）
  - `AuditEntry{seq,time,principal,action,entity,before?,after?}`：问责记录（principal 取自写上下文，绝不从 provenance 推断）；violation 永不入 trail
  - `InMemoryAuditStore` 与 `SqliteAuditStore`（与 SqliteGraphStore 共享 db 连接）
  - `GovernedWriteGate` 可选第 4 参（`audit?: AuditStore`）：成功写操作在 commit flush 前 staging，原子落 trail
- **导入导出原语**（`src/dump.ts`）：`dumpGraph`/`loadGraph` 后端无关快照迁移，JSON 序列化可归档，strict 冲突整批回滚，`{upsert: true}` 增量合入
- **发布卫生**：peerDependencies 全部 optional（openclaw / pi-agent-core / better-sqlite3 + peerDependenciesMeta）；files 白名单 `["dist/src/", "pi_plugin/"]`；exports 增 `./sqlite`；`tsconfig` 不动（sqlite 实现独立于 core 编译单元）
- **质量基线**：104 tests / 11 files 全绿（vitest 4 + tsc clean）；R1 red-line 套件实证「无 native 环境 core 可用、sqlite 入口语义报错」

## [0.1.0] — 2026-09-03

### Added

MVP：伞形 system-graph 存储核心库，一套 Node/Edge 底层图，供 task / coordination / state 三视图按谓词族查询（视图 = 查询切面，非分区）。

- **图 ADT 与 schema 校验**（`src/model.ts`）
  - 类型化 `Node`（task/agent/artifact × attrs × provenance）与 `Edge`（from/to/predicate × status × provenance × confidence）
  - 14 项 typed 谓词注册表：parents / depends-on / parallel-to（task）、supervises / delegates / reports-to / assigned-to / verifies / has-capability / can-access（coordination）、produces / derived-from / evidenced-by / recovery-frontier（state），含 domain/range 约束、inverse（supervises⇄reports-to）与 symmetric（parallel-to）
  - TypeBox schema 校验（严格模式，未注册 type/predicate、attrs 不符、dangling 端点均 reject）
- **governed write gate**（`src/store.ts` + `src/gate.ts`）
  - undo-log 事务式 `InMemoryGraphStore`（add/update node/edge，rollback 逆序撤销，一次一 open tx；undo log 兼未来审计基础）
  - 四查写门：schema → permission → invariant → conflict 逐级短路；violation 拒写后存储不变
  - 轻耦合权限：`PermissionChecker` 5 行接口 + 规则 JSON 对齐 claw-gov v7.7.2 `PermissionRule`（`allowed: boolean`），glob 匹配，default-deny
  - 内建不变量（no-self-loop 等）+ 自定义不变量钩子
- **序列化子图查询**（`src/query.ts`）：center ± hops 无向 BFS → 确定性排序 triple 文本；view/谓词过滤；hops 与 maxTokens 截断（truncated 标记）
- **状态/谱系原语**（`src/lineage.ts`）：forward/backward 谱系遍历（沿 from→to 引用方向，无逆边物化），循环安全，maxDepth 截断，archived 边跳过
- **导出面**
  - `src/index.ts` umbrella entry：model/store/gate/query/lineage 核心 API re-export
  - `src/plugin.ts` openclaw plugin kit scaffold（kind: graph）
  - `pi_plugin/index.ts` pi agent adapter scaffold（0.4 里程碑接 AgentTool）
- **质量基线**：76 tests / 6 files 全绿（vitest 4 + tsc clean），integration 样例图验证"一图多视图"

[0.3.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.3.0
[0.2.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.2.0
[0.1.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.1.0
