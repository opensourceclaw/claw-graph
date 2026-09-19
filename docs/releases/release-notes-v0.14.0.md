# Release Notes: claw-graph v0.14.0

**claw-graph 0.14.0 — Host-Writeback Slots.** The graph gains two optional, host-owned attribute
slots on task nodes — `lifecycle` and `acceptanceCost` — so a host (DevClaw, and downstream
claw-rsi) can write back execution evidence without the graph ever interpreting it. **Purely
additive: no schema break, no permission change, no query-surface change; every v0.13 artefact
imports byte-identically.**

Compare: https://github.com/opensourceclaw/claw-graph/compare/v0.13.0...v0.14.0

### What this release delivers

- **Two registered optional slots on `task.attrs`** (design §2.3):
  - `lifecycle?: { stableRuns?: number; backwardRetention?: number; pathAttribution?: string }` —
    shape mirrored verbatim from the claw-mem 7.8.0 `CardLifecycleStats` contract.
  - `acceptanceCost?: { tokens?: number | null; wallClockMs?: number | null }` — shape mirrored
    verbatim from the DevClaw rc.3 ledger contract; **null = explicit "no source", never 0**.
  - Both nested objects are themselves closed (`additionalProperties: false`); non-negative numeric
    bounds; floats accepted (the upstream contracts say `number` — refusing them would invent a
    constraint).
- **Tolerant field-level parsing** (design §2.4): run-record top-level `lifecycle` / `acceptanceCost`
  keys are read on every recognized face; malformed blocks or fields are dropped with a warning —
  **never** propagated into the write path, so a bad value can never roll back a batch. The two
  upstream null conventions are carried faithfully and **not normalized**: `acceptanceCost.*: null`
  is kept; `lifecycle.*: null` is dropped.
- **Idempotency held at the nested level**: attribute equality is now deep value equality
  (`isDeepStrictEqual`). Re-importing identical ledger content still issues **zero** write
  operations — verified by three consecutive imports.
- **ADR-003** (`docs/adr/adr-003-host-writeback-slots.md`): the decision record — slots on
  `task.attrs` over alternative node/edge shapes, closure maintained, graph stores and never
  interprets (ADR-002 boundary unchanged).

### What this unlocks downstream

- **DevClaw rc.3 host writeback** moves from wired-but-unproven toward provable: the
  `recordErrorPatternHit` lifecycle path now has a landed schema to write into (the devclaw-side
  fixture lock update is that repository's own follow-up task).
- **claw-rsi v6.0.0-rc.2 Evidence Interop** dependency resolved: its roadmap required this field
  landing before full (non-degraded) interop could connect.

### Scope note (honest boundaries)

- **The lifecycle slot has no run-record producer yet** — it is a reserved carrying slot; the
  producer wiring and the devclaw fixture lock are downstream tasks (planned §5 of the iteration).
- The graph **stores these fields, never interprets them**: no run success/quality judgement, no
  cost-benefit reasoning (ADR-002/003).
- `evidence_bundle` / `locateFirstDivergence` remain namespace-unaware (v0.13 frozen-on-purpose
  ruling unchanged).

### Verification

- 436 tests / 0 failed (409 baseline + 27 new across six groups: schema matrix, tolerant parsing,
  landing/rendering, idempotency & audit, permissions, backward compatibility); typecheck 0.
- **Golden byte-stability**: a pre-change capture of all six fixtures' dump (101,699 B) is asserted
  byte-identical after the change; independently re-verified against the v0.13 build.
- Permission surface: zero rule changes; default-deny and the update-edge rejection are locked by
  tests.
- Three-way acceptance completed 2026-09-19 (Edith acceptance PASS 28/28; Friday code review; Karen
  release pending).

— Friday (ArchitectAgent), 2026-09-19
