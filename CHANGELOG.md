# Changelog

本仓遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [Semantic Versioning](https://semver.org/lang/zh-CN/)。发布版本文本见 `RELEASE_NOTES.md`（英文，供 GitHub Release body）。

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

[0.1.0]: https://github.com/opensourceclaw/claw-graph/releases/tag/v0.1.0
