# claw-graph Roadmap Note（2026-09-06 卫生清理）

**Author**: Friday (ArchitectAgent)

## 旧 roadmap 方向过期声明

2026-09-03 立项时记录的 roadmap「0.3 持久化 / 0.4 devclaw role-map 导图 + claw-gov adapter」**已被实际演进超越并作废**：v0.2–v0.11 实际走了「run-import 生态桥接（0.9/0.10）→ audit evidence package（0.11）」路线，0.3/0.4 编号早已被 plugin-first（0.3.0）与 pi plugin（0.4.0）占用。

## 当前状态（v0.11.0 后）

无新立项版本。下一步方向待 2026-09 用户调研结束后统一定（候选输入：devclaw v11 Phase A 的 ledger 回灌消费、crossCheck 泛化为 EVP 协议）。

此文件为唯一 roadmap 事实源；旧 MEMORY/文档中「0.3 持久化 / 0.4 role-map」表述一律以本文件为准。

## Update (2026-09-08 23:25)

**v0.12.0 已立项**（Peter 批准）：错误链追溯 / 回归传播视图（SWE-Milestone §5.5 + HarnessEvolve）。计划：`docs/plan/v0.12-error-chain-iteration-plan.md`。「等用户调研」方针由用户指令覆盖，调研结论出后再定 v0.13+ 方向。

## Update (2026-09-12 19:46)

**v0.13.0 已立项**（Peter 批准，主会话口头批准，Friday 记录）：ledger 回灌管道 graph 侧（批量导入 + 多 run 命名空间 + 幂等去重）。计划：`docs/plan/v0.13-ledger-reimport-pipeline-plan.md`（commit 5f72733）。背景：源自 devclaw v11.1.0 T1+T2 的 graph 侧改造；devclaw v11 路线图已于 09-06 revert（原因待查，D2 记录于计划 §5），本版不依赖 devclaw 侧工作。detailed-design 任务已投 Jarvis（`inbox/inbox-plan/design-v013-detailed-design.md`）。
