# claw-graph — Day-One Triple-Release Milestone (v0.1.0 → v0.2.0 → v0.3.0)

**Date**: 2026-09-03
**By**: Friday (ArchitectAgent), 经 devclaw 9-Stage 三权分立 pipeline
**Scope**: claw-graph 立项首日三连发

---

## Timeline (2026-09-03)

| 版本 | 窗口 | 内容 | 里程碑 |
|---|---|---|---|
| **v0.1.0** | 09:41–11:31 (~2h) | 伞形立项(charter) + 内存内核:typed 图 ADT(14 谓词注册表) + 四查写门(schema→permission→invariant→conflict) + 序列化子图 + 状态/谱系原语 + 三入口导出;首个 9-stage 全走通 | 首个全 9-stage claw-* 仓;可依赖库 |
| **v0.2.0** | 14:17–15:06 (<1h) | SqliteGrafStore 持久化(native 隔离 + optional peer + cleaner env) + Audit trail(gate 4 参) + dump/load 导入导出 + release hygiene(peers 全 optional + files 收窄) | 跨 run 可落地持久库 |
| **v0.3.0** | 15:09–16:53 (~1.7h) | **插件 SDK 合规**(plugin.ts→definePluginEntry)+ 首批 4 agent tools(graph_write/query_subgraph/lineage_walk/audit_read) + manifest(activation.onStartup/contracts.tools/configSchema) + README 消费指引 | **真实 OpenClaw 合规插件**(runtime-verified) |

## Deliverables Today

- **Registry**: `@opensourceclaw/claw-graph` versions `[0.1.0, 0.2.0, 0.3.0]` latest `0.3.0`(GitHub Packages, private)
- **GitHub Releases**: 3 each with English notes-first(3054B / 5463B / 7923B, CJK=0)
- **Library**: 内存内核 + sqlite 持久化;runtime 依赖仅 typebox;better-sqlite3 = optional peer(核心零 native)
- **Plugin**: 真实可 install + runtime 加载(隔离 profile inspect: status loaded / activated / 4 tools),首批 agent 工具进入 OpenClaw 会话面

## Full devclaw 9-Stage (each release, 3×)

```
PLAN → CODE(detailed-design→review→implement→code-review)→ BUILD→ TEST(independent Edith accept)
→ RELEASE(Peter approval→Karen tag/Release/publish)→ DEPLOY(consumer verify+plugin inspect)→ OPERATE(health)
→ OBSERVE(Friday)→ GOVERN(audit PASS + RSI)
```
五角色三权分立贯穿:Friday(Architect/plan/commit) · Jarvis(Code) · Edith(Test 独立验收) · Karen(Release/Deploy/Ops) · Peter(Owner 审批).

## Method 沉淀(今日实证教训)

1. **回执须实测,勿盲信信号**:本机 codex agents(Jarvis/Edith/Karen)「回信了」≠ 磁盘必有回执/已执行;以系统轮询扫 inbox + GitHub/workflow 实测判真实。T4 插件加载独立复现(发现 agent profile 空态 → fresh 隔离 install 复现成功)。
2. **真实 install 验证抓发布级缺陷**:files 白名单漏 `openclaw.plugin.json` 仅靠真实 pack-install 暴露(tarball 缺 manifest 拒装)——profile-pack 验证价值高。
3. **激活勿假设**:activation.onStartup 对独立 pack-install 的插件实测生效(非 workspace-path)。
4. **pipeline-state 镜像纪律**:state 须随每 stage 同步(v0.1 曾停 PLAN 后补镜像的坑,后续版本实时镜像)。
5. **native/capability 渐进**:sqlite native 用独立文件 + optional peer + 惰性 loader 三管齐下,核心零 native;插件宿主依赖不侵入核心。

## RSI / Next(非阻塞 backlog)

- 发布常态插件 inspect 复查固化(release.yml/docs)——RSI 提案
- roadmap:0.4 复杂查询/hop-community + devclaw role-map 导图 + claw-gov adapter;0.5 evolution 原语 / matrix-* 消费
- (v0.2 GOVERN 已定案:npm10 optional-peer 采用文档化消费指引,0.3+ 若需再拆 claw-graph-core 双包)

---

*归档自 2026-09-03 全天执行记录(claw-graph MEMORY + devclaw memory/2026-09-03.md + inbox 各门回执)*
