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
- src/*.ts implementation goes to Jarvis (inbox-code); Architect (Friday) only does planning/git-commit
- Release actions (tag/GH Release/npm publish) go to Karen (inbox-release)

## Directories
- `src/` — TS implementation (goes to Jarvis)
- `tests/` — vitest
- `docs/` — architecture/planning/analysis
- `inbox/` — devclaw multi-agent protocol delivery
