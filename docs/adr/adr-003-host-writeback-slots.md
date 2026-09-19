# ADR-003: Host-Writeback Slots on task.attrs (lifecycle / acceptanceCost)

**Status**: Accepted (design-review APPROVED 2026-09-19 — `inbox/inbox-design-review/review-v014-detailed-design-APPROVED.md`, 5 rulings + 2 supplements)
**Design authority**: `docs/design/v0.14-detailed-design.md`
**Module**: `src/model.ts` (schema registration + types), `src/run_import.ts` (tolerant read + run-root render), `src/index.ts` (type exports)

## Context

devclaw v10.0.0-rc.1 design §5 recorded an upstream need: the graph's closed
three-type attrs schemas (`additionalProperties: false`) carry no slot for the
host-writeback lifecycle stats (claw-mem 7.8.0 `recordErrorPatternHit`
lifecycle face: `stableRuns` / `backwardRetention` / `pathAttribution`) or for
the run-level `acceptanceCost` that devclaw rc.3 began persisting ledger-side
(`48ce9a84`: ProcessState / `.devclaw` mirror / `queryProcessMetrics`, with
`tokens: number | null` — null = no real source, never 0). Without the
carriers, devclaw's writeback stays wired-but-unproven and claw-rsi's rc.2
Evidence Interop cannot connect in full. Two rc.1 §5 literals were wrong
against the producers' measured shapes — `backwardRetention` is a **count**
(claw-mem `types.ts:56`; computed as `filter().length` in
`host-writeback.ts:229-237`), not a `string`; the cost fields are
**nullable**. Both corrections were ratified at design-review (2026-09-19):
the shape source means "must not mismatch the producers", not "copy a
falsified field type".

## Decision

1. **`task.attrs` registers two optional slots** — `lifecycle?: { stableRuns?,
   backwardRetention?, pathAttribution? }` (numbers ≥ 0, non-finite rejected,
   no null — absent means absent) and `acceptanceCost?: { tokens?,
   wallClockMs? }` (each `number ≥ 0 | null`, null = explicit "no real
   source"). Shapes mirror the producer contracts verbatim; floats are
   accepted (both upstream contracts declare `number` without an integer
   guarantee — rejecting floats would invent a constraint the producers do
   not state). Non-negativity is structural (counts/durations/token totals),
   not semantic interpretation.
2. **Run-level slots land on the run root only** (`pipeline:<id>` →
   `run:<tag>:pipeline:<id>`) — the v0.9 `runStatus` precedent, same
   run-level-data-on-run-root shape. Event nodes never carry them. Fixed key
   order `{name, status?, lifecycle?, acceptanceCost?}` keeps dumps stable.
3. **Closure is maintained.** The keys are *registered*; unknown keys are
   still rejected, nested blocks included (`additionalProperties: false` at
   both levels). `NodeTypeSchemas.task` remains the full shape contract.
4. **Parse is a tolerant field-level reader; the schema is the direct-write
   contract.** `parseDevclawRun` reads the top-level `lifecycle` /
   `acceptanceCost` raw keys on all four recognized faces (the unknown-face
   early return does not read them), drops malformed blocks whole, filters
   malformed fields individually with warnings (good fields survive bad
   neighbours), keeps explicit cost `null`s and empty blocks, and **only ever
   emits schema-conforming values** — a bad slot can never reach the write
   gate and roll a batch back (v0.13 "plan-stage kills foreseeable errors"
   discipline).
5. **The graph stores, never interprets** (ADR-002 principle continued): no
   judgement of run success/quality, no cost reasonableness checks, no
   normalization between the two upstream conventions — the cost `null`
   ("no source") and lifecycle absence ("missing") stay as the producers
   define them. Implementation-period correction (flagged in the
   implementation receipt for code-review ratification): `attrsEqual` now
   deep-compares (`node:util` `isDeepStrictEqual`) — design §1.2's "shallow ==
   deep because values are all primitives" premise was falsified by the
   nested slots; the change is behavior-identical for the pre-v0.14 primitive
   attrs and restores the mandated re-import idempotency.
6. **Permission surface: zero change.** The write path is covered by the
   existing `run-import-add` / `run-import-update` rules; nothing widened
   (locked by tests: other principals denied, `update-edge` still outside the
   allow-list).

## Status

Accepted — design-review 2026-09-19. Implementation-period correction (§
Decision 5) flagged for code-review ratification.

## Consequences

Positive: devclaw's rc.3 writeback gains its proof surface (acceptanceCost can
now land in the graph through the existing import path), and claw-rsi's rc.2
Evidence Interop dependency ("field slots must land first") is discharged.
The register-not-widen route keeps every lock intact (node types, predicate
registry, permission rules, query faces).

Negative / boundaries: **the lifecycle slot precedes its producer** — nothing
writes lifecycle into run records yet (the claw-mem card channel is the only
current consumer of those stats); the slot is reserved, and the producer
wiring plus the devclaw-side fixture lock are separate downstream tasks. Real
corpus regression rides the smoke script (non-CI); the tracked byte-level
lock is the fixtures golden.

## Caveats

- Cross-repo shape fidelity rests on the vendored fixture locks (both
  directions); the devclaw sample fixture update belongs to its own task.
- `contentHash` covers node attrs: slot-bearing imports hash differently than
  slot-free ones — a faithful reflection of the graph-visible projection,
  not a regression.
- Stating plainly: with this version the graph can *hold* host-writeback
  evidence; it cannot yet *explain* it. That remains the hosts' job.
