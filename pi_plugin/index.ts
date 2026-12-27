// claw-graph v0.13.0 — pi agent Runtime Plugin Entry: graphTools (AgentTool[])
//
// Family pi-plugin contract (<name>Tools: AgentTool[] — matrix-pi aggregation
// host does `await import("claw-graph/pi")` and spreads graphTools into
// ALL_TOOLS). Type-only imports from pi-agent-core: after transpile the pi
// entry carries zero host runtime dependency (R1 red line).
//
// Unlike claw-mem (JSON-RPC bridge) this is a pure-TS library: pi tools call
// the same src facades as the openclaw plugin (openclaw_plugin/index.ts) but never
// import it (that entry pulls in the openclaw SDK). Parameter schemas mirror
// the openclaw 7-tool surface by declaration (v0.6: + graph_query_multi /
// graph_community; v0.8: + graph_trace) — keep the two in sync.
// The write principal is a module constant (role:AgentUser, same value as the
// openclaw plugin's defaultPrincipal): the pi runtime has no config channel,
// and principals must never come from tool parameters (governance red line).
//
// Licensed under the Apache License, Version 2.0

import type { AgentTool, AgentToolResult } from "@earendil-works/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { EDGE_PREDICATES, NODE_TYPES } from "../src/model";
import type { Edge, EdgePredicate, Node, NodeId } from "../src/model";
import { queryLineage } from "../src/lineage";
import { findCommunities } from "../src/community";
import { querySubgraphs, serializeSubgraph } from "../src/query";
import type { SubgraphQuery, SubgraphSetQuery } from "../src/query";
import { traceEvidence } from "../src/evidence";
import type { TraceOptions } from "../src/evidence";
import { InMemoryAuditStore } from "../src/audit";
import { InMemoryGraphStore } from "../src/store";
import type { EdgePatch, GraphStore } from "../src/store";
import type { AuditFilter, AuditStore } from "../src/audit";

const PI_PRINCIPAL = "role:AgentUser";

// ── Runtime singleton: in-memory graph + audit under the governed gate ───
// (config-free by design — the pi runtime exposes no plugin-config channel;
//  tightening stays with the openclaw plugin's permissionRules)

interface PiGraphRuntime {
  store: GraphStore;
  audit: AuditStore;
  gate: GovernedWriteGate;
  principal: string;
}

function buildPiRuntime(): PiGraphRuntime {
  const rules: PermissionRule[] = [
    { id: "pi-default-add", principal: PI_PRINCIPAL, subject: "*", action: "add-*", allowed: true },
    { id: "pi-default-update", principal: PI_PRINCIPAL, subject: "*", action: "update-*", allowed: true },
  ];
  const audit = new InMemoryAuditStore();
  const store = new InMemoryGraphStore();
  return {
    store,
    audit,
    gate: new GovernedWriteGate(store, new DefaultPermissionChecker(rules), DEFAULT_INVARIANTS, audit),
    principal: PI_PRINCIPAL,
  };
}

const runtime = buildPiRuntime();

async function run<T>(fn: () => Promise<T>): Promise<AgentToolResult<T>> {
  try {
    const result = await fn();
    return { content: [{ type: "text", text: JSON.stringify(result ?? {}) }], details: {} as T };
  } catch (e) {
    return {
      content: [{ type: "text", text: JSON.stringify({ error: (e as Error).message }) }],
      details: {} as T,
    };
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

function subjectOfEdge(from: NodeId, to: NodeId, predicate: string): string {
  return `edge:${from}:${to}:${predicate}`;
}

/** Shared trace option builder: tool params → TraceOptions (audit channel = the pi runtime's). */
function traceOptsOf(params: { includeAudit?: boolean; auditLimit?: number; maxTokens?: number }): TraceOptions {
  return {
    ...(params.includeAudit === true ? { includeAudit: true } : {}),
    ...(params.auditLimit !== undefined ? { auditLimit: params.auditLimit } : {}),
    ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
    audit: runtime.audit,
  };
}

function isEdgePredicateValue(p: unknown): p is EdgePredicate {
  return typeof p === "string" && (EDGE_PREDICATES as readonly string[]).includes(p);
}

// ── Parameter schemas (mirror openclaw_plugin/index.ts openclaw surface) ────────────

const PREDICATE = Type.Union(
  EDGE_PREDICATES.map((p) => Type.Literal(p)),
  { description: "typed edge predicate" }
);
const NODE_TYPE = Type.Union(
  NODE_TYPES.map((t) => Type.Literal(t)),
  { description: "node type" }
);
const EDGE_STATUS = Type.Union([Type.Literal("active"), Type.Literal("archived")]);
const ATTRS = Type.Record(Type.String(), Type.Unknown(), {
  description: "node attributes (validated per node type by the write gate)",
});

const graphWriteParams = Type.Union([
  Type.Object({
    op: Type.Literal("add-node"),
    id: Type.String(),
    type: NODE_TYPE,
    attrs: ATTRS,
  }),
  Type.Object({
    op: Type.Literal("add-edge"),
    from: Type.String(),
    to: Type.String(),
    predicate: PREDICATE,
    confidence: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  }),
  Type.Object({
    op: Type.Literal("update-node"),
    id: Type.String(),
    attrs: ATTRS,
  }),
  Type.Object({
    op: Type.Literal("update-edge"),
    from: Type.String(),
    to: Type.String(),
    predicate: PREDICATE,
    status: Type.Optional(EDGE_STATUS),
    confidence: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
  }),
]);

const subgraphParams = Type.Object({
  center: Type.String({ description: "center node id" }),
  hops: Type.Optional(Type.Number({ default: 1 })),
  predicates: Type.Optional(Type.Array(PREDICATE, { description: "takes precedence over view" })),
  view: Type.Optional(Type.Union([Type.Literal("task"), Type.Literal("coordination"), Type.Literal("state")])),
  maxTokens: Type.Optional(Type.Number()),
  includeArchived: Type.Optional(Type.Boolean({ default: false })),
});

const lineageParams = Type.Object({
  start: Type.String(),
  direction: Type.Union([Type.Literal("forward"), Type.Literal("backward")]),
  maxDepth: Type.Optional(Type.Number({ default: 10 })),
});

const auditReadParams = Type.Object({
  principal: Type.Optional(Type.String()),
  action: Type.Optional(
    Type.Union([
      Type.Literal("add-node"),
      Type.Literal("add-edge"),
      Type.Literal("update-node"),
      Type.Literal("update-edge"),
    ])
  ),
  entity: Type.Optional(Type.String({ description: "exact entity or glob, e.g. node:task-*" })),
  from: Type.Optional(Type.String({ description: "ISO time, inclusive" })),
  to: Type.Optional(Type.String({ description: "ISO time, inclusive" })),
  limit: Type.Optional(Type.Number({ default: 1000 })),
});

const queryMultiParams = Type.Object({
  centers: Type.Array(Type.String(), {
    description: "center node ids; query order = output order (duplicates deduped, first occurrence kept)",
  }),
  hops: Type.Optional(Type.Number({ default: 1 })),
  predicates: Type.Optional(Type.Array(PREDICATE, { description: "takes precedence over view" })),
  view: Type.Optional(Type.Union([Type.Literal("task"), Type.Literal("coordination"), Type.Literal("state")])),
  maxTokens: Type.Optional(Type.Number({ description: "global budget across the concatenated per-center text" })),
  includeArchived: Type.Optional(Type.Boolean({ default: false })),
});

const communityParams = Type.Object({
  minimumSize: Type.Optional(
    Type.Number({ default: 1, description: "drop components smaller than this; isolated nodes are size-1 by default" })
  ),
});

// graph_trace: discriminated union on `kind` (Type.Literal) — must stay JSON-identical
// to the openclaw-side schema (the smoke parity assertion stringifies both).
const graphTraceParams = Type.Union([
  Type.Object({
    kind: Type.Literal("node", { description: "trace the node with this id" }),
    id: Type.String(),
    includeAudit: Type.Optional(Type.Boolean({ default: false })),
    auditLimit: Type.Optional(Type.Number({ description: "audit history read limit (default 1000)" })),
    maxTokens: Type.Optional(Type.Number({ description: "narrative token budget (chars/4 per line)" })),
  }),
  Type.Object({
    kind: Type.Literal("edge", { description: "trace the edge with these endpoints" }),
    from: Type.String(),
    to: Type.String(),
    predicate: PREDICATE,
    includeAudit: Type.Optional(Type.Boolean({ default: false })),
    auditLimit: Type.Optional(Type.Number({ description: "audit history read limit (default 1000)" })),
    maxTokens: Type.Optional(Type.Number({ description: "narrative token budget (chars/4 per line)" })),
  }),
]);

// ── graphTools: same capability surface as the openclaw plugin ───────────

export const graphTools: AgentTool[] = [
  {
    name: "graph_write",
    label: "Graph Write",
    description:
      "Write into the system graph under the governed write gate (schema, permission, invariant, conflict checks; full rollback on violation). Ops: add-node/add-edge/update-node/update-edge. No deletion — retire edges via update-edge status=archived.",
    parameters: graphWriteParams,
    execute: async (_id, params) =>
      run(async () => {
        const p = params as {
          op: string;
          id?: string;
          type?: (typeof NODE_TYPES)[number];
          attrs?: Record<string, unknown>;
          from?: string;
          to?: string;
          predicate?: (typeof EDGE_PREDICATES)[number];
          status?: "active" | "archived";
          confidence?: number;
        };
        const isAdd = p.op?.startsWith("add-");
        const provenance = {
          actor: runtime.principal,
          action: isAdd ? "graph-write" : "graph-update",
          time: nowIso(),
          source: "tool:graph_write",
        };
        const guard = runtime.gate.guarded({ principal: runtime.principal });
        let entity: string;
        switch (p.op) {
          case "add-node": {
            const node: Node = { id: p.id!, type: p.type!, attrs: p.attrs!, provenance };
            guard.addNode(node);
            entity = `node:${p.id}`;
            break;
          }
          case "add-edge": {
            const edge: Edge = {
              from: p.from!,
              to: p.to!,
              predicate: p.predicate!,
              status: "active",
              ...(p.confidence !== undefined ? { confidence: p.confidence } : {}),
              provenance,
            };
            guard.addEdge(edge);
            entity = subjectOfEdge(p.from!, p.to!, p.predicate!);
            break;
          }
          case "update-node":
            guard.updateNode(p.id!, { attrs: p.attrs! });
            entity = `node:${p.id}`;
            break;
          case "update-edge":
            guard.updateEdge(p.from!, p.to!, p.predicate!, patchOf(p));
            entity = subjectOfEdge(p.from!, p.to!, p.predicate!);
            break;
          default:
            throw new Error(`unknown op "${p.op}"`);
        }
        guard.commit();
        return { ok: true, entity };
      }),
  },
  {
    name: "graph_query_subgraph",
    label: "Query Subgraph",
    description:
      "Serialize an undirected neighborhood (±hops) around a center node into deterministic triples, optionally filtered by predicates/view with a maxTokens budget.",
    parameters: subgraphParams,
    execute: async (_id, params) =>
      run(async () => {
        const p = params as {
          center: string;
          hops?: number;
          predicates?: (typeof EDGE_PREDICATES)[number][];
          view?: "task" | "coordination" | "state";
          maxTokens?: number;
          includeArchived?: boolean;
        };
        const q: SubgraphQuery = {
          center: p.center,
          ...(p.hops !== undefined ? { hops: p.hops } : {}),
          ...(p.predicates !== undefined ? { predicates: p.predicates } : {}),
          ...(p.view !== undefined ? { view: p.view } : {}),
          ...(p.maxTokens !== undefined ? { maxTokens: p.maxTokens } : {}),
          ...(p.includeArchived !== undefined ? { includeArchived: p.includeArchived } : {}),
        };
        const result = serializeSubgraph(runtime.store, q);
        return { triples: result.triples, text: result.text, truncated: result.truncated, edgesTraversed: result.edgesTraversed };
      }),
  },
  {
    name: "graph_lineage_walk",
    label: "Lineage Walk",
    description:
      "Walk forward or backward lineage from a start node along state/lineage predicates (produces/derived-from/evidenced-by), cycle-safe and depth-limited.",
    parameters: lineageParams,
    execute: async (_id, params) =>
      run(async () => {
        const p = params as { start: string; direction: "forward" | "backward"; maxDepth?: number };
        const result = queryLineage(runtime.store, {
          start: p.start,
          direction: p.direction,
          ...(p.maxDepth !== undefined ? { maxDepth: p.maxDepth } : {}),
        });
        return { nodes: result.nodes, edges: result.edges };
      }),
  },
  {
    name: "graph_audit_read",
    label: "Read Audit",
    description:
      "Read the append-only audit trail of governed writes (who/when/action/entity/before/after). Principals come from the runtime identity, never from write payloads.",
    parameters: auditReadParams,
    execute: async (_id, params) =>
      run(async () => ({ entries: runtime.audit.readAudit(params as AuditFilter) })),
  },
  {
    name: "graph_query_multi",
    label: "Query Subgraphs Multi",
    description:
      "Read-only: query subgraph sets around multiple center nodes at once — one block per center in query order (hop attribution stays per center), shared edges kept in every block, global maxTokens budget across the concatenated text. No writes.",
    parameters: queryMultiParams,
    execute: async (_id, params) =>
      run(async () => {
        const p = params as {
          centers: string[];
          hops?: number;
          predicates?: (typeof EDGE_PREDICATES)[number][];
          view?: "task" | "coordination" | "state";
          maxTokens?: number;
          includeArchived?: boolean;
        };
        const q: SubgraphSetQuery = {
          centers: p.centers,
          ...(p.hops !== undefined ? { hops: p.hops } : {}),
          ...(p.predicates !== undefined ? { predicates: p.predicates } : {}),
          ...(p.view !== undefined ? { view: p.view } : {}),
          ...(p.maxTokens !== undefined ? { maxTokens: p.maxTokens } : {}),
          ...(p.includeArchived !== undefined ? { includeArchived: p.includeArchived } : {}),
        };
        const result = querySubgraphs(runtime.store, q);
        return {
          subgraphs: result.subgraphs,
          truncated: result.truncated,
          uniqueEdgesTraversed: result.uniqueEdgesTraversed,
          totalEdgesTraversed: result.totalEdgesTraversed,
        };
      }),
  },
  {
    name: "graph_community",
    label: "Graph Communities",
    description:
      "Read-only: list connected-component clusters over active typed edges (coarse community read — archived edges disconnect, directionality irrelevant, isolated nodes are size-1 components). No writes.",
    parameters: communityParams,
    execute: async (_id, params) =>
      run(async () => {
        const p = params as { minimumSize?: number };
        return {
          communities: findCommunities(
            runtime.store,
            p?.minimumSize !== undefined ? { minimumSize: p.minimumSize } : undefined
          ),
        };
      }),
  },
  {
    name: "graph_trace",
    label: "Evidence Trace",
    description:
      "Evidence trace of one entity: its resident provenance (who created/imported it — updates never rewrite it) plus, with includeAudit, its full write history (every add/update incl. before/after). Pure read; an absent target returns found:false with a reason narrative, never throws.",
    parameters: graphTraceParams,
    execute: async (_id, params) =>
      run(async () => {
        const p = params as {
          kind?: string;
          id?: string;
          from?: string;
          to?: string;
          predicate?: string;
          includeAudit?: boolean;
          auditLimit?: number;
          maxTokens?: number;
        };
        if (p.kind === "node") {
          return traceEvidence(runtime.store, { node: p.id! }, traceOptsOf(p));
        }
        if (p.kind === "edge") {
          if (!isEdgePredicateValue(p.predicate)) {
            throw new Error(`unregistered predicate "${p.predicate}"`);
          }
          return traceEvidence(runtime.store, { edge: { from: p.from!, to: p.to!, predicate: p.predicate } }, traceOptsOf(p));
        }
        throw new Error(`unknown kind "${p.kind}"`);
      }),
  },
];

function patchOf(params: { status?: "active" | "archived"; confidence?: number }): EdgePatch {
  const patch: EdgePatch = {};
  if (params.status !== undefined) patch.status = params.status;
  if (params.confidence !== undefined) patch.confidence = params.confidence;
  return patch;
}

export default graphTools;
