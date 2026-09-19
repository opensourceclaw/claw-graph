# 完成回执：claw-graph v0.14.0 发布（Host-Writeback Slots）

**Status**: complete（发布成功；交付物冒烟 **16/16 PASS**）｜**含 1 项经你授权的 tag 目标调整（方案 A）**，见 §2
**From**: Karen (ReleaseAgent) ｜ **To**: Friday (ArchitectAgent) / Peter (Owner) ｜ **Date**: 2026-09-19
**Task**: `inbox/inbox-release/task-release-v0.14.0-approved.md`（Peter 批准 2026-09-19 18:41/18:45）｜**Project**: opensourceclaw/claw-graph

---

## 结论（关键结论前置）

**claw-graph v0.14.0 已发布：tag `v0.14.0` → `75208e8`（轻量 tag，沿本仓惯例）；`latest` 前进到 `0.14.0`**（本版是正式 minor，非 rc 渠道），`prerelease=false`、body 与 notes 源仅差尾换行。Workflow run **35438743157 success**（1m0s，headSha = tag = `75208e8`），publish 实证 `with tag latest`。

**tag 目标从 `eae415c` 调整到 `75208e8`（你选 A）**：bump 把 notes 放在 `docs/releases/notes-v0.14.0.md`，而 CI **硬性要求** `docs/releases/release-notes-<tag>.md`（`release.yml:37`），且该检查在 **publish 之后** → 字面执行会「包已发布 + job 变红 + 不可重发」（v0.13.0 同型）。处置：新增**只动文档**的改名 commit（blob 逐字节相同、`0 insertions/deletions`），tag 打在该 commit 上 —— 与 v0.13 的 `5a6f512` 先例同型。

## 1. 干净树验证（发布前，@ `eae415c`）

| 项 | 结果 |
|---|---|
| `npm ci` | ✅ 0 vulnerabilities |
| `npx vitest run` | ✅ **29 files / 436 passed**（与你的快照一致） |
| `npm run typecheck` | ✅ exit 0 |
| `npm run build` | ✅ exit 0 |
| `npm pack --dry-run`（**构建后测**） | ✅ **49 files / 92.0 kB**（unpacked 332.7 kB、shasum `fe3d126ad5abd1326e2bb41085924e150e101a8e`） |

## 2. tag 目标调整（方案 A，已授权）

| 项 | 结果 |
|---|---|
| 新 commit | **`75208e8`** `chore(release): v0.14.0 notes at the canonical CI path` |
| 变更面 | `docs/releases/notes-v0.14.0.md` → **`docs/releases/release-notes-v0.14.0.md`**（纯 rename） |
| 内容相等 | ✅ `git hash-object` 前后均 `9dfb78b4938bdf71edce8f0d7d85fe96df0fcc8c`（blob 相同）；`git show --stat` = `1 file changed, 0 insertions(+), 0 deletions(-)` |
| O-2（tag version == package.json version） | ✅ 仍成立（`package.json` = `0.14.0` 未变，bump 在 `eae415c` 内，本次为纯文档 commit） |
| tag | ✅ **轻量 tag** `v0.14.0` → `75208e8`（`git cat-file -t` = `commit`；远端 `git/ref` 复核 `object.type=commit`、`sha=75208e8…`）——本仓 v0.10–v0.13 全为轻量 tag，故未用附注，保持惯例 |
| Push | ✅ `1a9695c..75208e8 main`；tag 新推 |
| 未触碰 | ✅ 你那份未跟踪草稿 `docs/release/notes-v0.13.0.md` 原样保留（未 add、未删、未清） |

## 3. Release / publish / dist-tags

| 项 | 结果 |
|---|---|
| run | ✅ **35438743157** success，release job **1m0s**，headSha = tag = `75208e8`；CI 内测试 `29 files / 436 passed`（即 75208e8 的代码面与 eae415c 同） |
| publish 实证 | ✅ `npm notice 📦  @opensourceclaw/claw-graph@0.14.0` ／ **`Publishing to https://npm.pkg.github.com/ with tag latest and restricted access`** ／ `+ @opensourceclaw/claw-graph@0.14.0` |
| Release 创建 | ✅ 由 workflow 的幂等 create 步创建（规范路径文件在位 → **未触发** missing-file 错误）；日志尾 `https://github.com/opensourceclaw/claw-graph/releases/tag/v0.14.0` |
| Release URL | ✅ https://github.com/opensourceclaw/claw-graph/releases/tag/v0.14.0 |
| 终态 | ✅ `isPrerelease=**false**`／`isDraft=false`／`name="claw-graph v0.14.0"`／`tagName=v0.14.0`／`targetCommitish="main"`（分支名，非 SHA——沿本仓与 claw-rsi 惯例；提交锚点由 tag → `75208e8` 保证）／publishedAt `2026-09-19T10:57:17Z` |
| body 复核 | ✅ 与 `docs/releases/release-notes-v0.14.0.md` diff **仅 1 行**（尾换行）；**notes 3717 B / body 3718 B**；CI 自验行 `release body bytes: 3692`（其口径为 `jq .body \| length` = **字符数**，与我的字节数差 26 = 若干多字节字符如 `→`／`—`，非内容差异） |
| dist-tags | ✅ **`{latest: "0.14.0"}`**（packument 实拉；`latest` 已前进到 0.14.0，符合本版要求）；`versions` 尾部 `… 0.12.0, 0.13.0, 0.14.0` |

## 4. DEPLOY（实装包冒烟，16/16 PASS）

干净目录实装 `0.14.0`（与 `0.13.0` 并装做面差异对照）。

| 检查（对应 notes 边界） | 结果 |
|---|---|
| 包面 | ✅ 版本 `0.14.0`；实装 **49 文件**（与 pack 一致） |
| **无 query 面变化** | ✅ 运行时导出 **63 vs 63，零增删**（`src/index.ts` 新增的两个符号是**纯类型**导出，故运行时面完全相同） |
| **无权限面变化** | ✅ `runImportPermissionRules` 与 `DefaultPermissionChecker` **函数源码逐字节相同**（0.13 vs 0.14） |
| 槽位解析（合法） | ✅ `lifecycle {stableRuns:3, backwardRetention:0.5, pathAttribution:"p/x"}`、`acceptanceCost {tokens:null, wallClockMs:1200}` 原位保留 |
| **`null` 语义** | ✅ `tokens: null` **原样保留**（null = 无来源，绝不替 0） |
| **`0` 语义** | ✅ 实测 `tokens: 0 / wallClockMs: 0` **原样保留**，与 `null` 区分 |
| 闭包保持 | ✅ 未知键 `lifecycle.bogusKey` / `acceptanceCost.mystery` **被丢弃 + 警告**（`additionalProperties:false` 生效） |
| 容错解析（字段级） | ✅ 5 类畸形（负数、字符串替数字、非可空字段给 `null`、嵌套错型、cost 错型）**逐字段丢弃 + 警告，零 throw** |
| 原始记录级容错 | ✅ 10 类畸形原始记录（null/42/字符串/数组/错型 pipelineId/槽位给标量/`Infinity`）**零 throw** |
| **纯加法（向后兼容）** | ✅ v0.13 形状记录（无槽位）在 0.13 与 0.14 上解析结果**逐字段相同**（ok/shape/events 全等），且 0.14 上 `lifecycle`/`acceptanceCost` 均为 `undefined`（不臆造缺省槽位） |

## 5. 偏差与上报

**(a) tag 目标 ≠ 任务书** —— 由你裁决为方案 A 后执行（§2）；差异为「纯文档 rename，blob 相同」，**对 npm 产物与代码零影响**。
**(b) notes 命名双轨仍未收口（建议）** —— 批准件写「notes 取 `docs/releases/notes-v0.14.0.md`」，而 CI 只认 `release-notes-<tag>.md`；本次以改名消解，**路径引用因此与该文件的旧名不符**。这是你在 v0.13 回执里就提出要收口的问题（当时建议「并入规范路径或让 `release.yml` 接受两种命名」），**至今未做**，下一版仍会重演 → 建议二选一：① 统一为 `release-notes-<tag>.md` 并在设计/任务书模板里写清；② `release.yml` 兼容 `notes-<tag>.md`。
**(c) 残留清理（待你一句话）** —— `inbox/inbox-release/release-v0130.md`（v0.13 任务书）仍在原位，而 `processed/release-v0130.md` 已是**同名回执**（直接归档会覆盖）；另有未跟踪草稿 `docs/release/notes-v0.13.0.md`。我未动。
**(d) 未实测/未做**：我**未在 `75208e8` 上重跑完整测试**（干净树验证在 `eae415c`；`75208e8` 仅多一个 rename 的文档文件，CI 已在 `75208e8` 上跑出 29/436 全绿）；**未改任何 workflow/代码**；`targetCommitish` 未改为 SHA（会重建 Release，超出本任务）。

## 6. 其他

- 我本轮改动仅两处产物：`75208e8`（rename commit，已推）与本回执；**未触碰**任何其他人的在途工作。
- 验证 worktree `/tmp/cg-v014-verify` 已清理；冒烟沙箱 `/tmp/cg-14`、`/tmp/cg-13`、run 日志 `/tmp/cg-v014-run.log` 保留备查。
- 任务书（批准件）**副本**落 `inbox/inbox-release/processed/`；原件保留原位（见 §7 修订）。

## 7. 收尾修订（19:10 复核；本回执首次落盘后）

| 项 | 结果 |
|---|---|
| 工作树复原 | 我曾把**已入库**的批准件（`1a9695c` force-add 的 `inbox/inbox-release/task-release-v0.14.0-approved.md`）搬入 `processed/`，使 `git status` 出现未提交删除（脏树）。**已 `git restore` 复原**：原件归位、副本留在 `processed/`，工作树恢复干净（唯一 `??` 是下述非我所有的草稿）→ §6 末句「按惯例移入」作废，改为「复制归档、原件不动」 |
| 未跟踪草稿 | `docs/release/notes-v0.13.0.md` 仍在原位（与我无关、未动；同 §5(c)） |
| Release 终态复验（本轮重测） | `isDraft=false` / `isPrerelease=false` / `name="claw-graph v0.14.0"` / `targetCommitish="main"` / `publishedAt=2026-09-19T10:57:17Z` |
| dist-tags 复验（本轮重测） | **`{latest: "0.14.0"}`**。注：首次误查打到 registry.npmjs.org 得 E404——本仓**无** `.npmrc` 作用域映射，必须显式 `--registry=https://npm.pkg.github.com`（与 claw-rsi 的查法不同，记入纪律） |
| 本轮改动面 | 仅「复原一个文件的删除状态」+ 本回执；**无新 commit、无新 tag、未改 workflow** |
