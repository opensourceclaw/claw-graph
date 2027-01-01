# AGENTS.md — claw-graph

# Claw System Graph — Workspace Guide

## Project Positioning

claw-graph is the 10th member of the OpenClaw claw-* family, positioned as the **umbrella "system graph storage/runtime" layer** (the graph foundation for System Intelligence).
It makes three kinds of relationships that are normally implicit in multi-agent collaboration **explicit as a queryable, traceable, typed-edge, governable and evolvable graph structure**:

1. **Task Organization Graph** — how goals decompose into subtasks/workflows, dependencies and parallelism
2. **Agent Coordination Graph** — who executes, who supervises/verifies/delegates, capability-permission-message paths
3. **Runtime State & Lineage Graph** — actual execution state, artifact lineage, supporting fault localization and recovery

The governance philosophy carries over from devclaw: **updates to shared state must pass schema/permission/invariant/conflict checks before being committed (governed update gate)**, evolution is based on evidence and evidence provenance, and rollback is supported. All external relationships (oracle graph, typography, assembly, ontology) have provenance.

## Project File Conventions
- Outward-facing GitHub output (issues/releases) is always in English; internal docs are in Chinese
- `src/*.ts` and `tests/*.ts` implementation goes to **Friday (CodeAgent)** — `inbox-code/`; planning and design authoring go to **Jarvis (ArchitectAgent / PlanAgent)**
- Release actions (tag/GH Release/npm publish) go to **Edith (ReleaseAgent)** — `inbox-release/`; independent acceptance goes to **Karen (TestAgent)** — `inbox-test/`

> **Seat mapping authority**: `devclaw/configs/role-mapping.json` (v3) and `devclaw/src/process/SubStageRegistry.ts`.
> Do not restate the mapping anywhere else — point here instead. (This section was stale until v0.19.0: it read
> "implementation goes to Jarvis; Architect (Friday)", inverting both seats. Corrected 2027-01-01.)

## Documentation Discipline

Design and review documents must keep **"what was designed"** and **"what was proven"** separate:

- A design claim is not evidence. If something has not been executed, injected, or measured, say so explicitly
  — in the **implementation** section, not buried in a closing "honest disclosure" list.
- State the verification scope of every claim: process-crash vs power-loss, unit-test vs hardware-fault injection,
  this-shell vs another-platform. "Verified" without a scope is not a claim, it is a mood.
- When a premise turns out wrong, **record the reversal** (who corrected it, why, what the old ruling was).
  Do not quietly rewrite history; an audit trail's value is in the disagreement it preserves.

> Precedent: during v0.19.0 the code-reviewer found that `dist/` had never been rebuilt — three review signatures
> had passed while the runtime kept loading stale code. Every receipt in that chain now states its own NOT-VERIFIED
> list. This section exists because "done" and "proven" were being written as the same word.

## Directories
- `src/` — TS implementation (goes to Friday / CodeAgent)
- `openclaw_plugin/` — OpenClaw plugin entry (`buildRuntime`, tool wiring)
- `tests/` — vitest
- `docs/` — architecture/planning/analysis
- `release-notes/` — per-version English notes (GitHub Release body; one file per version, `v<tag>.md`)
- `inbox/` — devclaw multi-agent protocol delivery (gitignored)
