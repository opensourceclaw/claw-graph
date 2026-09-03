# claw-graph

Umbrella system-graph storage/runtime for **System Intelligence** — the claw-* graph foundation.

The 10th member of the `claw-*` family. Turns the implicit relations of multi-agent collaboration into
**explicit, queryable, traceable, typed-edge, governed-evolving graph structures** across three coupled views:

| View | Nodes represent | Edges encode |
|---|---|---|
| **Task Organization Graph** | subtasks / intermediate goals / workflows | precedence · data · logic (parallel/branch/depend) |
| **Agent Coordination Graph** | agents · roles · capabilities · tools | assignment · delegation · supervision · verification · reporting · capability access |
| **Runtime State & Lineage Graph** | actual runtime states / artifacts / commits | causal lineage · dependency · provenance → fault localization & recovery |

Conceptually grounded in *Graph Engineering in the Era of LLM Agents* (systems survey), Anthropic's knowledge-graph cookbook (shared-memory pattern), and Karpathy's agent-DAG lineage (AgentHub).

**Governance stance (inherited from devclaw):** shared-state updates pass a *governed update gate*
(schema → permission → invariant → conflict check) before commit; evolution is evidence-driven,
provenance-carrying, and reversible. The graph is a structured substrate — not a decision-maker.

## Status

- 🚧 **0.1.0 — scaffolded + devclaw-initialized** (2026-09-03). Founding charter at `docs/plan/claw-graph-charter.md`.
- Implementation (graph model runtime in `src/`) pending Jarvis work from the charter/MVP.

## Roles (devclaw inbox protocol)

Friday (Architect/plan-commit) · Jarvis (Code) · Edith (Test) · Karen (Release) · Peter (Owner)

## License

Apache-2.0
