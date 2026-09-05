# claw-graph v0.11 Detailed Design — Audit Evidence Package(审计证据包)

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-05
**PlanRef**: `docs/plan/v0.11-audit-evidence-package-plan.md`(commit `ecbf1b4`)
**TaskRef**: `inbox/inbox-code/task-v0110-detailed-design-20260905.md`
**状态**: detailed-design(Jarvis),待 Friday design-review

---

## 0. 背景与实证(E 表,实读 claw-graph v0.10 src + devclaw v9.8.0 源码 + GH API 实测 2026-09-05)

| 实证 | 结论 | 位置 |
|---|---|---|
| E1 | 图读面:`GraphStore` = `{getNode/getEdge/nodes()/edges()/inEdges/outEdges/beginTx}`——**无前缀/过滤查询**(无「列出 pipeline:<id> 全部事件」原语,聚合查询须自扫 nodes() O(N) 过滤;run 图规模 ~30 节点,可接受) | claw-graph `src/store.ts` L12-28 |
| E2 | **事件时间戳未落图**:executor-ledger 事件节点 attrs = `{name, status?}`——parse 产出的 `at`(completedAt→ISO)与 `executor` **只存在于 parse 输出**,generateRunWrites 不写 attrs(agent/run schema additionalProperties 亦无槽) | `src/run_import.ts` L469-530(attrs L477);`src/model.ts` L82-96 |
| E3 | **图侧事件序与 stage 归属不可复得**:`RunEvent {name, status?, executor?, at?}` 无 stage 桶;executor-ledger 面零链边(无 depends-on/v0.10 D4);store 迭代序非接口承诺(sqlite 无序保证)→ 事件序与 stage **只存在于 parse 产物与 devclaw registry**,图扫只能得「事件节点集 + assigned-to 端点」 | `src/run_import.ts` L41-44/L370-413;`src/store.ts` L21-27 |
| E4 | GH API 实测字段(2026-09-05):Release `{tag_name, target_commitish:"main"(分支名非 sha), published_at, author.login, body}`;`git/ref/tags/<t>` deref → `{type:"commit", sha}`(轻量 tag 直返 commit);`actions/runs/{id}` → `{head_sha, conclusion, created_at, event, run_number}` | `gh api` 实测 claw-graph + devclaw 两仓 |
| E5 | **tag 偏差实况(任务书预警实证)**:claw-graph tag `v0.10.0` deref → **fb3d041**(roadmap docs,release bump d36eace 之后)——Release published 05:52:36Z、workflow run 10(33948335086)head_sha=fb3d041;**devclaw tag `v9.8.0` deref → 90b0b38c = release commit(干净)**。适配器必须以 tag dereference 实测为准,不假设线性、不假设 tag=任何「已知 commit」 | `gh api` 实测两仓(2026-09-05) |
| E6 | **五角色闭环锚点全链(devclaw v9.8.0,plan D5 断言逐项核实)**:design `14ee8059`(21:15:49 +0800,detailed-design commit)→ release commit `90b0b38c`(23:43:59 +0800)→ workflow `33898593446`(created 17:04:19Z,success,head_sha=90b0b38c)→ Release v9.8.0(published 17:04:17Z,author=petercheng)。「Peter 01:02 批」无在野文件(approval 无 commit 产物)——fixture 以 plan 断言值标注 | devclaw 仓 git + `gh api`(2026-09-05) |
| E7 | **executor 权威规则 = devclaw registry 静态字段**:`SubStageRegistry.SUB_STAGE_DEFINITIONS` 25 项 id 序 = requirements…rsi-trigger(PLAN 3/CODE 5/BUILD 3/TEST 4/RELEASE 4/DEPLOY 2/OPERATE 2/OBSERVE 2/GOVERN 2),每项 `{id, stage, executor, nextSubStage…}`;**git-commit executor=friday**、**release-approval executor=peter**(L247 注:peter.allowedSubStages=["release-approval"])、**github-release/npm-publish executor=karen**(ADR-008 Releaser)、TEST 段 4 项 executor=test | devclaw `src/process/SubStageRegistry.ts` L26-383 |
| E8 | **v9.8.0 run mirror 无在野文件**:devclaw `.devclaw/pipeline-state.json` 现态 = v9.7.0 integrate run(`stages` 内嵌旧结构、无 executor——v9.8.0 起才镜像 executor);每 run 覆盖惯例延续 → golden fixture 必须内嵌副本(家族惯例,v0.10 F1/F2 同法) | devclaw `.devclaw/` 直读(2026-09-05) |
| E9 | 模型面:agent schema `{name, role?}`(additionalProperties:false);`assigned-to` task→agent(view: coordination);`has-capability` range 开放;NODE_TYPES = task/agent/artifact;Role-map persona 节点 attrs `{name, role}`(组合仓权威面) | `src/model.ts` L24/L89-96/L123-132 |
| E10 | 证据通道:audit `AuditEntry {seq, time, principal, action, entity, before?, after?}`(entity 形如 `node:pipeline:x` / `edge:a:b:pred`);`traceEvidence({node|edge}, {includeAudit, audit})` 现成(图无 audit 通道,须调用方注入);readAudit({entity}) 每实体可查 | `src/audit.ts` L19-21;`src/evidence.ts` L108-144 |
| E11 | **载体现状**:package.json **无 bin、无 engines**;运行时依赖唯一 `@sinclair/typebox ^0.34.52`(schema first 家族惯例现成);exports `.`/`./plugin`/`./pi`/`./sqlite`;dist gitignored;tarball 39 files | `package.json` 直读;v0.10 T5 dry-run |
| E12 | 跨仓 author 语义:GH Release author = **GitHub 账号**(petercheng,执行 publish 的 PAT 身份),≠ 业务角色(karen/Releaser)——两语义不可互判 mismatch;commit author 同理(git -c user.name="Peter Cheng" 惯例,author 无角色信息)→ 「谁做的」唯一权威 = ledger executor,commit/GH author 仅作呈现锚点 | `gh api` 实测 + 家族 git 惯例 |

## 1. 裁决

### D1 数据流——**bundle 主干 = 图聚合(executor 集/导入事实)+ 静态注册表(序与 stage)+ GH 适配器(外部锚点)+ raw mirror 旁证(可选)**

| 候选 | 方案 | 评 |
|---|---|---|
| A **图聚合 + registry + GH(选)** | bundle 输入 = `{store, pipelineId, audit?(注入), github?(适配器注入), raw?(可选旁证)}`。图扫自 `store.nodes()` 过滤 `pipeline:<id>:` 前缀 → 事件节点集;executor = 节点出边 `assigned-to` 端点 persona 反查(E9 双射:test≡edith);序/stage = 静态注册表(SUBSTAGE_STAGE/SUBSTAGE_ROLE/序 = devclaw v9.8.0 SubStageRegistry 25 项定义序快照,模块私有);GH = tag deref/release/workflow 实测;raw(mirror JSON 可选)存在 → parse 后逐事件旁证核对(completedAt/executor/status) | E2/E3 实锤:图缺时间/序/stage——「graph query 为主干拿全字段」的 plan 预设不成立,图能权威答「谁(executor)+ 何时导入(provenance/audit)+ 锚点(nodeId/auditSeq)」;「何时完成/在哪个 stage」须回 registry+raw。纯增量:store/gate/查询零改,零新 dep(fetch = node18+ 全局) |
| B 图只读 + 强制 raw 输入 | bundle 每字段回 mirror parse | raw 常态被覆盖(v0.10 E2/E8 实证)→ bundle 大部分字段缺,失去「图是唯一存活面」价值 |
| C 改 store 持久序/stage/时间 | executor-ledger 导入时给事件节点写序属性/边 | 需改模型(task schema additionalProperties:false → 新 attrs 槽 = E2/E9 破坏)+ 导入路径改造 + v0.10 golden 回归锁全动——v0.11 是消费版,Non-Goal 卡死 |

- **执行修正(plan D1 叙述 vs 实证,回执声明项)**:plan 预设「graph query(stages 链 + assigned-to + provenance/audit)为主干拿全 stages」——实证 E2/E3:executor-ledger 面上图后 **completedAt/事件序/stage 归属全部不可复得**(attrs 只 {name,status}、零链边、store 迭代序无承诺)。设计收敛:图侧答「谁做(assigned-to→persona)与何时导入(provenance.time/audit)」,序与 stage 由 **registry 快照**重组(devclaw SubStageRegistry v9.8.0 定义序——devclaw 主链持久该序,镜像 JSON 保序;与 v0.9「对象键序 = registry 静态序」哲学同源),completedAt 归 raw 旁证(缺 → 如实省,附录两时间语义分离呈现)。
- **registry 快照(v9.8.0,模块私有常量,头注 devclaw 源 + 快照日期)**:25 项 `{id → {stage, role?, order}}`;role 映射(EVIDENCE_ROLES 5 问):design={detailed-design}, implement={implementation}, accept={acceptance, testing}, approve={release-approval}, release={github-release, npm-publish}——余 18 项 role 无(事件照收,summary 不算)。fixture 锁 25 项与 devclaw 源码逐一 deep-equal?——fixture 只锁样例链与序;registry 源注 devclaw 90b0b38c。
- **github 接缝**:`GithubAnchors` 接口(注入化,测试零网络):
  ```ts
  interface GithubAnchors {
    getRelease(tag: string): Promise<ReleaseInfo | undefined>;      // 404 → undefined(确定态)
    getTagRef(tag: string): Promise<{ commitSha: string } | undefined>;
    getWorkflowRun(id: number): Promise<WorkflowRunInfo | undefined>;
  }
  ```
  默认实现 `githubHttpAnchors({owner, repo, token})` = 全局 fetch → `api.github.com`(REST,node18+ 零新 dep);网络错/5xx → 抛 `GithubUnavailableError`(调用方捕获 → 附录 adapter 状态 `unavailable`,相关锚点如实 missing);404 = 确定「不存在」≠ unavailable。repo/tag 参数:调用方传(`{owner:"opensourceclaw", repo:"claw-graph", releaseTag:"v9.8.0"}`)。

### D2 bundle schema——**TypeBox schema first;字段表每项标源;没源的诚实省**

```ts
// src/evidence_bundle.ts(草案;TypeBox Type.Object 同形,家族惯例)
export type CrossState = "ok" | "missing" | "mismatch";

export interface EvidenceBundle {
  schema: "claw-graph.evidence-bundle";   // 常量
  schemaVersion: 1;
  generatedAt: string;                    // ISO;opts.now 注入(确定性),默认 now
  contentHash: { alg: "sha256"; value: string };   // canonical JSON 自述(不含 hash 自身)
  target: { kind: "run"; pipelineId: string };
  repo?: { owner: string; name: string };
  releaseTag?: string;                    // 调用方要核对的发布锚(如 v9.8.0)
  summary: {                              // 五问五答(executor id + persona 名;缺 → 该问 "missing")
    design?:      { substage: string; executor: string; persona: string };
    implement?:   { substage: string; executor: string; persona: string };
    accept?:      { substage: string; executor: string; persona: string };
    approve?:     { substage: string; executor: string; persona: string };
    release?:     { substage: string; executor: string; persona: string };
  };
  events: EventEvidence[];                // registry 定义序
  release?: ReleaseEvidence;              // GH 实测块(bundle 级)
  github: { state: "ok" | "unavailable"; note?: string };
}
```

| 事件级字段 | 源 | 缺省行为 |
|---|---|---|
| `substage`(id)/`stage`/`role?` | registry 快照(E7) | 非注册名(异形节点)→ stage `"unknown"` + role 省 + 附录注(宽容) |
| `status?` | 图节点 attrs.status | 省 |
| `executor?` | 图 `assigned-to` 出边端点 persona → 反查 executor id(test→edith 双射,E9) | 无边 → 省(chain 面导入的 run 全体省——诚实,不跨面猜) |
| `completedAt?` | **raw mirror 旁证**(可选输入,parse 的 at) | **图无此字段(E2),raw 缺 → 省**;有 → 与图存在性核对(R2) |
| `graph { nodeId, importedAt, auditSeq? }` | traceEvidence(node)/audit.readAudit({entity}) 首条 add-node | audit 未注入 → auditSeq 省,importedAt = node.provenance.time |
| `anchors { commit?, workflowRun?, releaseTag?, releaseUrl? }` | GH 适配器(v0.11 仅 github-release/npm-publish 事件可锚)+ 调用方 raw 扩展位 | 缺 → missing |
| `cross: CrossState` | D3 规则表 | 表驱动 |

- **两时间语义分离(诚实设计)**:`completedAt`(devclaw 完成时刻,raw 权威)≠ `graph.importedAt`(导入时刻,图权威)——附录并排,不互替;审计师可见「事件何时发生(旁证)vs 何时入图(实证)」。
- **git-commit 事件 commit sha 不在 bundle 域**:devclaw v9.8.0 未记 commitRef(v0.10 L1b gap 实证)→ `anchors.commit` 对 git-commit 事件 = missing 如实(绝不从 tag deref 反推冒充);release.commitSha(tag deref 实测)是不同语义字段,别混。

### D3 crossCheck——**三态判定规则表(谁和谁比,敢报不一致)**

| 规则 | 图侧(权威面) | 对照源 | ok | missing | mismatch |
|---|---|---|---|---|---|
| R1 发布存在性 | github-release 事件 `status` | GH tag 存在性(404=确定无) | completed↔tag 在 / pending↔tag 无 | GH adapter unavailable(附录标注) | completed↔tag 无;pending↔tag 在;**图无 github-release 事件但 GH 有 tag**(该 run 声称未到发布段?异常)→ mismatch |
| R2 旁证执行人 | 图 assigned-to persona | raw mirror executor(旁证,可选) | persona↔executor 映射一致 | raw 缺(不判,非 mismatch——devclaw 记录缺 ≠ 不一致,任务书明示) | persona↔executor 值异(raw 说 karen,图说 jarvis) |
| R3 发布锚点呈现(非判) | — | GH deref 实测 | — | — | 不判:tag deref commitSha 只呈现(E5 偏差实况由此如实可见,不假设 tag=release bump commit) |

- **mismatch 永不改写**:输出标红(`!!! MISMATCH !!!` 文本形态,测试锁)+ 附录明细(规则号/两源值/源路径)。摘要行含三态计数。
- 五问缺 executor(chain 面/降级导入)→ 该问 `missing`,summary 明示「devclaw 未记录/未入图」——reviewer/approver/artifact 缺口不补齐不猜测(任务书诚实边界)。

### D4 渲染——**双层 markdown(机器面 JSON 无预算,人面 maxTokens)**

延续 `serializeEvidenceText` 哲学(`src/evidence.ts` L64-104:确定性行序 + chars/4 预算 + truncated 标志):

```
# Audit Evidence Package — <pipelineId>

## Executive Summary   (五问五答 + release 行 + 三态计数 + 生成信息)
| 五问 | 环节(substage) | executor | 完成(completedAt/importedAt) | 核对 |
| 谁设计 | detailed-design | jarvis (Jarvis) | ... | ok |
...

## Full Evidence Appendix  (逐事件:substage/stage/status/executor/completedAt/importedAt/nodeId/auditSeq/anchors/cross + MISMATCH 明细 + github adapter 状态 + audit seq 引用)
```

- 确定性:同输入同输出(opts.now 注入);md 文本可测试逐字节锁(golden)。
- 预算:渲染消费 schema(不摸源);markdown 走 maxTokens 截断(保持近层),JSON bundle 全量无预算(机器面)。

### D5 golden fixture——**devclaw v9.8.0 真实闭环(ok 链)+ GH 真实响应副本离线化 + 合成 mismatch 用例**

| # | fixture | 内容与源注 |
|---|---|---|
| F1 | `devclawRun980`(raw mirror,五角色链) | devclaw v9.8.0 闭环 run mirror 内嵌:`subStages {PLAN 3×friday, CODE 5×(detailed-design jarvis 21:15:49…), BUILD 3×jarvis, TEST 4×test, RELEASE {git-commit friday 23:43:59, release-approval peter 01:02(plan 断言值,无在野文件——头注), github-release karen 01:04, npm-publish karen}}`;头注源 = SubStageRegistry L26-383 + 真实锚点 commit 时间实证(2026-09-05),形态 = v0.10 F1 同法 |
| F2 | `githubResponses980`(真实响应副本) | 2026-09-05 `gh api` 实测内嵌 ×3:devclaw `git/ref/tags/v9.8.0`→90b0b38c、`releases/tags/v9.8.0`、`actions/runs/33898593446`;claw-graph 偏差副样例 `releases/tags/v0.10.0` + `git/ref/tags/v0.10.0`→fb3d041;头注抓取日期与端点,喂注入化 fake(GithubAnchors),测试零网络 |
| F3 | 合成 mismatch 用例 | F1 变体:F1 全链图(completed github-release)+ fake GH 404(查无该 tag)→ R1 mismatch——测试锁「敢报不一致」正负两态(pending+404 = ok 反向锁) |
| F4 | `clawGraphV0100` 偏差演示(可选,非门禁) | claw-graph v0.10.0 run mirror(合成,F2 真实响应配图)→ release.commitSha=fb3d041 如实呈现 + 附录注「tag deref ≠ release bump commit(d36eace)偏差实况,见 E5」——「演示即实证」的活展品 |

### D6 载体裁决——**v0.11 纯导出 API,CLI 不进本版**

| 候选 | 方案 | 评 |
|---|---|---|
| A **API 优先(选)** | `evidence_bundle.ts` + `github_anchors.ts` 纯库面,index umbrella 导出 | 任务书倾向 + E11 实证:无 bin/engines,零新 dep 承诺;合规集成方(银行/政务管道)自己组装,API 是产品面;测试/文档示例即「一条调用」演示(plan Goal 1「一条命令/一个 API」兼容) |
| B CLI 子命令(带 bin) | `bin/` 入口 + package.json bin 字段 | 演示性最好但非产品面;npm bin 义务(入口文件/argv 解析/退出码/help)+ 发布面(plugin 安装路径 npm link bin 交互);CLI 是演示道具,审计场景要的是可编程 API |
| C CLI 但零 bin(文档建议 npx tsx?) | 脚本壳 | tsx 是 devDep 非运行时 dep,`npx` 拉版本漂移;丑 |

- **插件面不动**:零新 agent 工具(7-tool 面维持);evidence API 是 library 面,devclaw/集成方进程调用——任务书约束照办。
- CLI 若客户场景未来要(v0.12+):再加 bin 薄壳(纯 node + fetch,仍零新 dep),本版不做。

## 2. Non-Goals(PLAN §2 延续 + 本版实证追加)

- ❌ 签名/公证/防篡改(完整性 = contentHash sha256 自述;密码学签名 future)
- ❌ GH→图自动回写(导入仍走既有 governed gate;GH 数据只读不落库)
- ❌ devclaw 侧新记录字段(reviewer/approver/artifact 缺口 = missing 如实呈现;D6 反馈闭环归 devclaw L2 迭代)
- ❌ 多 run 聚合/跨版本对比;server/daemon;CLI(载体裁决 D6)
- ❌ 改 store/gate/model(executor-ledger attrs/序补写是改模型+导入路径——v0.11 消费版不做,缺口记入反馈)
- ❌ reviewer/approver 独立字段、commitRef 反推、completedAt 从导入时间冒充(诚实边界硬约束)

## 3. Exports / 签名面

index umbrella 增量(零新子路径,零新 export 常量):

```ts
// src/evidence_bundle.ts(新)
export function collectPipelineEvidence(
  store: GraphStore,
  opts: { pipelineId: string; audit?: AuditStore; now?: string } & {
    repo?: { owner: string; name: string }; releaseTag?: string;
    github?: GithubAnchors; raw?: Record<string, unknown>;   // raw mirror 旁证
  }
): Promise<EvidenceBundle>;
// src/evidence_render.ts(新)
export function serializeEvidenceMarkdown(b: EvidenceBundle, opts?: { maxTokens?: number }): { text: string; truncated: boolean };
export function serializeEvidenceJson(b: EvidenceBundle): string;   // canonical 序(事件定义序,无 hash 自指)
// src/github_anchors.ts(新)
export type GithubAnchors = ...; export function githubHttpAnchors(conf: { owner; repo; token?: string }): GithubAnchors;
// types:EvidenceBundle/EventEvidence/ReleaseEvidence/CrossState/WorkflowRunInfo/ReleaseInfo/TagRefInfo
```

- registry 快照/EXECUTOR 逆查/EVIDENCE_ROLES:模块私有(源注 devclaw v9.8.0);bundle 输出携带 substage→stage→role 事实。
- `collectPipelineEvidence` async(GH 适配器);图侧聚合同步完成后 await github——签名 async。

## 4. 测试清单(T2-T6 随行,286+ 基线零红)

| 文件 | 覆盖 |
|---|---|
| tests/evidence-bundle.test.ts(新,T2/T4) | 图聚合(devclawRun980 导入图 → 19 事件 = PLAN 3+CODE 5+BUILD 3+TEST 4+RELEASE 4,registry 序 + persona 反查 test→edith 端点);E2/E3 诚实态(completedAt 缺省、事件序 = registry 非插入序);raw 旁证核对(R2);R1 三态矩阵(completed/pending × tag 在/无 × adapter unavailable);contentHash 确定性(同输入同输出、now 注入、hash 不含自身) |
| tests/evidence-render.test.ts(新,T5) | md 双层形态(五问表逐字段 + 附录 + MISMATCH 标记)逐字节锁(F1+F2 golden ok 链);maxTokens 截断;JSON canonical 序;mismatch 正负两态渲染(F3) |
| tests/github-anchors.test.ts(新,T3) | 注入 fake(F2 真实响应副本)解析字段;404→undefined(确定态)vs 5xx→GithubUnavailableError;deref commitSha 取 E5 实证值(fb3d041/90b0b38c);零网络(无 fetch 真调用) |
| tests/run-import-*.test.ts / role-map / gov-guard / plugin-smoke | 不动(286 基线锁保) |

## 5. 风险

| # | 风险 | 缓解 |
|---|---|---|
| 1 | GH 离线/无网 | adapter unavailable → 锚点 missing + 附录状态注;bundle 仍基于图生成(任务书降级态设计);fixture 全注入化,测试零网络 |
| 2 | devclaw 记录缺口(reviewer/approver/commitRef) | missing 如实 + R2 不判语义;反馈闭环文档(devclaw 记什么 bundle 才能答什么) |
| 3 | registry 快照漂移(devclaw 改 substage 集/序) | 快照头注 devclaw 90b0b38c + 日期;未知 substage 宽容(stage unknown + 附录注);升级 registry = 常量替换 + golden 更新 |
| 4 | 图序/stage 不可复得的「能力边界」被当缺陷 | D1 执行修正文档化 + 附录两时间语义分离——图侧诚实呈现「导入事实」,不假装有完成时刻 |
| 5 | 载体蔓延(CLI/服务/新 agent 工具) | D6 卡死;Non-Goal 卡死 |
| 6 | tag deref 偏差(v0.10 E5)被当 bug 修 | R3 呈现非判;偏差 = 如实报告内容(敢报不一致的公信力展品) |

## 6. 任务拆解(T2-T6,每 T 独立 commit + tests 随行)

| # | 任务 | 文件 | 验收要点 |
|---|---|---|---|
| T2 | 图侧证据聚合 + registry 快照 | src/evidence_bundle.ts 增量 + tests/evidence-bundle.test.ts | 图扫事件集(前缀过滤)按 registry 序输出;persona 反查 executor(test→edith);audit/provenance importedAt;devclawRun980 导入图查全链;缺 audit 注入降级 |
| T3 | GitHub 锚点适配器 | src/github_anchors.ts + tests/github-anchors.test.ts | 注入 fake(F2 真实响应)解析;404 vs 5xx 语义;零网络;E5 两 tag 实测值锁(fb3d041/90b0b38c) |
| T4 | bundle 组装 + crossCheck + contentHash | src/evidence_bundle.ts 增量 + tests/evidence-bundle.test.ts 增量 | R1/R2/R3 表驱动;三态用例(F3 mismatch 正负);canonical JSON + sha256 自述;确定性(now 注入) |
| T5 | 双层 markdown 渲染 + golden fixture | src/evidence_render.ts + tests/evidence-render.test.ts | F1+F2 ok 链逐字节锁(五问全对上真实锚点);F3 mismatch 标红渲染;maxTokens 截断 |
| T6 | version 0.11.0 四处 + CHANGELOG + notes + README 增量 | 版本四处 + CHANGELOG + docs/releases/release-notes-v0.11.0.md | 全绿(286+ 基线零红);notes 单 H1 compare v0.10.0...v0.11.0;dist 一致 + tarball dry-run;exports umbrella |

## 7. 版本正位与收尾

- v0.11.0 版本四处(T6 release commit 一次动):package.json + openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头(当前全 0.10.0)。
- exports 与 build 后 dist 一致核验(index umbrella + evidence_bundle/render/github_anchors 入包);tarball dry-run。
- 全量 vitest 全绿勿留红;HEAD 推进 main;design commit 先行(本文件)→ 投 inbox-design-review → 实现 T2–T6 每 T commit 独立,release bump 归 T6 commit。
- 回执须声明:D1 执行修正(图缺序/stage/completedAt 实证 → registry+raw 收敛,plan「graph query 拿全 stages」叙述修正)。

**定位注:v0.10 = L1 链收官(「谁做的序」技术闭环);v0.11 = 可信叙事产品化第一步——台下坐着银行合规审计师,敢报不一致是本包公信力所在。**
