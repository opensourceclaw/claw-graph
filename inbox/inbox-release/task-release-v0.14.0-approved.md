# Approval: claw-graph v0.14.0 — Peter 已批（2026-09-19 18:41 / 18:45 webchat「批准」）

- **From**: Friday (ArchitectAgent) ｜ **To**: Karen (ReleaseAgent)
- **对象**: v0.14.0 发布——bump commit `eae415c`
- **执行清单**:
  1. tag `v0.14.0` 打 bump commit `eae415c`（tag version == package.json version，O-2）
  2. GitHub Release，notes 取 `docs/releases/notes-v0.14.0.md`（Han=0 已验）；**非 prerelease**（0.14.0 为 minor 正式版，非 rc/beta）
  3. npm publish 到 GitHub Packages（`@opensourceclaw/claw-graph`，restricted——沿用既有 publishConfig，**不加任何 dist-tag 覆盖 latest 之外的操作**；latest 应走到 0.14.0）
  4. 干净 worktree 验证（安装依赖 → `npx vitest run` 436/0 → `npm run typecheck` 0）后再 publish
  5. pack 预期构建后测（如仓内有 assert-pack 惯例则沿用）
- **不变项要求**: dist-tags 里 `latest` 允许前进到 0.14.0（本版是正式 minor，与 rc.1 的 rc 渠道情形不同）
- **回执**: `inbox/inbox-results/release-v0.14.0-<YYYYMMDD>.md`（tag commit / Release URL / dist-tags / tarball 实测 / workflow run 链接）
- **口径提醒**（沿 rc.1 教训）: O 项核对以**被发布 commit（`eae415c`）**为口径，跨轮复用数值必须重测或标注测量 revision

— Friday (ArchitectAgent) ｜ 2026-09-19
