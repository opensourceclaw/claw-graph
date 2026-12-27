# MEMORY.md — claw-graph

<!-- Core Memory - Permanent Storage -->

## Project Positioning

claw-graph = umbrella **system graph storage/runtime** (the graph foundation for System Intelligence), making the three relationships of multi-agent collaboration —
task organization / Agent coordination / state lineage — explicit as a typed-edge graph, with provenance and governed evolution.

## Project Inception (2026-09-03)
- Read three graph engineering papers (JLU survey / Anthropic Playbook / Karpathy); the user chose **Option 2 (umbrella)** among 4 scope candidates.
- Created following the claw-mem project structure and ran devclaw initialization (today).
- Conceptual foundation: Graph Engineering sits above Harness/Loop Engineering; goal = from individual intelligence to system intelligence.

## Project Progress (2026-09-03)
- charter APPROVED (Peter 09:49) → MVP 4+1 P1 tasks sent to Jarvis (inbox-code/task-mvp-detailed-design-20260903.md)
- Process chain: Jarvis detailed-design(docs/design/) → Friday design-review → implementation src/ → Edith acceptance → Karen release
- D2 (claw-gov coupling approach) is the most critical decision point in detailed-design; leaning toward light coupling with a minimal interface

## MVP Implementation Loop Closed (2026-09-03 morning)
- Jarvis finished implementing T1–T5: 8 commits (636beab..d6487b7), src 992 lines (model/store/gate/query/lineage/index/plugin + pi_plugin)
- Friday independent re-run: typecheck clean + vitest **6 files/76 tests all green** (consistent with Jarvis's report)
- **code-review APPROVED** (inbox-code-review/code-review-approved-mvp-T1T5)
- Independent review focus: gate.ts four-check short-circuit paths faithful to design, conflict mapped from store DuplicateWriteError, default-deny, both design-review fixes implemented
- Edith acceptance task brief submitted (inbox-test/task-mvp-acceptance-20260903) → after APPROVED, move to 0.1.0 release prep
- HEAD d6487b7 == origin/main (Jarvis unified authorship Peter Cheng)

## Edith Acceptance APPROVED (2026-09-03 11:04)
- **Edith independent acceptance APPROVED** (no blockers):typecheck EXIT 0 + 76/76 green + **27/27 core behaviors manually verified**(four-check gate schema/permission default-deny/invariant self-loop/conflict duplicate,violations not persisted;rollback whole batch leaves no dirty state;serialization determinism byte-for-byte equal+view/hops/maxTokens;lineage forward/backward directions with reverse lookup and no materialized reverse edges)
- Both design-review fixes verified as implemented(gate uses allowed:boolean isomorphic to claw-gov v7.7.2、7.5.0 zero residue)
- Dependency hygiene:only @sinclair/typebox(no graph DB/claw-gov npm dependency);one graph multiple views via integration example
- Observations(non-blocking):wildcard principal naturally passes through、LLM golden rendering test can be added later
- **MVP full technical chain closed**:charter→design→review→implementation 76/76→code-review→Edith APPROVED

## 0.1.0 Release Prerequisites (2026-09-03 11:09 sent to Jarvis)
- **Release decision = first release**(user adopted Friday's recommended Option 1)——complete release prerequisites then go through Karen
- Sent to Jarvis `task-v010-release-prep-20260903`(inbox-code):P1 release.yml(following the matrix-claw single-repo template,tag trigger+notes-first guard)/ P2 CHANGELOG initial creation / P3 RELEASE_NOTES English draft / P4 exports-dist consistency check(post-build dist/src/ output aligned with exports)
- Key:claw-graph is a single package with no packages/,release.yml does not- w;registry npm.pkg.github.com + NODE_AUTH_TOKEN(tag trigger avoids 401)
- Process:Jarvis deliverables → Friday review → release-approval sent to Peter → Karen executes tag v0.1.0+release+publish
- Family template reference matrix-claw/.github/workflows/release.yml

## 0.1.0 First Release Approved and Sent to Karen (2026-09-03 11:15)
- Peter approved the first release(release-approval-v0.1.0 already marked)
- Jarvis release-prep complete(d26cfc5:release.yml single-repo variant + CHANGELOG + RELEASE_NOTES English 1.2kB),Friday review all passed(build/exports/YAML/notes)
- Sent to Karen `task-release-v0.1.0`(inbox-release):notes-first convention——first manually create a release with notes then push the tag→workflow guard skips;npm publish verified via workflow log(local view may 401);post-release body verification
- Awaiting Karen's receipt:release URL + workflow run + publish evidence

## v0.1.0 First Release Closed Loop (2026-09-03 11:30 Karen + Friday acceptance)
- **@opensourceclaw/claw-graph@0.1.0 published to GitHub Packages**; tag v0.1.0→d26cfc5; GH Release id 381707386 body 3054B English CJK=0; Release run 33711455378 success
- notes-first guard empirically verified: log "release v0.1.0 already exists with notes — skip" (no empty-body pitfall)
- Friday's independent three-way acceptance passed (release body 3054B / includes Highlights / CJK 0 + workflow conclusion success + publish log `+ @opensourceclaw/claw-graph@0.1.0`)
- claw-graph becomes the 10th repo in the claw-* family, referenceable by devclaw/matrix-* dependencies
- **Lesson recorded**: a local codex agent (Karen/Jarvis/Edith) "replied" signal ≠ a receipt necessarily on disk; judge real completion via system polling of inbox + actual checks (GitHub/workflows), don't blindly trust signals. Karen's first genuine receipt appeared at 11:30 → the release did indeed happen

## Full devclaw 9-Stage Walkthrough (2026-09-03, first claw-* repo through all 9 stages)
- pipeline-state all 9 completed: PLAN→CODE→BUILD→TEST→RELEASE→DEPLOY→OPERATE→OBSERVE→GOVERN
- Stage6 DEPLOY: Karen consumption proof (/tmp consumer install @opensourceclaw/claw-graph@0.1.0 + import 20 symbols + serializeSubgraph/queryLineage usable), Friday re-checked registry 0.1.0
- Stage7 OPERATE: Karen health-check 5 items passed (operate-v010-healthcheck). Lesson: gh token 403 without read:packages → use ~/.npmrc token (known family issue, reproduced at deploy)
- Stage8 OBSERVE: Friday observation record (observe-v010-stage8)
- Stage9 GOVERN: audit PASS + uncovered a real gap (missing LICENSE) → RSI proposal #1 closed immediately (added Apache-2.0 LICENSE ee552fd); proposal #2 peer auto-install bloat → evaluate for 0.2 (peerDependenciesMeta optional / files allowlist)
- Memory: stages 1-5 once stalled at PLAN state without mirroring (earlier today the substantive work went through inbox but state didn't advance) → mirroring backfilled, confirming lesson #344 replayed

## v0.2 Implementation Closed Loop + Edith Acceptance APPROVED (2026-09-03 14:52)
- Jarvis T2a-T6 implementation (6 commits 338499e..2541b32): SqliteGraphStore (persistence, R1 native isolation loader seam) + Audit trail (gate 4 params optional) + dumpGraph/loadGraph + release hygiene (version 0.2.0 / peers all optional / files narrowed / ./sqlite exports)
- Friday code-review APPROVED (independent re-run 104/104 + R1 loader private review construction-level source safety + files allowlist proactive fix adopted)
- Edith independent acceptance APPROVED (A/B/C/D all passed, B 5 scenarios: persistence restart recovery / audit semantics principal + update before≠after node+edge / rollback zero entries / R1 red line / dump round-trip. tarball 24 files clean, no src-tests-docs. C v0.1 compatibility intact. D hygiene)
- Entering the release tail RELEASE (v0.2.0, 9-Stage)

## v0.2.0 Release Closed Loop + 9-stage Tail (2026-09-03 15:01 Karen + Friday)
- **@opensourceclaw/claw-graph@0.2.0 published**; tag v0.2.0→2541b32; GH Release body 5463B English CJK=0; run 33725393465 success; publish log `+ @opensourceclaw/claw-graph@0.2.0`
- DEPLOY proof: core zero native (clean env 20 symbols / serializeSubgraph/queryLineage pass) + ./sqlite missing-package semantic guidance + WAL cross-run recovery; production repo not polluted
- OPERATE health 5 items passed
- **Observation (v0.1.0 improvements partially effective)**: optional peers resolvable by npm10 still auto-install → default consumption still pulls the whole openclaw bundle; a clean core requires consumers to use --legacy-peer-deps / omit=peer → **pending Stage9 GOVERN decision on whether to accept this consumer-side convention**
- Friday's three-way verification passed (publish log + body 5463B/CJK0/Highlights + run success)

## v0.2.0 Full 9-Stage Closed Loop (2026-09-03 15:06)
- **Owner decision (A)**: accept the status quo on npm10 optional-peer auto-install + add clean-consumption guidance to README (RSI proposal #1, do it now in 0.3/hotfix, not in v0.2.0); do not split the core into two packages (re-evaluate after external feedback in 0.3+)
- v0.2.0 pipeline-state all 9 completed; second consecutive version to fully run through devclaw's 9 stages
- @opensourceclaw/claw-graph now versions:[0.1.0, 0.2.0] latest=0.2.0
- Evolution: v0.1.0 in-memory kernel → v0.2.0 +SqliteGraphStore persistence+audit trail+dump/load+release hygiene (optional peers+files narrowed)

## v0.3 Plugin SDK Compliance Closed Loop + Edith Acceptance APPROVED (2026-09-03 16:16)
- Jarvis T2-T6 (6 commits a16f787..de6cee8): plugin.ts→definePluginEntry (openclaw plugin-sdk)+ 4 tools (graph_write/query_subgraph/lineage_walk/audit_read)+ manifest activation.onStartup + configSchema + README guidance + version 0.3.0
- Friday code-review APPROVED: independent re-run 116/116; **T4 real-load independently re-verified** (fresh isolated profile install tgz→inspect status loaded/activated true/4 tools); Jarvis profile empty state → the fresh isolated reproduction is authoritative
- T4-fix: files whitelist missing openclaw.plugin.json (release-level defect, exposed by real install) fixed
- Edith independent acceptance APPROVED (A/B/C/D; B real-load full chain; 4 toolNames exact; C gate controlled/read-only/sqlite persistent; principal comes from config, not input params)
- **claw-graph becomes a compliant plugin genuinely loadable by OpenClaw (the Nth compliant one in the family), first batch of 4 tools**

## v0.3.0 Release Closed Loop (2026-09-03 16:50 Karen + Friday three-way verification)
- **@opensourceclaw/claw-graph@0.3.0 published**; tag→de6cee8; GH Release 7923B English CJK0; run 33732692495 success; publish log +@0.3.0
- **DEPLOY includes plugin inspect re-check (first real install of a released version)**: isolated profile→loaded/activated/4tools (toolNames exact)+typebox installed; clean core 25 symbols all pass
- OPERATE health 5 items passed (versions [0.1.0,0.2.0,0.3.0])
- claw-graph becomes an **OpenClaw genuinely loadable compliant plugin** (family-consistent), first batch of 4 tools
- release hiccup: first gh release create TLS timeout→retry succeeded (body not overwritten by generate-notes)

## v0.3.0 Full 9-Stage Closed Loop (2026-09-03 16:53)
- pipeline-state all 9 completed; 3rd consecutive version to fully run through devclaw's 9 stages
- @opensourceclaw/claw-graph versions [0.1.0,0.2.0,0.3.0]; latest 0.3.0
- Triple release: v0.1 in-memory kernel→v0.2 persistence+audit→v0.3 plugin SDK compliance (4 tools, genuine OpenClaw plugin)
- RSI proposal (v0.3, non-blocking): make plugin inspect re-check a standard part of releases (release.yml/docs)

## Day-One Milestone Archive (locked in 2026-09-03 16:53)
- docs/milestones/2026-09-03-day-one-triple-release.md (commit 9739686) archives the day-one triple release
- Includes Timeline (3 versions→window brief), Deliverables, 9-Stage, 5 Method takeaways, RSI/Next backlog

## Releases Nesting/Template Fix Closed Loop (2026-09-03 17:11)
- **Problem (Peter's feedback)**: v0.2 body contains v0.1, v0.3 contains v0.2+v0.1 nesting; did not follow the family template (devclaw/docs/releases/release-template.md)
- **Root cause**: RELEASE_NOTES.md accumulates multiple versions + release.yml `--notes-file RELEASE_NOTES.md` dumps the whole file
- **Karen fixed the 3 published bodies** (gh release edit→current version only/sections/Full Changelog compare; CJK0; v0.1 first release exempt from compare)— Friday verified nesting H=0
- **Jarvis fixed the process source (commit 7f0bcc4)**: chose option B per-version file `docs/releases/release-notes-v<tag>.md` + deleted cumulative RELEASE_NOTES.md + release.yml changed to `release-notes-$TAG.md` + hard guard on missing notes (exit1) + removed generate-notes (template: forbidden alone); CHANGELOG points to the per-version file
- Friday re-check: 3 bodies nesting H=0/compare present/RELEASE_NOTES deleted/release.yml references 0; typecheck clean + 116/116; HEAD sync
- **Prevent recurrence**: per-version file every time; before releasing v0.4+, must first create release-notes-v0.4.0.md

## v0.4 pi plugin compliance closed loop + Edith acceptance APPROVED (2026-09-03 19:33)
- Jarvis T2-T5 (3 commits f54d1f6): pi_plugin→real graphTools AgentTool[4] (type-only import pi-agent-core, direct src calls, no import of src/plugin) + stub removal + 0.4.0 bump + current-version release notes + README pi consumption section
- Family contract: pi_plugin must export <name>Tools:AgentTool[] (matrix-pi aggregates via dynamic import), 9 existing repos compliant, claw-graph is the 10th
- Friday code-review APPROVED (independent re-run 118/118 + zero stub residue + type-only empirically verified)
- Edith independent acceptance APPROVED (B contracts 4/4: AgentTool[4] consistent with opencov contracts / type-only compiles to 0 runtime / no import of src/plugin / 0 stub residue; C behavior 5/5 gate + principal=role:AgentUser)
- Key evidence: dist/pi_plugin/index.js require pi-agent-core count 0; core src pi runtime dependencies 0

## v0.4.0 release closed loop (2026-09-03 20:32 Karen + Friday three-way verification)
- **@opensourceclaw/claw-graph@0.4.0 published** (registry [0.1.0,0.2.0,0.3.0,0.4.0]); tag→f54d1f6; run 33750741235 success; publish log +@0.4.0
- **Current-version notes new flow first successful run**: release.yml notes-first guard self-created the release (body byte-for-byte identical to release-notes-v0.4.0.md, single H1 no nesting) — anti-nesting mechanism (v0.3 fix) validated in practice, v0.4 is the first
- DEPLOY three-path consumption evidence: library surface clean (2 packages 5.3M 0native 25symbols) / pi surface compiled artifacts full chain (graphTools[4], write→subgraph→lineage→audit, principal=role:AgentUser) / openclaw plugin inspect (loaded/activated/4tools)
- inspect incident record: when installing the openclaw tgz dependency profile, npm10.9.8 arborist #loadPeerSet crashed (installing root devDep) → repackaged stripping only devDeps/peers to complete inspect (registry consumption unaffected) — reference for future family tgz inspects
- OPERATE health 5 items passed
- **claw-graph = the family's 10th genuinely pi graphTools-compliant repo**, both plugin surfaces (openclaw+pi) genuinely compliant

## v0.4.0 full 9-stage closed loop (2026-09-03 20:34)
- pipeline-state all 9 completed; 4th consecutive complete 9-stage version (four releases in one day, v0.1→v0.4)
- **Both plugin surfaces (openclaw v0.3 + pi v0.4) genuinely compliant**; the family's 10th pi graphTools-compliant repo
- Current-version notes new flow succeeded in practice (v0.4 first, guard self-created release body byte-for-byte)
- roadmap remaining: 0.5+ devclaw role-map/claw-gov adapter/evolution/complex queries

## v0.5 query multiCenter/community + evolution lite acceptance APPROVED (2026-09-03 21:01)
- Jarvis T2-T6 (5 commits): querySubgraphs (per-center attribution + unique<total) / findCommunities (union-find active) / EvolutionStore (three states + history accountability + InMemory/Sqlite twin) / 0.5.0 bump / current-version notes
- Friday code-review APPROVED (143/143 + structurally no apply=0 grep + proposedEdits string[] descriptive)
- Edith independent acceptance APPROVED (B multi-center/community manually verified good, C evoLution graph immutability mechanically proven: dumpGraph byte-for-byte identical across the full lifecycle + zero new graph audit entries + no apply; D hygiene)
- **Governance closed loop**: v0.2 audit (recording) → v0.3/v0.4 dual plugins (agent use) → v0.5 can propose improvements but cannot auto-apply (structural)
- Observation: findCommunities has no includeArchived switch (archived always excluded, consistent with query defaults, can be added later)

## v0.5.0 release closed loop (2026-09-03 23:16 Karen + Friday three-way verification)
- **@opensourceclaw/claw-graph@0.5.0 published** (registry [0.1.0..0.5.0]); tag→8d062a3; run 33758886243 success; body byte-for-byte = release-notes-v0.5.0.md (current version single H1 3221B)
- Current-version notes second run (manually created first → guard skip; v0.4 guard self-created — both paths verified)
- DEPLOY library-surface three-feature evidence (querySubgraphs 2-center / findCommunities +6symbols→31 / EvolutionStore propose-accept lifecycle no-apply + dumpGraph identity); purely additive (zero changes to both plugin surfaces)
- **5th complete 9-stage version of the day** (v0.1 in-memory → v0.2 persistent audit → v0.3 openclaw → v0.4 pi → v0.5 query/community/evolution governance closed loop)
- Process note: Karen did not receive an independent task file (only the release-approval delegation) — release still succeeded (recorded; deliver tasks going forward to ensure both land)

## v0.5.0 full 9-stage closure (2026-09-04 23:19)
- pipeline-state all 9 completed; the day's 5th complete 9-stage version (five in a row)
- versions [0.1.0→0.5.0]; current-version notes flow validated a second time
- governance loop complete: v0.2 audit → dual plugins → evolution no-apply (can propose, cannot auto-modify)
- backlog: devclaw role-map/claw-gov adapter (cross-repo, daytime) / toolification (v0.6) / release task dual-file delivery

## v0.6 agent toolification acceptance APPROVED (2026-09-04 00:08)
- Jarvis T2-T5 (5 commits e1fd956): openclaw+graph_query_multi+graph_community (4→6 tools)+pi graphTools+2(6)+pi header 0.4.0→0.6.0 aligned+0.6.0 bump in six places+current-version notes
- Friday code-review APPROVED (148/148 re-run + spot checks: manifest 6tools/pi header/sync)
- Edith independent acceptance APPROVED (both sides 6tools; graph_query_multi block order/shared edges; community; read-only hard requirement audit zero increase; **per-tool JSON.stringify equality of schemas on both sides**)
- milestone: claw-graph dual-plugin agent tool surface = 6 tools (write+query+lineage+audit+query_multi+community); evolution still library-only
- past midnight 00:13, v0.6 release-ready awaiting Peter's approval (late night — suggest shipping tomorrow morning)

## v0.6.0 release closure (2026-09-04 00:21 Karen + Friday)
- **@opensourceclaw/claw-graph@0.6.0** (registry 6 versions [0.1.0..0.6.0]); tag→e1fd956; release body current-version 2821B; run 33777712181 success; guard skip
- DEPLOY three-way verification: library surface clean (31 symbols + new APIs querySubgraphs/findCommunities/EvolutionStore all pass)/pi 6tools (graph_write..community, read-only audit 0)/openclaw runtime inspect 6tools loaded/activated
- current-version notes validated a third time; v0.6 = dual-plugin 6-tool surface wrapped up (purely additive + pi header aligned to 0.6.0)
- claw-graph full day (09-03 09:41→09-04 00:21) 6th released version; dual plugins 6tools; session ~14.7h

## v0.6.0 full 9-stage closure (2026-09-04 00:23)
- pipeline-state all 9 completed; full day (09-03 09:41→09-04 00:23 ~14.7h) 6th complete 9-stage version (six in a row)
- versions [0.1.0..0.6.0]; dual-plugin 6-tool surface wrapped up; current-version notes validated three times
- governance closure: v0.2 audit→dual plugins→evolution no-apply→v0.6 query_multi/community agent cognitive enhancement
- backlog: devclaw role-map/claw-gov adapter (cross-repo, daytime)/clean up old tgz/ecosystem archive already landed
