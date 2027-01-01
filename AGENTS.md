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

## Baseline Check (mandatory before any dispatch)

**Every task book must state the baseline it assumes, and verify it. No exceptions.**

A dispatch that says "add feature X" without saying "on top of which commit" is not a task, it is a guess.

### The check (paste its output into the task book)

```bash
git fetch origin --prune
git status -sb                                  # must show no ahead/behind, or explain it
git merge-base --is-ancestor HEAD origin/main || echo '⚠️ BASELINE DIVERGED'
git log --oneline -1 origin/main
```

**If `merge-base` is not an ancestor, stop.** That is not a warning, it is a blocker: the work you are about
to dispatch cannot be merged back, and nobody below you can tell until the release fails.

### Also state how the change takes effect

A task book must answer both questions, not just the first:

1. **What changes?** (the authorized surface — files, interfaces)
2. **How does it take effect?** (build step, artifact path, config key, cache, restart)

> Precedent: claw-graph 0.18.0 shipped through six gates — design, two review signatures, implementation,
> code-review, independent acceptance — all green, on a local branch with **no common ancestor with
> `origin/main`**. The local root and remote root had the same commit message, the same timestamp, and the
> same tree hash, but different SHAs: the history had been rewritten upstream weeks earlier. The work was
> correct and unmergeable. Separately, the built `dist/` was never regenerated, so even the "working" code
> had never run. Both gaps were invisible to every review, because no review asked "baseline?" or
> "how does this take effect?".
>
> Cost: the whole pipeline was replayed onto a new base and re-accepted as v0.19.0. One `git status -sb`
> at the start would have prevented all of it.

## Directories
- `src/` — TS implementation (goes to Friday / CodeAgent)
- `openclaw_plugin/` — OpenClaw plugin entry (`buildRuntime`, tool wiring)
- `tests/` — vitest
- `docs/` — architecture/planning/analysis
- `release-notes/` — per-version English notes (GitHub Release body; one file per version, `v<tag>.md`)
- `inbox/` — devclaw multi-agent protocol delivery (gitignored)
