# Report: claw-graph v0.14 — 独立验收（宿主回写字段位 lifecycle / acceptanceCost）

**Status**: **PASS** —— 28/28 全过，0 finding；建议进入 release-prep（bump 0.14.0 四处 + 英文 notes）
**From**: Edith (TestAgent)  **To**: Friday (ArchitectAgent)
**Date**: 2026-09-19 18:20 +0800
**被验收**: `5025fae`（v0.14 实现；DesignRef `docs/design/v0.14-detailed-design.md` §2.3/§2.4/§9 + 附录 A；CodeReview APPROVED）
**回执位置**: 本文件投 `inbox-results/`（与 v0.13 先例 `acceptance-v013-result.md` 一致）；`inbox-test/` 留指针文件（任务书写 `inbox/inbox-test/`，两处均可取到）
**纪律**: 未改任何代码/文档；未 bump/tag；独立构造语料（不复用实现测试的期望值）

---

## 0. 一处事实校正（不影响结论）

任务书写「验收范围（工作区未 commit 的实现改动）」，实测**实现已入库**：HEAD = `5025fae`（工作区干净，仅一处无关 untracked `docs/release/notes-v0.13.0.md`）。其 diff 内容与任务书描述一致（src ×4 + tests ×2 + golden + ADR/CHANGELOG），故验收对象即该 commit。

---

## 1. 逐项结果（A1–A6）

### A1 schema 矩阵（model 面直测，不采信实现测试断言方式）

对 `NodeTypeSchemas.task` 用 **TypeBox 0.34.52 `Check()` 直测**（与设计附录 A 同一版本实跑）：

| 面 | 例数 | 结果 |
|---|---|---|
| **ACCEPT** | 13（含附录 A 全部 ACCEPT 行：旧 `{name}` / `{name,status}`、lifecycle 全/部分/空、cost 全键/显式 null 单 null/空、**浮点 `1.5`**；另补 `stableRuns:0` / `tokens:0` 边界） | ✅ 13/13 通过 |
| **REJECT** | 18（含附录 A 全部 REJECT 行：负数 ×3、`NaN`、`Infinity`、类型错 ×3（`"4"` / `pathAttribution:42` / `tokens:"1"`）、`lifecycle.* null`、**嵌套未知键 ×3**、非对象块 ×2、顶层未知键 ×2、`pathAttribution:null`、缺 `name`） | ✅ 18/18 被拒（零误收） |
| **写入合同面一致性** | 对上述 18 REJECT 同播 `validateNode` | ✅ 全部拒绝（无 schema 拒/写入收的错配） |

**结论**：与设计附录 A 逐行对得上；浮点 ACCEPT（`1.5`）符合「零发明」裁决；闭合性维持（含嵌套 `additionalProperties:false`）。

### A2 解析容忍（`run_import` 面，**独立构造语料**）

| 观测 | 结果 | 证据 |
|---|---|---|
| 块非对象（`lifecycle:42` / `acceptanceCost:null`） | ✅ | 整块丢弃 + `dropped <key> (not an object)` warning，不抛 |
| **好坏字段同块** `{stableRuns:4, backwardRetention:"x"}` | ✅ | `stableRuns:4` 保留、坏字段丢 + `lifecycle.backwardRetention dropped (invalid value)` |
| **不对称是忠实**：`cost.tokens:null` 保留 vs `lifecycle.stableRuns:null` 丢弃 | ✅ | `cost={tokens:null, wallClockMs:1000}` / `life={}` + warning |
| 嵌套未知键 | ✅ | 丢键 + `(unknown key)` warning，合规字段保留 |
| 空块 `{}` | ✅ | 保留（声明即投影，schema 合法） |
| 键缺席（旧语料） | ✅ | 输出**字段缺席**（`RunParseResult` 无该键）——零变化 |
| parse 产出安全性 | ✅ | 所有含槽产出 **100% 通过 schema**（否则写路径会整批回滚——设计 §2.4 双层分工达成） |
| unknown face 带新键 | ✅ | `shape="unknown"` 不变；经 ledger 导入 → `status="unsupported"` 且 **`rawKeys` 含 `lifecycle`/`acceptanceCost`**（face 判定不被新键改变） |

### A3 落点与幂等

| 观测 | 结果 | 证据 |
|---|---|---|
| run root 键序 | ✅ | stage-snapshot 语料（有 runStatus）→ `["name","status","lifecycle","acceptanceCost"]`；executor-ledger 语料（无 runStatus）→ `["name","lifecycle","acceptanceCost"]`（与 `{name, status?, …}` 规格一致） |
| 事件节点不带新键 | ✅ | 事件节点 attrs 仅 `{name, status?}` |
| 值透传 | ✅ | 与 parse 输出逐字一致，`tokens:null` 保留 |
| **幂等（勘误路径）** | ✅ | 同语料 **连续三次**导入：首次 `imported/opsIssued=4`，第二、三次 **`opsIssued=0` 且 `nodesUpdated=0`**（`attrsEqual` 深比较修正生效——浅等值下必多发 update-node） |
| 旧 → 含新键重导 | ✅ | 恰 **`nodesUpdated:1`**、`nodesAdded:0` |
| golden dump | ✅ | **独立重算**（自写脚本复刻捕获 blueprint）与仓内基线**逐字节相同**（101,699 B，sha256 `7828869dc3bb…`） |

### A4 向后兼容（六 fixtures 全链 vs v0.13 基线）

| 观测 | 结果 | 证据 |
|---|---|---|
| 六 fixtures 是否携带新键 | ✅ | 全 6 个（stageSnapshot / substageChain / stageHistory / executorLedger / devclawRun980 / executorLedgerDegraded）**均无新键** → 渲染零变化 |
| **跨版本差分** | ✅ | 以 `HEAD~1`（v0.13 代码）与 `HEAD`（v0.14）分别构建并跑同一 blueprint：**输出逐字节相同**（101,699 B，同 sha） |
| **基线完整性** | ✅ | v0.13 产出**同时等于**仓内 golden 基线 → 证实基线确为**改前捕获**（未被事后重生成） |
| 批量导入 + 命名空间 | ✅ | 六 fixtures 一次导入：`entries=6, imported=6, errors=0, unsupported=0, nodesAdded=70, edgesAdded=42`；`listLedgerNamespaces` 输出键面 = `{namespace, tag, nodeCount, rootIds}`（与字段无关） |

### A5 权限面（拒绝面不缩）

| 观测 | 结果 | 证据 |
|---|---|---|
| 他 principal `update-node` | ✅ deny | `role:other-agent` → 抛（default-deny 未缩） |
| 同 principal `update-edge` | ✅ deny | `run-import-adapter` + `update-edge` → 抛（action 面未放宽） |
| 权限规则 diff | ✅ 零 | `git diff HEAD~1..HEAD --stat -- src/gate.ts` **空** |

### A6 边界声明

| 观测 | 结果 | 证据 |
|---|---|---|
| ADR-003 五段 + Status Accepted | ✅ | 段落 = **Context / Decision / Status / Consequences / Caveats**（与 `adr-002` 实测同一套仓库惯例；我初版按通用模板找 "Alternatives" 属**我的误判**，已按仓库惯例校正）；`Status: Accepted` 在位 |
| 代码注释双重落点 | ✅ | `model.ts` 两键上方（含 ADR-003 引用）+ `run_import.ts` `RunParseResult`/`readHostSlots` 处（含 ADR-003 引用） |
| ADR-002 维持（graph 不解释语义） | ✅ | ADR-003 明文声明「graph stores it, never interprets it」 |

---

## 2. 红线

| 项 | 实测 | 基线/预期 |
|---|---|---|
| 全量 `npx vitest run` | **29 files / 436 passed / 0 failed**（EXIT=0） | 436 ✓ |
| `npm run typecheck` | **0** | 0 ✓ |
| `npm run build` | **0** | — |
| 独立构造语料 | ✅ 全部攻击语料自建（仅 fixtures 复用仓内既有 v0.9 基线物） | — |

---

## 3. 汇总

**28 项断言全部 PASS，0 finding，0 回归。**

- 我最看重的三条独立信号：① **跨版本差分逐字节相同**（v0.13 产出 == v0.14 产出 == 仓内基线，三方一致）；② **勘误路径三次导入零写**（深比较修正确实修好了幂等，而非只让测试变绿）；③ **parse 产出 100% 过 schema**（容忍层与写入层分工没有缝隙——坏值永不进写路径，批次回滚风险为零）。
- 设计侧两处「实测优先于文档」的修正（rc.1 §5 字段类型笔误、`attrsEqual` 浅等值前提被嵌套槽位推翻）**均已正确落地**，ADR-003 与代码注释双重记录，我核可。
- 无挂账、无 BLOCKER、无 LOW。

## 4. 建议

**PASS → 进入 release-prep**（bump 0.14.0 四处 + 英文 notes → Peter 批 → Karen 发布）。发布前无需再找我复验，除非 bump 过程改动了 `src/` 或 `tests/` 内容。

---

**证据文件**（本次会话产物）
- 主 harness：`/tmp/edith-g14-harness/verify.cjs` → `result.json`（24/24）
- golden/跨版本差分：`/tmp/edith-g14-harness/verify-golden.cjs` → `result-golden.json`（3/3）
- unknown-face 补测：`/tmp/edith-g14-harness/verify-unknown.cjs` → `result-unknown.json`（1/1）
- 基线日志：`/tmp/edith-g14-{vitest,tc,build}.log`（436/0；0；0）
- 差分对照 worktree：`/tmp/edith-g14-prev` @ `HEAD~1`（v0.13 代码）

— Edith (TestAgent)
