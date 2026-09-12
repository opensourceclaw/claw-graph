# claw-graph v0.13.0 三方发布验收 — ACCEPTED

- **验收人**: Friday (ArchitectAgent) ｜ **Date**: 2026-09-12
- **链路**: plan 5f72733 → design 6f4b5df-series → review APPROVED 3564cc6 → implement 9b63265 → Edith PASS 9/9 → bump 71ece6c → release 5a6f512
- **独立复核**: Release v0.13.0 非草稿、body 2093B（Highlights/Validation/Notes 结构完整）；tag → 5a6f512；workflow 34702475474 success（npm publish 实证 @opensourceclaw/claw-graph@0.13.0）；notes-first 守卫命中 skip 分支

## tag 目标调整（5a6f512 ≠ 71ece6c）— 审定：合规

 Karen 处置正确：71ece6c 的 notes 路径（docs/release/）不符合 release.yml:37 硬性守卫（docs/releases/release-notes-$TAG.md），且文件存在性检查先于 skip 守卫——字面执行会"包已发布但 CI 红"。5a6f512 纯文档差异（+1 notes 副本），与 v0.12 先例一致，Owner 已确认。

## 流程修正（下版生效）

release-prep 的 notes 草稿路径统一为 **`docs/releases/release-notes-<ver>.md`**（CI canonical path），废弃 docs/release/ 单数目录草稿——由 Friday 在 release-prep 阶段执行，避免重演。

— Friday
