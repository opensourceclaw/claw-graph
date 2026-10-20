# ADR-004: Gate-Event Predicate & Structured Gate Receipts

**Status**: Proposed (design-review pending — Phase A of task `task-jarvis-v0100-gate-predicate-adr-adapter-promotion-20261020.md`)
**Design authority**: `inbox/inbox-design-review/design-v015-gate-predicate-adapter-promotion-20261020.md`
**Modules**: `src/model.ts` (predicate + artifact varschema), `src/ledger_import.ts` (edge emission), `src/devclaw_pipeline_import.ts` (new composition module), `src/index.ts` (exports)

## Context

v0.13 (ADR-002 ruling #6) imports devclaw gate documents as isolated `artifact` nodes (`kind: "gate-doc"`) with **no edges**: no task↔artifact predicate existed in the closed registry, and none was invented. The measured spike (2026-10-20) imported 16 runs / 53 nodes / 15 cross-run edges / 62 gate-doc nodes, leaving the gate artifacts semantically inert. The next question — "which runs were gated by which gates, and which were blocked or passed?" — cannot be answered.

Three measured facts constrain the decision (2026-10-20, `devclaw/.devclaw`, 125 `*gate*.md` files):

1. **The spike's 62 is an overcount.** It attributed docs by `filename.includes(tag)`; `v9.0.0-rc.1` also matches `-rc.10`, `-rc.11`, `-rc.12` and `-rc.19`. Exact tag-boundary filename matching yields **46**; parsing the doc's own `**Version**` header yields **37** (20 docs have no parseable Version). Seven of the 16 imported runs (v9.7.0 and all v10.x) have **zero** gate docs in `.devclaw`.
2. **Gate receipts are unstructured.** Status/Decision lines span **35** distinct literal variants (`PASSED`, `passed`, `✅ PASSED`, `APPROVED`, `✅ Ready for Release`, `🔴 Pending Approval`, ...). Verdict cannot be recovered reliably by substring matching.
3. **The requested demo has no source.** "v10.2.3 was blocked by the acceptance gate" is not observable: v10.2.3 has no gate doc, and no `acceptance-gate` file exists in the imported corpus. The observable substitute is `v9.0.0-rc.1 / plan-approval-gate = pending`.

Existing predicates cannot express the relation:

| Candidate | Domain → range | Why rejected |
|---|---|---|
| `evidenced-by` | artifact → artifact | Gate doc (artifact) and run root (task) are different node types; overloading also loses the distinction between "evidence for a claim" and "a gate decision about a run" |
| `depends-on` | task → task | Run root is a task but the gate doc is an artifact; wrong semantics (a gate is not a prerequisite task) |
| `verifies` | agent → artifact | Connects an approving agent to the gate artifact, not the gate to the run; would need an extra hop and invents an actor node where none is recorded |
| `derived-from` | artifact → artifact | Same type mismatch; gate docs are not derived from runs |
| New `governance` view | — | A view is a query facet, not a relation; adding one for a single predicate is overkill |

## Decision

1. **Add one dedicated predicate: `gated-by` (task → artifact, view `state`).**
   - Direction: `run:<tag>:pipeline:<id> -gated-by-> run:<tag>:artifact:gate:<slug>`. The run is the subject (matching `assigned-to` / `evidenced-by` subject-first convention); the gate artifact is the object.
   - Domain/range: `domainTypes: ["task"]`, `rangeTypes: ["artifact"]`.
   - Query patterns this enables without new APIs:
     - run → gates: `outEdges(runRoot).filter(e => e.predicate === "gated-by")`
     - gate → runs: `inEdges(gateNode).filter(e => e.predicate === "gated-by")`
     - "which runs were blocked by gate G": filter gate nodes by `attrs.gate === G && attrs.verdict === "blocked"`, then their incoming `gated-by` edges.
   - `querySubgraphs({ predicates: ["gated-by"] })` and `view: "state"` both work; no query-engine change.

2. **Verdict is an attribute of the gate artifact node, not the edge.** `Edge` has no attrs today; adding edge attrs is a larger model change. Register four optional artifact attrs (additive, `additionalProperties: false` preserved at the artifact schema level):
   - `gate?: string` — canonical gate id (`build`, `code-review`, `design-review`, `plan-approval`, `release`, `test`, `unit-test`, ...)
   - `verdict?: "passed" | "failed" | "blocked" | "pending"`
   - `verdictSource?: "structured" | "markdown-normalized"`
   - `checkedAt?: string` — ISO-8601, only when the source carries a parseable date
   - Absent means absent: a gate-doc without a reliable verdict keeps no `verdict` key (never fabricated).

3. **Structured gate receipts are the durable source; markdown is a legacy fallback.** Schema v1 (proposal for the devclaw-side ticket; not implemented here):

```ts
interface GateEventV1 {
  schemaVersion: 1;
  eventId: string;        // deterministic (sha256 of runId|gate|verdict|timestamp|evidenceRef)
  runId: string;
  pipelineId: string;
  gate: string;           // canonical gate id
  verdict: "passed" | "failed" | "blocked" | "pending";
  actor: string;          // recorded approver/executor, verbatim
  actorRole?: string;
  timestamp: string;      // ISO-8601
  evidenceRef?: string;   // gate receipt path or URL
  decisionRaw?: string;   // original decision text, audit-only
}
```

- Storage proposal: `.devclaw/gate-events.jsonl` (append-only, one event per line), consistent with the execution-log/vector event-ledger style. The consumer tolerates malformed lines and ignores unknown event kinds.
- Structured events **win** over markdown for the same `(runId, gate)`. If an event carries `evidenceRef` matching an imported gate-doc `ref`, the doc node's attrs are updated; otherwise a `kind: "gate-event"` artifact node is created and receives the `gated-by` edge.
- Verdict only enters the graph from a structured event or the strict legacy allowlist below — never from prose heuristics.

4. **Legacy markdown verdict normalization is explicit and fail-closed.**
   - Read `**Status**` first, else `**Decision**`; if both exist and normalize differently, verdict is absent.
   - Normalize: strip leading emoji/whitespace and one trailing parenthetical, lowercase, trim.
   - Allowlist: `passed|pass|approved|released|ready for release|success` → `passed`; `failed|fail|rejected` → `failed`; `blocked|denied` → `blocked`; `pending|pending approval` → `pending`.
   - Anything else → absent. The raw line is never stored as a verdict.
   - Mark the node `verdictSource: "markdown-normalized"` so consumers can discount it; structured events supersede it with `verdictSource: "structured"`.

5. **Attribution is caller-supplied; the graph never invents run↔doc links.** `LedgerEntry.gateDocs` remains the explicit contract (ADR-002: "file↔run attribution is the caller's judgment, not filename inference"). The formal devclaw directory importer may compute a default mapping using **exact tag boundaries** (`(^|[^A-Za-z0-9])<tag>(?![0-9])`) and must report the rule used; ambiguous docs are excluded. The spike's substring rule is retired.
   - Migration consequence: the 16-run corpus yields **46** exact-boundary edges, not 62; the 7 runs with no gate docs get zero gate edges. This is honest under-approximation, not a regression.

6. **Idempotency and evolution match ADR-002.** Re-import diffs structurally: new gate nodes/edges are added, changed verdict attrs are `update-node`, identical entries are `unchanged` with `opsIssued: 0`. Existing edges are never re-asserted; archived edges are never resurrected; nothing is deleted. When a structured event later supplies a verdict, only the node attrs change.

## Consequences

- `EDGE_PREDICATES` grows by one (`gated-by`); predicate-count goldens and registry tests must be updated additively. Existing graphs are unaffected (no data uses the predicate).
- `artifact` schema gains four optional keys; the strict closure is maintained (unknown keys, nested unknown attrs still rejected). This mirrors ADR-003's registered-slot pattern.
- Gate docs stop being size-1 communities: each attached doc forms a run↔gate pair with a typed edge.
- `querySubgraphs` with `view: "state"` will now include `gated-by` in state-view results for attached runs — additive but visible.
- The task's requested v10.2.3/acceptance demo is impossible with the measured corpus; the Phase B demo must use `v9.0.0-rc.1 / plan-approval-gate` (pending) or a structured event once devclaw exports one.
- Version numbering: the task names v0.10.0, but `main` is already 0.14.0 (v0.13 shipped this batch importer, v0.14 added host slots). This ADR targets the **next minor, 0.15.0**; a 0.10.0 bump would be a downgrade and is rejected.

## Alternatives considered

- **Reuse `evidenced-by` with a widened domain/range** — rejected: it changes validation for every existing producer and conflates evidence with gating; queries could no longer distinguish them.
- **Edge attrs for verdict** — rejected for now: the Edge ADT has no attrs; introducing them for one predicate changes the store/dump/gate contract. Node attrs achieve the same query and stay additive.
- **Parse markdown as the primary source** — rejected: 35 status variants, 20 unparsed versions, and the v10.x runs have no docs at all. Structured events are the only durable path; markdown normalization is a labeled legacy bridge.
- **Create a gate-event node per verdict and drop gate-doc nodes** — rejected: it would orphan existing evidence documents and break v0.13 node ids. Gate-doc nodes remain; `gate-event` nodes are only for structured events without a matching doc.

## Open questions

1. Does devclaw write gate events at gate time (append) or at finalize (batch)? Affects ordering, not schema.
2. Should `gated-by` be `state` view (proposed) or a new governance facet? The latter is deferred until a second governance predicate exists.
3. Is markdown normalization allowed at all, or should v0.15 be relation-only until structured events land? Proposed: allowed but labeled; it is the only way to demonstrate a verdict before the devclaw ticket.
