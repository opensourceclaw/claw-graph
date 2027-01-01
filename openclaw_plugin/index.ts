// claw-graph v0.13.0 — openclaw plugin entry: definePluginEntry + seven agent tools
//
// SDK-conformant plugin surface (claw-mem/claw-ctx pattern): tools are the
// only exposure — read-only (subgraph/lineage/audit/multi/community/trace) +
// one gate-governed write tool. dump/load and sqlite path management stay out
// of the tool surface. The core library (src/index.ts) never imports this
// module, so the library stays free of openclaw at runtime.
//
// Licensed under the Apache License, Version 2.0

import * as fs from "fs";
import * as path from "path";
import { Type } from "@sinclair/typebox";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import {
  DEFAULT_INVARIANTS,
  DefaultPermissionChecker,
  GovernedWriteGate,
} from "../src/gate";
import type { PermissionRule } from "../src/gate";
import { JsonFileGraphStore } from "../src/json_file_store";
import { EDGE_PREDICATES, NODE_TYPES } from "../src/model";
import type { Edge, EdgePredicate, Node, NodeId } from "../src/model";
import type { EdgePatch } from "../src/store";
import { queryLineage } from "../src/lineage";
import type { LineageDirection } from "../src/lineage";
import { querySubgraphs, serializeSubgraph } from "../src/query";
import type { SubgraphQuery, SubgraphSetQuery } from "../src/query";
import { findCommunities } from "../src/community";
import { traceEvidence } from "../src/evidence";
import type { TraceOptions } from "../src/evidence";
import { InMemoryAuditStore, SqliteAuditStore } from "../src/audit";
import type { AuditStore } from "../src/audit";
import { LogAuditStore, LogGraphStore } from "../src/log_store";
import { InMemoryGraphStore } from "../src/store";
import type { GraphStore } from "../src/store";
import { SqliteGraphStore } from "../src/sqlite_store";

/**
 * OpenClaw 2026.11.5 validates every plugin tool result as MCP content blocks:
 * `result.content` MUST be an array. A bare execute() return is dropped by the
 * marshaller (the session sees `content: undefined`). Same contract as
 * claw-mem's `toToolResult()`.
 */
function toToolResult(payload: unknown): { content: Array<{ type: "text"; text: string }> } {
  return { content: [{ type: "text", text: JSON.stringify(payload ?? {}) }] };
}

export const PLUGIN_ID = "claw-graph";

export interface ClawGraphPluginConfig {
  /** "memory" (default) needs nothing; "sqlite" requires optional peer better-sqlite3. */
  storage?: "memory" | "sqlite" | "json" | "log";
  /** Snapshot path for `storage: "json"`; default `<workspaceDir>/.claw-graph/graph.json`. */
  jsonPath?: string;
  /** sqlite db file path; default <workspaceDir>/.claw-graph/graph.db. */
  sqlitePath?: string;
  /**
   * Log directory for `storage: "log"` (graph.log + graph.snapshot.json live
   * here); default `<workspaceDir>/.claw-graph/log/`.
   */
  logPath?: string;
  /** Write identity for gate/provenance/audit — never taken from tool params. */
  defaultPrincipal?: string;
  /** Extra PermissionRules appended in front of the built-in allow base (can tighten). */
  permissionRules?: PermissionRule[];
}

const DEFAULT_PRINCIPAL = "role:AgentUser";

// ── TypeBox parameter schemas (tool names and shapes are static) ─────────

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

// graph_trace: discriminated union on `kind` (Type.Literal) — node vs edge shape.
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

const auditReadParams = Type.Object({
  principal: Type.Optional(Type.String()),
  action: Type.Optional(Type.Union([Type.Literal("add-node"), Type.Literal("add-edge"), Type.Literal("update-node"), Type.Literal("update-edge")])),
  entity: Type.Optional(Type.String({ description: "exact entity or glob, e.g. node:task-*" })),
  from: Type.Optional(Type.String({ description: "ISO time, inclusive" })),
  to: Type.Optional(Type.String({ description: "ISO time, inclusive" })),
  limit: Type.Optional(Type.Number({ default: 1000 })),
});

// ── Plugin runtime: lazy singleton graph + audit + gate ─────────────────

interface GraphRuntime {
  store: GraphStore;
  audit: AuditStore;
  gate: GovernedWriteGate;
  principal: string;
}

// Exported for tests: storage selection is otherwise only reachable through
// register(), which needs a full plugin API.
export function buildRuntime(
  config: ClawGraphPluginConfig,
  workspaceDir?: string,
  logger?: { warn?: (message: string) => void },
): GraphRuntime {
  const principal = config.defaultPrincipal ?? DEFAULT_PRINCIPAL;
  // Config rules run first so they can tighten; built-in base allows the
  // configured principal's governed add/update (schema/invariant/conflict
  // stages of the gate still guard every write).
  const rules: PermissionRule[] = [
    ...(config.permissionRules ?? []),
    { id: "plugin-default-add", principal, subject: "*", action: "add-*", allowed: true },
    { id: "plugin-default-update", principal, subject: "*", action: "update-*", allowed: true },
  ];

  if (config.storage === "sqlite") {
    const sqlitePath =
      config.sqlitePath ?? (workspaceDir ? path.join(workspaceDir, ".claw-graph", "graph.db") : ":memory:");
    if (!config.sqlitePath && !sqlitePath.startsWith(":memory:")) {
      fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });
    }
    const store = new SqliteGraphStore({ path: sqlitePath });
    const audit = new SqliteAuditStore(store.dbHandle());
    return {
      store,
      audit,
      gate: new GovernedWriteGate(store, new DefaultPermissionChecker(rules), DEFAULT_INVARIANTS, audit),
      principal,
    };
  }
  // v0.18.0: append-log backend — zero-dependency, graph+audit atomic commits.
  if (config.storage === "log") {
    // B6 (same pattern as the json branch): with no workspaceDir and no
    // explicit logPath there is nowhere sensible to put the log, so fail
    // loudly instead of degrading (design §3.7).
    if (!workspaceDir && !config.logPath) {
      throw new Error(
        'claw-graph: storage "log" requires workspaceDir or an explicit logPath',
      );
    }
    const logDir = config.logPath ?? path.join(workspaceDir as string, ".claw-graph", "log");
    const store = new LogGraphStore({ logDir, onWarn: (message) => logger?.warn?.(message) });
    // Pairing contract (design §2.2): LogAuditStore rides the graph tx via
    // the TX_STAGED_AUDIT marker — graph ops and audit entries share one log
    // record and one fsync (atomic). The gate routes on the marker.
    const audit = new LogAuditStore(store);
    return {
      store,
      audit,
      gate: new GovernedWriteGate(store, new DefaultPermissionChecker(rules), DEFAULT_INVARIANTS, audit),
      principal,
    };
  }
  // v0.17.0: JSON file backend — zero third-party dependencies.
  if (config.storage === "json") {
    // B6: with no workspaceDir there is nowhere sensible to put the snapshot,
    // so fail loudly instead of silently persisting into the cwd or falling
    // back to memory (the caller asked for durability).
    if (!workspaceDir && !config.jsonPath) {
      throw new Error(
        'claw-graph: storage "json" requires workspaceDir or an explicit jsonPath',
      );
    }
    const jsonPath =
      config.jsonPath ?? path.join(workspaceDir as string, ".claw-graph", "graph.json");
    const store = new JsonFileGraphStore({
      path: jsonPath,
      onWarn: (message) => logger?.warn?.(message),
    });
    // Known limit: the JSON backend persists the GRAPH only. The audit store
    // stays in memory (see README "Known limits").
    const audit = new InMemoryAuditStore();
    return {
      store,
      audit,
      gate: new GovernedWriteGate(store, new DefaultPermissionChecker(rules), DEFAULT_INVARIANTS, audit),
      principal,
    };
  }
  const audit = new InMemoryAuditStore();
  const store = new InMemoryGraphStore();
  return {
    store,
    audit,
    gate: new GovernedWriteGate(store, new DefaultPermissionChecker(rules), DEFAULT_INVARIANTS, audit),
    principal,
  };
}

function nowIso(): string {
  return new Date().toISOString();
}

function patchOf(params: { status?: "active" | "archived"; confidence?: number }): EdgePatch {
  const patch: EdgePatch = {};
  if (params.status !== undefined) patch.status = params.status;
  if (params.confidence !== undefined) patch.confidence = params.confidence;
  return patch;
}

function subjectOfEdge(from: NodeId, to: NodeId, predicate: string): string {
  return `edge:${from}:${to}:${predicate}`;
}

function isEdgePredicate(p: unknown): p is EdgePredicate {
  return typeof p === "string" && (EDGE_PREDICATES as readonly string[]).includes(p);
}

/** Shared trace option builder: tool params → TraceOptions (audit channel injected from the runtime). */
function traceOptsOf(r: GraphRuntime, params: { includeAudit?: boolean; auditLimit?: number; maxTokens?: number }): TraceOptions {
  return {
    ...(params.includeAudit === true ? { includeAudit: true } : {}),
    ...(params.auditLimit !== undefined ? { auditLimit: params.auditLimit } : {}),
    ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
    audit: r.audit,
  };
}

// ── Plugin entry ─────────────────────────────────────────────────────────

export default definePluginEntry({
  id: PLUGIN_ID,
  name: "Claw System Graph",
  description: "Umbrella system-graph storage/runtime for OpenClaw agents: task-organization, coordination, and state/lineage views with typed edges, governed writes, and audit",

  register(api: any) {
    const pluginConfig = (api as { pluginConfig?: Record<string, unknown> }).pluginConfig ?? {};
    const config: ClawGraphPluginConfig = {
      // Explicit allow-list: an unrecognised value (including a typo like
      // "jsonfile") must not silently degrade to memory, which would look like
      // durable storage while losing everything on restart.
      storage:
        pluginConfig.storage === "sqlite" || pluginConfig.storage === "json" || pluginConfig.storage === "log"
          ? pluginConfig.storage
          : "memory",
      sqlitePath: typeof pluginConfig.sqlitePath === "string" ? pluginConfig.sqlitePath : undefined,
      jsonPath: typeof pluginConfig.jsonPath === "string" ? pluginConfig.jsonPath : undefined,
      logPath: typeof pluginConfig.logPath === "string" ? pluginConfig.logPath : undefined,
      defaultPrincipal: typeof pluginConfig.defaultPrincipal === "string" ? pluginConfig.defaultPrincipal : undefined,
      permissionRules: Array.isArray(pluginConfig.permissionRules)
        ? (pluginConfig.permissionRules as PermissionRule[])
        : undefined,
    };
    const workspaceDir = (api.config as { workspaceDir?: string } | undefined)?.workspaceDir;
    let runtime: GraphRuntime | undefined;

    const rt = (): GraphRuntime => {
      if (!runtime) runtime = buildRuntime(config, workspaceDir, api.logger);
      return runtime;
    };

    // Every tool result (success AND error paths) leaves through the MCP
    // envelope; wrapping at registration keeps all seven handlers consistent.
    const registerMarshalledTool = (tool: {
      execute: (...args: any[]) => Promise<unknown>;
      [key: string]: unknown;
    }): void => {
      const original = tool.execute.bind(tool);
      api.registerTool({
        ...tool,
        execute: async (...args: any[]) => toToolResult(await original(...args)),
      });
    };

    registerMarshalledTool({
      name: "graph_write",
      description: "Write into the system graph under the governed write gate (schema, permission, invariant, conflict checks; full rollback on violation). Ops: add-node/add-edge/update-node/update-edge. No deletion — retire edges via update-edge status=archived.",
      parameters: graphWriteParams,
      async execute(_toolCallId: string, params: any) {
        try {
          const r = rt();
          const isAdd = (params?.op as string)?.startsWith("add-");
          const provenance = {
            actor: r.principal,
            action: isAdd ? "graph-write" : "graph-update",
            time: nowIso(),
            source: "tool:graph_write",
          };
          const guard = r.gate.guarded({ principal: r.principal });
          let entity: string;
          switch (params.op) {
            case "add-node": {
              const node: Node = { id: params.id, type: params.type, attrs: params.attrs, provenance };
              guard.addNode(node);
              entity = `node:${params.id}`;
              break;
            }
            case "add-edge": {
              const edge: Edge = {
                from: params.from,
                to: params.to,
                predicate: params.predicate,
                status: "active",
                ...(params.confidence !== undefined ? { confidence: params.confidence } : {}),
                provenance,
              };
              guard.addEdge(edge);
              entity = subjectOfEdge(params.from, params.to, params.predicate);
              break;
            }
            case "update-node":
              guard.updateNode(params.id, { attrs: params.attrs });
              entity = `node:${params.id}`;
              break;
            case "update-edge":
              guard.updateEdge(params.from, params.to, params.predicate, patchOf(params));
              entity = subjectOfEdge(params.from, params.to, params.predicate);
              break;
            default:
              return { error: `unknown op "${params?.op}"` };
          }
          guard.commit();
          return { ok: true, entity };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    registerMarshalledTool({
      name: "graph_query_subgraph",
      description: "Serialize an undirected neighborhood (±hops) around a center node into deterministic triples, optionally filtered by predicates/view with a maxTokens budget.",
      parameters: subgraphParams,
      async execute(_toolCallId: string, params: any) {
        try {
          const q: SubgraphQuery = {
            center: params.center,
            ...(params.hops !== undefined ? { hops: params.hops } : {}),
            ...(params.predicates !== undefined ? { predicates: params.predicates } : {}),
            ...(params.view !== undefined ? { view: params.view } : {}),
            ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
            ...(params.includeArchived !== undefined ? { includeArchived: params.includeArchived } : {}),
          };
          const result = serializeSubgraph(rt().store, q);
          return { triples: result.triples, text: result.text, truncated: result.truncated, edgesTraversed: result.edgesTraversed };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    registerMarshalledTool({
      name: "graph_lineage_walk",
      description: "Walk forward or backward lineage from a start node along state/lineage predicates (produces/derived-from/evidenced-by), cycle-safe and depth-limited.",
      parameters: lineageParams,
      async execute(_toolCallId: string, params: any) {
        try {
          const result = queryLineage(rt().store, {
            start: params.start,
            direction: params.direction as LineageDirection,
            ...(params.maxDepth !== undefined ? { maxDepth: params.maxDepth } : {}),
          });
          return { nodes: result.nodes, edges: result.edges };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    registerMarshalledTool({
      name: "graph_audit_read",
      description: "Read the append-only audit trail of governed writes (who/when/action/entity/before/after). Principals come from the plugin config, never from write payloads.",
      parameters: auditReadParams,
      async execute(_toolCallId: string, params: any) {
        try {
          return { entries: rt().audit.readAudit(params ?? {}) };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    registerMarshalledTool({
      name: "graph_query_multi",
      description:
        "Read-only: query subgraph sets around multiple center nodes at once — one block per center in query order (hop attribution stays per center), shared edges kept in every block, global maxTokens budget across the concatenated text. No writes.",
      parameters: queryMultiParams,
      async execute(_toolCallId: string, params: any) {
        try {
          const q: SubgraphSetQuery = {
            centers: params.centers,
            ...(params.hops !== undefined ? { hops: params.hops } : {}),
            ...(params.predicates !== undefined ? { predicates: params.predicates } : {}),
            ...(params.view !== undefined ? { view: params.view } : {}),
            ...(params.maxTokens !== undefined ? { maxTokens: params.maxTokens } : {}),
            ...(params.includeArchived !== undefined ? { includeArchived: params.includeArchived } : {}),
          };
          const result = querySubgraphs(rt().store, q);
          return {
            subgraphs: result.subgraphs,
            truncated: result.truncated,
            uniqueEdgesTraversed: result.uniqueEdgesTraversed,
            totalEdgesTraversed: result.totalEdgesTraversed,
          };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    registerMarshalledTool({
      name: "graph_community",
      description:
        "Read-only: list connected-component clusters over active typed edges (coarse community read — archived edges disconnect, directionality irrelevant, isolated nodes are size-1 components). No writes.",
      parameters: communityParams,
      async execute(_toolCallId: string, params: any) {
        try {
          return {
            communities: findCommunities(
              rt().store,
              params?.minimumSize !== undefined ? { minimumSize: params.minimumSize } : undefined
            ),
          };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    registerMarshalledTool({
      name: "graph_trace",
      description:
        "Evidence trace of one entity: its resident provenance (who created/imported it — updates never rewrite it) plus, with includeAudit, its full write history (every add/update incl. before/after). Pure read; an absent target returns found:false with a reason narrative, never throws.",
      parameters: graphTraceParams,
      async execute(_toolCallId: string, params: any) {
        try {
          const r = rt();
          if (params?.kind === "node") {
            return traceEvidence(r.store, { node: params.id }, traceOptsOf(r, params));
          }
          if (params?.kind === "edge") {
            if (!isEdgePredicate(params.predicate)) {
              return { error: `unregistered predicate "${params.predicate}"` };
            }
            return traceEvidence(r.store, { edge: { from: params.from, to: params.to, predicate: params.predicate } }, traceOptsOf(r, params));
          }
          return { error: `unknown kind "${params?.kind}"` };
        } catch (e) {
          return { error: (e as Error).message };
        }
      },
    });

    api.logger?.info?.("[claw-graph] plugin registered (7 tools)");
  },
});
