# MEMORY.md — claw-graph

<!-- Core Memory - Permanent Storage -->

## 项目定位

claw-graph = 伞形 **系统图谱存储/运行时**（System Intelligence 图基座），把多 agent 协作的
任务组织 / Agent 协调 / 状态谱系 三种关系显式化为 typed-edge 图，带 provenance 与受治理的演化。

## 立项背景（2026-09-03）
- 读三份 graph engineering 论文（JLU 综述 / Anthropic Playbook / Karpathy），用户在 4 个范围候选中选 **选项 2（伞形）**。
- 参考 claw-mem 项目结构创建并做 devclaw 初始化（本日）。
- 概念基座：Graph Engineering 位于 Harness/Loop Engineering 之上，目标 = 从个体智能到系统智能。

## 项目进展（2026-09-03）
- charter APPROVED（Peter 09:49）→ MVP 4+1 P1 任务投 Jarvis（inbox-code/task-mvp-detailed-design-20260903.md）
- 流程链：Jarvis detailed-design(docs/design/) → Friday design-review → 实现 src/ → Edith 验收 → Karen 发布
- D2（claw-gov 耦合方式）为 detailed-design 最关键决策点，倾向轻耦合最小接口

## MVP 实现闭环（2026-09-03 上午）
- Jarvis 实现 T1–T5 完成：8 commits（636beab..d6487b7），src 992 行（model/store/gate/query/lineage/index/plugin + pi_plugin）
- Friday 独立复跑：typecheck clean + vitest **6 files/76 tests 全绿**（与 Jarvis 报告一致）
- **code-review APPROVED**（inbox-code-review/code-review-approved-mvp-T1T5）
- 独立复核重点：gate.ts 四查短路径忠实 design、conflict 由 store DuplicateWriteError 映射、default-deny、design-review 2 修正已落实
- Edith 验收任务书已投（inbox-test/task-mvp-acceptance-20260903）→ 待 APPROVED 后转 0.1.0 发布准备
- HEAD d6487b7 == origin/main（Jarvis 统一署名 Peter Cheng）

## Edith 验收 APPROVED（2026-09-03 11:04）
- **Edith 独立验收 APPROVED**（无阻塞项）:typecheck EXIT 0 + 76/76 绿 + **27/27 核心行为手动验证**(四查门 schema/permission默认拒绝/invariant自环/conflict重复,违规不落库;rollback整批不脏;序列化确定性逐字相等+view/hops/maxTokens;谱系 forward/backward 方向无物化逆边反查)
- design-review 2 修正已验证落实(gate 用 allowed:boolean 同构 claw-gov v7.7.2、7.5.0 零残留)
- 依赖卫生:仅 @sinclair/typebox(无图DB/claw-gov npm 依赖);一图多视图通过 integration 样例
- 观察项(非阻塞):通配 principal 天然放行、LLM golden 渲染测试可后补
- **MVP 技术全链路闭环**:charter→design→review→实现 76/76→code-review→Edith APPROVED

## 0.1.0 发布前置（2026-09-03 11:09 投 Jarvis）
- **发布决策 = 首发**(用户采纳 Friday 建议选项1)——配齐发布前置走 Karen
- 投 Jarvis `task-v010-release-prep-20260903`(inbox-code):P1 release.yml(参照 matrix-claw 单仓模板,tag 触发+notes-first 守卫)/ P2 CHANGELOG 首建 / P3 RELEASE_NOTES 英文草稿 / P4 exports-dist 一致性核验(build 后 dist/src/ 输出与 exports 对齐)
- 关键:claw-graph 是单包无 packages/,release.yml 不- w;registry npm.pkg.github.com + NODE_AUTH_TOKEN(tag 触发规避 401)
- 流程:Jarvis 产物 → Friday 复核 → release-approval 投 Peter → Karen 执行 tag v0.1.0+release+publish
- 家族模板参考 matrix-claw/.github/workflows/release.yml

## 0.1.0 首发已批准投 Karen（2026-09-03 11:15）
- Peter 批准首发(release-approval-v0.1.0 已 mark)
- Jarvis release-prep 完成(d26cfc5:release.yml 单仓变体 + CHANGELOG + RELEASE_NOTES 英文 1.2kB),Friday 复核全过(build/exports/YAML/notes)
- 投 Karen `task-release-v0.1.0`(inbox-release):notes-first 惯例——先手动建带 notes release 再推 tag→workflow 守卫 skip;npm publish 以 workflow log 核验(本地 view 可能 401);发布后 body 核验
- 待 Karen 回执:release URL + workflow run + publish 实证

## v0.1.0 首发闭环（2026-09-03 11:30 Karen + Friday 验收）
- **@opensourceclaw/claw-graph@0.1.0 上包 GitHub Packages**；tag v0.1.0→d26cfc5；GH Release id 381707386 body 3054B 英文 CJK=0；Release run 33711455378 success
- notes-first 守卫实证:log "release v0.1.0 already exists with notes — skip"(无空 body 坑)
- Friday 三方独立验收通过(release body 3054B/含 Highlights/CJK 0 + workflow conclusion success + publish log `+ @opensourceclaw/claw-graph@0.1.0`)
- claw-graph 成 claw-* 家族第 10 仓,可被 devclaw/matrix-* dependencies 引用
- **教训记录**:本机 codex agent(Karen/Jarvis/Edith)"回信了"信号 ≠ 磁盘必有回执;以系统轮询扫 inbox+实测(GitHub/工作流)判真实完成,勿盲信信号。Karen 首次真回执出现在 11:30→发布确实发生

## 完整走通 devclaw 9-Stage（2026-09-03,首个全 9-stage claw-* 仓）
- pipeline-state 全 9 completed:PLAN→CODE→BUILD→TEST→RELEASE→DEPLOY→OPERATE→OBSERVE→GOVERN
- Stage6 DEPLOY:Karen 消费实证(/tmp consumer install @opensourceclaw/claw-graph@0.1.0 + import 20 symbols + serializeSubgraph/queryLineage 可用),Friday 复核 registry 0.1.0
- Stage7 OPERATE:Karen health-check 5项 passed(operate-v010-healthcheck)。教训:gh token 403 无 read:packages→用 ~/.npmrc token(家族已知,deploy 复现)
- Stage8 OBSERVE:Friday 观察记录(observe-v010-stage8)
- Stage9 GOVERN:审计 PASS + 揪出真实缺口(LICENSE 缺失)→ RSI 提案#1 立即闭环(补 Apache-2.0 LICENSE ee552fd);提案#2 peer 自动安装膨胀→0.2 评估(peerDependenciesMeta optional/files 白名单)
- 记忆:stage 1-5 曾停在 PLAN state 未镜像(今天早先实质工作走了 inbox 但 state 没推进)→ 已补镜像,验证 #344 教训重演

## v0.2 实现闭环 + Edith 验收 APPROVED（2026-09-03 14:52）
- Jarvis T2a-T6 实现(6 commits 338499e..2541b32):SqliteGraphStore(持久化, R1 native隔离 loader seam)+ Audit trail(gate 4参可选)+ dumpGraph/loadGraph + release hygiene(version 0.2.0/peers全optional/files收窄/./sqlite exports)
- Friday code-review APPROVED(独立复跑 104/104 + R1 loader私审源码构造级安全 + files白名单主动修正采纳)
- Edith 独立验收 APPROVED(A/B/C/D 全过,B 5场景:持久化重启恢复/审计语义 principal+update before≠after node+edge/rollback 零入账/R1红线/dump往返。tarball 24文件干净无src-tests-docs。C v0.1兼容无损。D 卫生)
- 进入发布尾程 RELEASE(v0.2.0,9-Stage)

## v0.2.0 发布闭环 + 9-stage 尾程（2026-09-03 15:01 Karen + Friday）
- **@opensourceclaw/claw-graph@0.2.0 上包**;tag v0.2.0→2541b32;GH Release body 5463B 英文 CJK=0;run 33725393465 success;publish log `+ @opensourceclaw/claw-graph@0.2.0`
- DEPLOY 实证:核心零 native(纯净 env 20 symbols/serializeSubgraph/queryLineage 通)+ ./sqlite 缺包语义指引 + WAL 跨 run 恢复;未污染生产仓
- OPERATE health 5项 passed
- **观察(v0.1.0改进项部分生效)**:optional peer 对 npm10 可解析的仍自动安装→默认消费仍拉 openclaw 全家桶;核心纯净可用需消费方 --legacy-peer-deps / omit=peer→ **待 Stage9 GOVERN 决策是否接受此消费侧约定**
- Friday 三方核验通过(publish log + body 5463B/CJK0/Highlights + run success)

## v0.2.0 全 9-stage 闭环（2026-09-03 15:06）
- **Owner 决策(A)**:npm10 optional-peer 自动安装问题接受现状 + README 补纯净消费指引(RSI提案#1,0.3/hotfix 立做,不进 v0.2.0);不拆核心双包(0.3+ 外部反馈再评估)
- v0.2.0 pipeline-state 全 9 completed;连续第二个完整走通 devclaw 9-stage 的版本
- @opensourceclaw/claw-graph 现 versions:[0.1.0, 0.2.0] latest=0.2.0
- 演进:v0.1.0 内存内核 → v0.2.0 +SqliteGraphStore持久化+audit trail+dump/load+release hygiene(optional peers+files收窄)

## v0.3 插件 SDK 合规闭环 + Edith 验收 APPROVED（2026-09-03 16:16）
- Jarvis T2-T6(6 commits a16f787..de6cee8):plugin.ts→definePluginEntry(openclaw plugin-sdk)+ 4 tools(graph_write/query_subgraph/lineage_walk/audit_read)+ manifest activation.onStartup + configSchema + README 指引 + version 0.3.0
- Friday code-review APPROVED:独立复跑 116/116;**T4 真实加载独立重验**(fresh 隔离 profile install tgz→inspect status loaded/activated true/4 tools);Jarvis profile 空态 → 以全新隔离复现为准
- T4-fix:files 白名单漏 openclaw.plugin.json(发布级缺陷,真实 install 暴露)已修
- Edith 独立验收 APPROVED(A/B/C/D;B 真实加载全链路;4 toolNames 精确;C gate受控/只读/sqlite持久;principal 来自 config 非入参)
- **claw-graph成为真实可被 OpenClaw 加载的合规插件(第 N 个 family 合规),4 tools 首批**

## v0.3.0 发布闭环(2026-09-03 16:50 Karen + Friday 三方核验)
- **@opensourceclaw/claw-graph@0.3.0 上包**;tag→de6cee8;GH Release 7923B 英文 CJK0;run 33732692495 success;publish log +@0.3.0
- **DEPLOY 含插件 inspect 复查(首次发布版真实 install)**:隔离 profile→loaded/activated/4tools(toolNames 精确)+typebox installed;纯净核心 25 symbols 全通
- OPERATE health 5项 passed(versions [0.1.0,0.2.0,0.3.0])
- claw-graph 成**OpenClaw 真实可加载合规插件**(家族一致),4 tools 首批
- release 插曲:首次 gh release create TLS timeout→重试成功(body 未被 generate-notes 覆盖)

## v0.3.0 全 9-stage 闭环(2026-09-03 16:53)
- pipeline-state 全 9 completed;连续第 3 个完整走通 devclaw 9-stage 版本
- @opensourceclaw/claw-graph versions [0.1.0,0.2.0,0.3.0];latest 0.3.0
- 三连发:v0.1 内存内核→v0.2 持久化+audit→v0.3 插件 SDK 合规(4 tools,真实 OpenClaw 插件)
- RSI 提案(v0.3,非阻塞):发布常态插件 inspect 复查固化(release.yml/docs)

## 首日里程碑档案(2026-09-03 16:53 固化)
- docs/milestones/2026-09-03-day-one-triple-release.md(commit 9739686)归档首日三连发
- 含 Timeline(3版→窗口略)、Deliverables、9-Stage、Method沉淀5条、RSI/Next backlog

## releases 嵌套/模板修复闭环(2026-09-03 17:11)
- **问题(Peter 反馈)**:v0.2 body 含 v0.1、v0.3 含 v0.2+v0.1 嵌套;未遵家族模板(devclaw/docs/releases/release-template.md)
- **根因**:RELEASE_NOTES.md 累积多版 + release.yml `--notes-file RELEASE_NOTES.md` 整份 dump
- **Karen 修已发布 3 body**(gh release edit→仅当版/分节/Full Changelog compare;CJK0;v0.1 首版豁免 compare)— Friday 验嵌套H=0
- **Jarvis 修流程源(commit 7f0bcc4)**:选B 当版文件 `docs/releases/release-notes-v<tag>.md` + 删累积 RELEASE_NOTES.md + release.yml 改 `release-notes-$TAG.md` + notes 缺失硬守卫(exit1) + 去 generate-notes(模板:forbidden alone);CHANGELOG 指向当版文件
- Friday 复核:3 body 嵌套H=0/compare 在/RELEASE_NOTES 删/release.yml 引用0;typecheck clean + 116/116;HEAD sync
- **防复发**:每当版文件;v0.4+ 发前须先建 release-notes-v0.4.0.md

## v0.4 pi 插件合规闭环 + Edith 验收 APPROVED(2026-09-03 19:33)
- Jarvis T2-T5(3 commits f54d1f6):pi_plugin→真 graphTools AgentTool[4](type-only import pi-agent-core,src直调,不import src/plugin)+stub移除+0.4.0 bump+当版release notes+README pi消费段
- 家族契约:pi_plugin 必须 export <name>Tools:AgentTool[](matrix-pi 聚合动态import),9家既有合规,claw-graph第10家
- Friday code-review APPROVED(独立复跑 118/118+stub零残留+type-only实证)
- Edith 独立验收 APPROVED(B契约4/4:AgentTool[4]与opencov contracts一致/type-only编译0 runtime/不import src/plugin/stub0残留; C行为5/5 gate+principal=role:AgentUser)
- 关键实据:dist/pi_plugin/index.js require pi-agent-core 计数0;核心src pi runtime依赖0

## v0.4.0 发布闭环(2026-09-03 20:32 Karen + Friday 三方核验)
- **@opensourceclaw/claw-graph@0.4.0 上包**(registry [0.1.0,0.2.0,0.3.0,0.4.0]);tag→f54d1f6;run 33750741235 success;publish log +@0.4.0
- **当版 notes 新流程首走成功**:release.yml notes-first guard 自建 release(body 与 release-notes-v0.4.0.md 逐字节一致,单H1无嵌套)——防嵌套机制(v0.3修复)实战验证,v0.4 是首个
- DEPLOY 三路消费实证:库面纯净(2包5.3M 0native 25symbols)/pi面编译产物全链(graphTools[4], write→subgraph→lineage→audit, principal=role:AgentUser)/openclaw 插件inspect(loaded/activated/4tools)
- inspect 插曲记录:openclaw tgz 依赖装 profile 时 npm10.9.8 arborist #loadPeerSet 崩(装 root devDep)→复打包仅剥 devDeps/peers 完成 inspect(registry消费不受影响)——家族后续 tgz inspect 参考
- OPERATE health 5项 passed
- **claw-graph=家族第10个真 pi graphTools 合规仓**,双插件面(openclaw+pi)都真合规

## v0.4.0 全 9-stage 闭环(2026-09-03 20:34)
- pipeline-state 全 9 completed;连续第 4 个完整 9-stage 版本(当日 v0.1→v0.4 四连发)
- **双插件面(openclaw v0.3 + pi v0.4)真合规**;家族第 10 个 pi graphTools 合规仓
- 当版 notes 新流程实战成功(v0.4 首个,guard 自建 release body 逐字节)
- roadmap 剩:0.5+ devclaw role-map/claw-gov adapter/evolution/复杂查询

## v0.5 query multiCenter/community + evolution 轻版验收 APPROVED(2026-09-03 21:01)
- Jarvis T2-T6(5 commits):querySubgraphs(per-center归因+unique<total)/findCommunities(union-find active)/EvolutionStore(三态+history问责+InMemory/Sqlite twin)/0.5.0 bump/当版 notes
- Friday code-review APPROVED(143/143 + 结构性无 apply=0 grep + proposedEdits string[] 描述性)
- Edith 独立验收 APPROVED(B 多中心/community 手核好,C evoLution 图不可变性机械证明:全生命周期 dumpGraph 逐字节恒等+graph audit 零新增+无 apply;D 卫生)
- **治理闭环**:v0.2 audit(记录)→v0.3/v0.4 双插件(agent用)→v0.5 可提改进但不可自动 apply(结构性)
- 观察:findCommunities 无 includeArchived 开关(archived 恒排除,与查询默认一致,未来可加)

## v0.5.0 发布闭环(2026-09-03 23:16 Karen + Friday 三方核验)
- **@opensourceclaw/claw-graph@0.5.0 上包**(registry [0.1.0..0.5.0]);tag→8d062a3;run 33758886243 success;body逐字节=release-notes-v0.5.0.md(当版单H1 3221B)
- 当版 notes 第二走(手动先建→guard skip;v0.4 guard自建——两条路都验证)
- DEPLOY 库面三特性实证(querySubgraphs 2-center/findCommunities+6symbols→31/EvolutionStore propose-accept lifecycle no-apply + dumpGraph恒等);纯 additive(双插件面零变更)
- **当日第5个完整9-stage版本**(v0.1内存→v0.2持久audit→v0.3 openclaw→v0.4 pi→v0.5 query/community/evolution治理闭环)
- 流程注:Karen 未收到独立 task 文件(仅 release-approval 委托)——发布仍成功(记录,后续投 task 确保两个都落)

## v0.5.0 全 9-stage 闭环(2026-09-03 23:19)
- pipeline-state 全 9 completed;当日第5个完整9-stage版本(五连发)
- versions [0.1.0→0.5.0];当版 notes 流程二次走通
- 治理闭环完整:v0.2 audit → 双插件 → evolution no-apply(可提议不可自动改)
- backlog:devclaw role-map/claw-gov adapter(跨仓,白天)/ tool 化(v0.6)/ release task 双文件投递

## v0.6 agent tool 化验收 APPROVED(2026-09-04 00:08)
- Jarvis T2-T5(5 commits e1fd956):openclaw+graph_query_multi+graph_community(4→6 tools)+pi graphTools+2(6)+pi头0.4.0→0.6.0正位+0.6.0 bump六处+当版notes
- Friday code-review APPROVED(148/148 复跑+抽查:manifest 6tools/pi头/sync)
- Edith 独立验收 APPROVED(双面6tools;graph_query_multi 块序/shared边;community;只读硬项 audit零增;**双侧schema逐tool JSON.stringify等值**)
- 里程碑:claw-graph 双插件 agent 工具面 = 6 tools(write+query+lineage+audit+query_multi+community);evolution 仍 library-only
- 跨午夜 00:13,v0.6 到 release-ready 待 Peter 批(深夜建议明早发)

## v0.6.0 发布闭环(2026-09-04 00:21 Karen + Friday)
- **@opensourceclaw/claw-graph@0.6.0**(registry 6版[0.1.0..0.6.0]);tag→e1fd956;release body 当版 2821B;run 33777712181 success;guard skip
- DEPLOY 三路实证:库面纯净(31symbols+新API querySubgraphs/findCommunities/EvolutionStore 全通)/pi 6tools(graph_write..community,只读audit0)/openclaw runtime inspect 6tools loaded/activated
- 当版 notes 第三走通;v0.6 = 双插件 6-tool 面收官(纯additive+pi头正位0.6.0)
- claw-graph 全日(09-03 09:41→09-04 00:21)第6个发布版;双插件6tools;会话~14.7h

## v0.6.0 全 9-stage 闭环(2026-09-04 00:23)
- pipeline-state 全 9 completed;全日(09-03 09:41→09-04 00:23 ~14.7h)第6个完整9-stage版本(六连发)
- versions [0.1.0..0.6.0];双插件6-tool面收官;当版notes三次走通
- governance closure:v0.2 audit→双插件→evolution no-apply→v0.6 query_multi/community agent认知增强
- backlog:devclaw role-map/claw-gov adapter(跨仓白天)/清理旧tgz/生态档案已落
