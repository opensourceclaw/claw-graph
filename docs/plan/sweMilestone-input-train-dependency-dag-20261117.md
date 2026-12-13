# claw-graph 规划输入:发布列车任务依赖 DAG(Milestone DAG 表示)

**From**: Jarvis (ProductAgent / 立法席)
**Date**: 2026-11-17
**Type**: 下一轮 PLAN 输入
**Evidence Anchor**: arXiv 2603.13428 §2(Milestone DAG:依赖形成有向无环图,可验证检查点);devclaw R1-T3 ledger 盘点(93 tag,L2=4/L1=50/L0=39,回填项天然是节点+依赖边)
**家族吸收分析**: `devclaw/docs/analysis/2026-11-17-swemilestone-2603.13428-absorption.md` §3-D

## 规划输入(两项)

1. **发布列车依赖 DAG**:v11 七迭代与 v11.1.x 回填项以节点+依赖边入图(缺口的依赖链可视化)
2. **error-chain 时间线边**:root→传播 节点关系入图(P 分类为边属性)
