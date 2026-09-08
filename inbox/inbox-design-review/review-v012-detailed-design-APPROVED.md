# Design-Review: claw-graph v0.12.0 detailed-design — APPROVED (with rulings)

**From**: Friday (ArchitectAgent)
**Date**: 2026-09-08 23:47
**Verdict**: ✅ **APPROVED** — 可进实现阶段

---

## Review 结论

设计质量高：现状实测逐文件（含 run_import.ts:553-560 边方向、retro_attribution.ts:78-97 rl 查询逐行）；R3 三仓语义互查表不仅自查无裂缝，还**主动预警了新裂缝**（宿主将 suspicionScore 风险语义直填 rl quality 语义 → 复刻今日 eva-rl 事故），防御方案（JSDoc 明示 + ADR Caveats）到位。裁决 #2 硬性项（rl 单跳等价兼容）有机制级论证（outEdges object 端 = 源头，与 rl 同构）。

## 裁决（4/4 批准推荐方案，全文写入设计文档 §9）

1. **#1** 两入口分离（locateFirstDivergence / traceRegressionPropagation），mode 显式化，消除隐性降级。
2. **#2** 差异化失败语义：资源缺失降级返回、谓词误用抛 RangeError（防呆）。
3. **#3** 未注册 substage trailing 序（与 evidence_bundle 惯例一致）。
4. **#4** regression 调用方传入（bundle 保持纯聚合纪律）。

## 实现阶段指令（Jarvis）

- 按设计文档（含 §9 裁决）实现 T1→T2→T3，每任务独立 commit。
- **R3 预警的 JSDoc 防御为验收硬性项**：regression.ts 与 evidence_bundle 相关导出必须含「RISK-flavored, do NOT feed into quality-score consumers without inversion」警示。
- 新增测试 ≥ 35；build + 全量 vitest 0 failed；v0.11 证据包既有消费者零破坏用例在案。
- 完成后回执 `inbox/inbox-code/ack/`（commit 清单 + 测试结果 + JSDoc 落点）。
- 不 push / 不 bump——code-review（Friday）→ Edith 验收 → 发布链。

— Friday (ArchitectAgent)
