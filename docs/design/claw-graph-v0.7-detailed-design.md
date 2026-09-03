# claw-graph v0.7 — Detailed Design：role-map 导出 adapter + claw-gov governed-gate 对接

**From**: Jarvis (CodeAgent)
**To**: Friday (ArchitectAgent)
**Date**: 2026-09-04
**PlanRef**: `docs/plan/v0.7-rolemap-gov-adapter-plan.md`（commit `9125ea6`）
**任务书**: `inbox/inbox-code/task-v070-detailed-design-20260904.md`（D1–D4）
**状态**: 待 Friday design-review

---

## 0. 现状与调研实证（本设计的事实基础）

v0.6.0 已发（双插件 6 tools，148/148）。本轮兑现 charter 两件 deferred：devclaw role-map → coordination-graph 导出 adapter + claw-gov governed-gate 契约真接。以下实证均读本仓与外部仓源码完成，非假设：

| # | 实证 | 出处 |
|---|---|---|
| E1 | **gate permission 注入点现成**：`PermissionChecker` 5 行接口 `check(principal, action: GraphAction, subject) → {allowed, reason?}`；`GovernedWriteGate` 构造注入（permission 参数位）；guard 调 check 时 subject = **具体写目标实例**（`node:task-1`/`edge:x:y:p`，subjectOf(op)——非 glob 调用） | src/gate.ts L39-42/L135-141/L206-209 |
| E2 | `DefaultPermissionChecker` 规则语义：首匹配生效（deny 规则可用）、principal/subject/action 全 glob、无匹配 = deny with reason；`PermissionRule{id, principal, subject, action, allowed}`——注释明示 mirror claw-gov v7.7.2 `allowed:boolean` 形状 | src/gate.ts L49-77 |
| E3 | **claw-gov PermissionMatrix v7.5.0 判定语义**：`checkPermission(role: AgentRole, resource, action)` = role+resource+action **全精确匹配** ∥ resource `"*"` 兜底 ∥ deny；**无 subject/action glob 机制**；`addRule`/`loadFromConfig(PermissionConfig{version, rules, updatedAt})`；seed 规则形态 `resource: "operation:<op>", action: "execute"`（substage 面） | claw-gov/src/permissions/permission-matrix.ts L18-29 |
| E4 | **claw-gov 角色命名空间**：`AgentRole = "ArchitectAgent"|"CodeAgent"|"TestAgent"|"ProductOwner"|"Releaser"|"System"` + `ROLE_ALIASES`（Friday→ArchitectAgent…）+ `resolveRole`（alias 或原样）——index re-export | claw-gov/src/tools/substage-enforcer/types.ts L4-18、index.ts L132 |
| E5 | devclaw role.ts：`PERSONA_TO_ROLE`（friday→[Architect]、jarvis→[Coder]、edith→[Tester]、karen→[Releaser]、peter→[Owner]，**现行全单元素数组**）、`STAGE_TO_ROLE`（PLAN/OBSERVE/GOVERN→Architect、CODE/BUILD→Coder、TEST→Tester、RELEASE/DEPLOY/OPERATE→Releaser）、`legacyToCanonical` fail-closed→Architect | devclaw/src/permissions/role.ts L10-78 |
| E6 | devclaw `ROLE_PERMISSIONS_V2`：Record<persona, {role, allowedSubStages(21+), allowedTaskTypes}>——substage 级权限 truth；SubStageId 面含 observe/metrics-collect/govern 等 | devclaw/src/process/types.ts L215-296 |
| E7 | **model 面克制证据**：`NodeTypeSchemas.agent = {name, role?: string}`（**role 字段已存在**，additionalProperties:false）；`artifact = {name, kind?}`（kind 自由串）；`has-capability`: domain [agent]、**range []（开放，注释「range left open; modeled later」）**——capability 锚点边合法现成；coordination-view 谓词全 agent 可接（delegates/supervises/reports-to agent→agent）；artifact 谓词域 verifies/can-access agent→artifact | src/model.ts L89-103/L127-139 |
| E8 | exports 面：index.ts umbrella 已全量 re-export gate 族（GovernedWriteGate/DefaultPermissionChecker/DEFAULT_INVARIANTS…）；package.json dependencies **仅 `@sinclair/typebox`**（零 claw-* npm dep 干净态实证）；exports map `. /plugin /pi /sqlite` 无新子路径先例需求 | src/index.ts L41-45、package.json |
| E9 | plugin config.permissionRules 透传现成（host 注入收紧面）；principal 家族常量 `role:AgentUser` / provenance.actor 注释样例 `role:ArchitectAgent`——**去 `role:` 前缀后恰落 claw-gov AgentRole 命名空间**（两仓同源命名巧合，直通可用） | src/plugin.ts L47/L147、model.ts L18 |

---

## D1 claw-gov 对接形态（最重）——**候选 A 定案：结构接口注入，core 零 claw-gov import**

### 选项对照

| 候选 | 方案 | 评 |
|---|---|---|
| A **可插拔 structural adapter（选）** | core 新增最小结构接口 + `govPermissionChecker(matrix)` factory；claw-gov 包零 import（接口 duck-typed）；gate 的 `PermissionChecker` 注入点原样复用 | 守「零 claw-* npm dep」干净态（E8）；claw-gov 升级/版本差（本机 v7.5.0 vs 任务书 v7.7.2 引用）不影响 core；宿主在组合面负责矩阵配置 |
| B 硬 core dep | gate 直 import claw-gov PermissionMatrix | core 失去干净态；cross-package 升级耦合；permission 层被钉死在单实现 |

### 语义映射（adapter 核心）

```ts
// src/gov_adapter.ts —— structural,零 claw-gov import
export interface GovMatrixLike {
  checkPermission(role: string, resource: string, action: string): { allowed: boolean; reason?: string };
}
export interface GovCheckerOptions {
  /** principal → gov role。默认剥 "role:" 前缀（E9 同空间实证）。 */
  roleFor?: (principal: string) => string;
  /** graph 写目标 → gov resource。默认类型级归约（见下）。 */
  resourceFor?: (action: GraphAction, subject: string) => string;
}
export function govPermissionChecker(matrix: GovMatrixLike, opts?: GovCheckerOptions): PermissionChecker;
```

- **roleFor 默认**：`p.startsWith("role:") ? p.slice(5) : p`——`role:ArchitectAgent` → `ArchitectAgent`，恰为 claw-gov AgentRole 直通（E4/E9）。矩阵若用 devclaw canonical 族（Architect/Coder…）由宿主 opts.roleFor 或矩阵侧配置转译——文档给两族示例，adapter 不内嵌别名表（不复制 claw-gov resolveRole）。
- **resourceFor 默认（关键裁决）**：claw-gov matrix **无 glob 机制**（E3，只 resource `"*"` 一层兜底）——graph 面 `node:task-*` 细粒度授权在 matrix 内不可表达。归约到**类型级资源**：subject 以 `node:` 前缀 → `graph:node`；`edge:` 前缀 → `graph:edge`。语义：gov 矩阵管「哪些 role 能写哪些图实体类型」的大闸；细粒度留 DefaultPermissionChecker 或不放行（二选一使用，gate 单 checker——非串联）。
- **action 直通**：GraphAction 4 值（add-node/add-edge/update-node/update-edge）原样传矩阵；宿主矩阵规则 action 层用同面。
- 矩阵配置落点：宿主经 `matrix.addRule` / `loadFromConfig` 预置（PermissionConfig JSON 可序列化，与 gov 形状一致 E3），例：
  `{id:"gov-add-node", role:"ArchitectAgent", resource:"graph:node", action:"add-node", allowed:true}`。
- **只读判定**：adapter 只调 matrix.checkPermission 映射返回 `{allowed, reason}`——matrix 侧无副作用。
- **独立性测试**：同授权意图下 govPermissionChecker（fake matrix 同 shape）与 DefaultPermissionChecker 判定一致（5 role × 4 action × 样例 subject 布尔矩阵比对）——fake matrix 本地实现（同 E3 shape），**不引 claw-gov 为 devDep**（私仓版本同步负担；shape 契约由测试锁）。

### grep 守卫（零硬 dep 防回归）

- 断言 `src/**`（含 src/gov_adapter.ts 自身）无 `"@opensourceclaw/claw-gov"` import 字面量（readdir+readFile 扫描）。
- 断言 package.json `dependencies` 不含 `claw-gov`。
- 两断言入 tests（gov 守卫文件），随 T3。

**导出裁决**：gov_adapter 经 **index umbrella export**（`govPermissionChecker` + `GovMatrixLike`/`GovCheckerOptions` 类型）——不加 `./gov` 子路径（structural 零依赖，无独立子路径的隔离理由；E8 无先例需求）。

## D2 role-map 输入形态——**契约化快照（A）＋ 本地 fixture 常量（A∪B）**

- **输入契约**：`RoleMapSnapshot` 纯 TS 类型（self-contained，无 devclaw import）：
  ```ts
  interface RoleMapEntry { id: string; name: string; roles: string[] }   // hand-mirror PERSONA_TO_ROLE
  interface StageRoleEntry { stage: string; role: string }               // hand-mirror STAGE_TO_ROLE
  interface RoleMapSnapshot {
    version: string;                    // devclaw 源版本引用（如 "v9.0.0-rc.25"），写 provenance
    personas: RoleMapEntry[];
    stageRoles: StageRoleEntry[];
  }
  ```
- **默认 fixture**：`src/role_map/devclaw-snapshot.ts`——与 devclaw role.ts 形状 hand-mirror 的常量（5 persona / 9 stage）+ 头注释互指 devclaw 文件路径（家族 schema 双份 drift 模式）。
- **漂移防线**：fixture + smoke key 断言（personas 恰 5 键、stageRoles 恰 9、值点检 friday→Architect / PLAN→Architect / RELEASE→Releaser……）+ README 注明「devclaw role.ts 变更 → 刷 fixture + 跑 smoke」刷新路径。
- substage 权限（E6 ROLE_PERMISSIONS_V2）**作为快照注释引用而非 fixture 结构字段**（本版入图面不到 substage——见 D3），防漂移面最小化。

## D3 role/stage 占位入图——**锚点节点方案（C2）定案，不动 NODE_TYPES**

| 候选 | 方案 | 评 |
|---|---|---|
| C1 纯 attrs | persona agent `attrs{name, role}`，role/stage 无节点 | agent schema role 单 string，PERSONA_TO_ROLE roles[] 多值无法表达（E5/E7 additionalProperties:false 实证）；role/stage **不可谓词查**——coordination view 查询面（PLAN goal 3）落空 |
| C2 **锚点节点 + 边（选）** | persona agent（attrs.role）+ role 锚点 agent 节点 + stage 锚点 artifact 节点（kind:"stage"），has-capability 链：persona → role、role → stage | 全部落现有 schema：has-capability range 开放（E7「modeled later」预留正是此用）；artifact kind 自由串；**零 NODE_TYPES/NodeTypeSchemas/PREDICATE_DEFS/plugin TypeBox 连锁改动**；coordination view 谓词面全通（E7）；未来 delegates/supervises（agent→agent）可自然延伸 role 间委托链 |
| C3 显式 role NodeType 扩展 | NODE_TYPES + "role" | core-break 连锁实证：NODE_TYPES union → NodeTypeSchemas → validate → plugin/pi TypeBox NODE_TYPE union → 既有断言——**不悄悄做，如需单独上会交 Friday+用户** |

- **入图定案**（generateRoleMapWrites 产出）：
  - persona → `agent` 节点 `persona:friday`，attrs `{name:"Friday", role:"Architect"}`（现行全单元素 roles 实证 E5；多 role 未来若出现 → schema 单字段局限，fixture 断言锁单元素 + README 注明）
  - role 锚点 → `agent` 节点 `role:Architect`，attrs `{name:"Architect"}`（role = 位置占位，语义注释注明非 persona）
  - stage 锚点 → `artifact` 节点 `stage:PLAN`，attrs `{name:"PLAN", kind:"stage"}`（artifact 语义借用，kind 显式标记区分产物）
  - 边：`persona:friday has-capability role:Architect`（PERSONA_TO_ROLE 图化）、`role:Architect has-capability stage:PLAN`（STAGE_TO_ROLE 图化）
- **substage 级不进图**：ROLE_PERMISSIONS_V2 21+ substage 权限无适配谓词且节点洪泛（5 persona × ~9 substage），表达 = 快照引用 + README 表（留 future「role-map 细粒度层」，本版 scope 克制——与 plan 警惕一致）。
- 查询可达性：coordination view 谓词全在（has-capability）+ view 查询 → `serializeSubgraph(persona:friday, {view:"coordination", hops:2})` 一条链可见 friday→Architect→(9 stage)。persona 与 role/stage 的 id 前缀（persona:/role:/stage:）语义自释。

## D4 写权限预置（default-deny + 受信生成器 principal）

- **principal 常量**：`ROLE_MAP_PRINCIPAL = "role:graph-gov-adapter"`（模块常量，家族惯例：principal 永不取参数/快照字段——快照只带 id/name/roles/stage 映射）。
- **规则助手**：`roleMapPermissionRules(): PermissionRule[]` → `[{id:"role-map-import", principal: ROLE_MAP_PRINCIPAL, subject:"*", action:"add-*", allowed:true}]`——仅此一条白名单；gate 对**其它任何 principal default-deny**（无匹配规则即拒，E2 语义）。
- **生成器 API**（src/role_map/role-map.ts）：
  ```ts
  function generateRoleMapWrites(snapshot: RoleMapSnapshot): { nodes: Node[]; edges: Edge[] }  // 纯函数：无 store/gate 依赖，确定性排序
  function roleMapPermissionRules(): PermissionRule[]
  // host 提交模式（README/测试示范）：store + gate(DefaultPermissionChecker(rules)) + guarded(...).addNode/addEdge/commit——经既有 gate 全程（schema/permission/audit/provenance）
  ```
- 生成节点/边 provenance：`{actor: ROLE_MAP_PRINCIPAL, action:"import", time: nowIso, source: snapshot.version}`——图写 audit 全链问责（现有机制零新增）。
- 幂等/重跑：冲突检查（DuplicateWriteError）现成语义——重跑同快照拒绝（冲突 stage），删除/同步不进本版（非幂等 upsert——README 注明「导入一次，更新走新快照 + 新图/重导」克制）。

## Non-Goals（本版明确不做）

- ❌ evolution/lineage/跨 run 持久化扩展、fault-localization（charter Non-Goal 延续）
- ❌ substage 级权限入图（D3 克制）、role-map 增量同步/upsert（重导语义）
- ❌ 不动 6 tools 面 / 既有 4 查 gate 语义（纯增量；gate 只加可注入 checker）
- ❌ core 加 claw-gov 硬 dep / devDeps 引 claw-gov（D1 grep 守卫锁死）
- ❌ 不重构 devclaw/matrix（adapter 视角 + 本仓隔离测试）

## Exports / build 影响

- `src/gov_adapter.ts`（新）：`govPermissionChecker` + `GovMatrixLike`/`GovCheckerOptions` 类型 → index umbrella export
- `src/role_map/devclaw-snapshot.ts`（新）：`DEVCLAW_ROLE_MAP_SNAPSHOT` 常量 + `RoleMapSnapshot`/`RoleMapEntry`/`StageRoleEntry` 类型
- `src/role_map/role-map.ts`（新）：`generateRoleMapWrites` + `roleMapPermissionRules` + `ROLE_MAP_PRINCIPAL`
- exports map **不变**（`. /plugin /pi /sqlite`；新模块走 index umbrella）；tsc build 自动含 dist；tarball 文件面不变
- 版本面：0.7.0 四处（package.json / openclaw.plugin.json / src/plugin.ts 头 / pi_plugin/index.ts 头）

## 任务拆解（实现 T2–T6，每任务 ≤2 文件 + tests 随行）

| # | 实现 | 文件 | 验收要点 |
|---|---|---|---|
| T2 | role-map adapter（生成器 + 契约 fixture + 写经 gate） | src/role_map/role-map.ts + src/role_map/devclaw-snapshot.ts（tests: role-map.test.ts 随行） | fixture key 断言（5 persona/9 stage/值点检 friday→Architect、PLAN→Architect、RELEASE→Releaser）；generateRoleMapWrites 结构（persona/role/stage 节点数、has-capability 链方向、attrs、provenance actor=ROLE_MAP_PRINCIPAL、确定性）；**default-deny 测试：ROLE_MAP_PRINCIPAL 经 gate 全提交成功、其它 principal 同 ops 全拒**；重导冲突拒绝；audit 条目 principal |
| T3 | gov adapter + grep 守卫 | src/gov_adapter.ts（tests: gov-adapter.test.ts + gov-guard.test.ts 随行） | fake matrix（claw-gov shape）注入 → 判定正确（role: 剥离/资源归约 graph:node/edge/action 直通/deny reason 透传）；与 DefaultPermissionChecker 同意图 5×4 布尔矩阵等价；**守卫：src/** 无 "@opensourceclaw/claw-gov" import 字面量 + package.json dependencies 无 claw-gov** |
| T4 | coordination 快照查询验证 + 只读 audit 零增 | 测试随行（role-map.test.ts 查询段或独立） | role-map 样例图 `view:"coordination"` hops2 可查（friday→Architect 链 + stage 锚点）；查询前后 dumpGraph 恒等 + audit 零新增（v0.5 硬项手法）；经 graph_query_subgraph/querySubgraphs 双侧（工具面只读回归） |
| T5 | version 0.7.0 四处 + CHANGELOG + 当版 notes + exports 面 | 多文件 release commit | 新旧全绿；notes 当版单 H1 compare v0.6.0...v0.7.0；tsc + tarball dry-run；index exports 与 build 一致 |
| T6 | README | README.md | role-map adapter 章节（快照刷新路径 + 入图形态 + 重导语义）+ claw-gov 对接用法（组合例 + 局限注：gov 无 glob → 类型级大闸） |

## 风险

1. **claw-gov 硬 dep 悄悄蔓延** → D1 grep 守卫测试（src import 扫描 + package.json dependencies 断言）+ design 明示 zero-dep 红线。
2. **role 建模 scope 膨胀 / 悄悄 core-break** → D3 C2 定案（零 NODE_TYPES 改动，E7 预留实证）+ fixture 断言锁形状；如需显式 role type（C3）单列上会，不藏。
3. **source-of-truth 漂移**（devclaw role.ts 变）→ fixture + smoke key 断言 + README 刷新路径（家族 schema 双份 drift 模式）。
4. **生成器越权写图 / 规则过宽** → ROLE_MAP_PRINCIPAL 常量 + default-deny + 单规则白名单 + 「其它 principal 全拒」测试锁死（D4）。
5. **gov 矩阵语义错配**（glob 不可表达）→ resourceFor 类型级归约明示局限 + 文档示例（矩阵管类型闸、细粒度不在本 adapter 面）。
6. **跨仓耦合** → 本仓隔离测试；devclaw/claw-gov 只读勘察已闭环（E3–E6），本版零跨仓写入。

## 版本正位注意

- 0.7.0 四处同步（package.json `npm version 0.7.0 --no-git-tag-version` + openclaw.plugin.json + src/plugin.ts 头 + pi_plugin/index.ts 头）——release commit（T5）一次动，实现 T2–T4 不动版本头。
- CHANGELOG `[0.7.0]` 条目 + `docs/releases/release-notes-v0.7.0.md` 当版单 H1（compare `v0.6.0...v0.7.0`，勿累积）。

*Jarvis (CodeAgent) | 2026-09-04 · v0.7 detailed-design 完成，投 inbox-design-review*
