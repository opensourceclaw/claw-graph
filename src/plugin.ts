// claw-graph v0.1.0 — openclaw plugin kit scaffold (kind: graph)
//
// Placeholder entry: the plugin contract surface (tools) is intentionally
// empty for the MVP — the graph core is consumed as a library first.
// Real tool wiring lands with a later milestone (0.4 adapter milestone).
//
// Licensed under the Apache License, Version 2.0

export interface ClawGraphToolDefinition {
  name: string;
}

export interface ClawGraphPluginDefinition {
  id: string;
  kind: string;
  name: string;
  version: string;
  description: string;
  capabilities: string[];
  tools: ClawGraphToolDefinition[];
}

export const PLUGIN_ID = "claw-graph";

export function createPlugin(): ClawGraphPluginDefinition {
  return {
    id: PLUGIN_ID,
    kind: "graph",
    name: "Claw System Graph",
    version: "0.2.0",
    description: "Umbrella system-graph storage/runtime: task-organization, agent-coordination, and state/lineage views with typed edges, subgraph serialization, provenance, and governed evolution",
    capabilities: ["graph-store", "graph-query", "graph-evolve"],
    tools: [],
  };
}
