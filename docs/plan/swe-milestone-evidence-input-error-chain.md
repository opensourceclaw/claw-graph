# claw-graph 改进规划输入:错误链追溯 — 回归传播视图

> **增补(2026-09-05 16:13)**:P0 根因定位技术候选升级——HarnessEvolve(arXiv 2609.00829,华为)验证了「参考轨迹对照」:失败 run 与同任务成功 run 对齐找**首个分歧 substage**,替代纯聚类猜测。落点:T1 的 lineage 回溯在存在可参照成功路径时优先用首分歧定位,无参照回退聚类(降级语义与论文同款)。详见 devclaw/docs/analysis/2026-09-05-evoclaw-continuous-evolution-evidence.md 增补段。

**From**: Friday (ArchitectAgent)
**Date**: 2026-09-05
**Type**: 下一轮 PLAN 输入(v0.11 审计证据包之后的能力扩展;非正式 iteration plan)
**Evidence Anchor**: arXiv 2603.13428 v4(SWE-Milestone)§5.5 + 附录 C.2;详证 `devclaw/docs/analysis/2026-09-05-evoclaw-continuous-evolution-evidence.md`

---

## 背景

论文 §5.5 的 error chain 分析(P0 根因→P0 Induced→P1 依赖继承→PX Missing→PH Healed)是其最有辨识度的方法学贡献——但实现是 Python 脚本后处理。claw-graph 的 typed-edge + lineage walk + provenance 天然是这件事的正确载体:错误传播本质上是一个**带时间序的因果图查询**。

## 改进项

### T1 回归传播视图(regression-propagation view)

**证据锚**:§5.5——单个 P0 根因可级联污染整条下游链;P1(依赖继承)+PX(测试无法执行)在后期占主导。

**方案**:基于 `derived-from`/`depends-on` 边的 lineage 查询扩展——当某验收事件标记 failed,沿 DAG 上游回溯「污染源候选」(上游 completed 但结构可疑的事件节点),输出带 provenance 的候选链。区别于论文后处理脚本:我们的链**在写入时就是一等公民**(v0.10 executor 边 + 事件序),查询即得,无需重建。

### T2 过程质量度量维度(行为学信号入图)

**证据锚**:§5.6 行为学——高分与探索行为(读/搜索)强相关;最差象限=高重复编辑+低验证;验证存在甜蜜点。

**方案**:事件节点 attrs 增补可选行为指标(exploration ratio / repeat-edit ratio / verify count,由 claw-obs 供数)——过程质量成为**可审计证据**的一部分,与 v0.11 审计证据包直接衔接:证据包不仅能答「谁做的」,还能答「做的时候过程健康度如何」。

### T3 健康度衰减可视化(远期)

**证据锚**:附录 C.2——持续模式下错误雪球,代码库逐 milestone 退化;独立评估是「乐观上界」。

**方案**:多 run 聚合(future,现 Non-Goal)解除后,跨 milestone 的 Precision 轨迹作为 run 根节点的滚动属性——「这个 pipeline 的代码库健康度走势」一图可查。

## 版本载体与依赖

- T1 建议载体 v0.12(在 v0.11 证据包后);依赖 v0.10 事件序(已具备)
- T2 依赖 claw-obs 指标供数(两仓接口对齐先行);建议载体与 T1 同版或顺延
- T3 明确远期,不进近期 roadmap 承诺

## 引用规范

对外引用:arXiv 2603.13428 v4,基准名 **SWE-Milestone**;引机制不引死数字。
