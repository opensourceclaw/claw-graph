// claw-graph v0.1.0 — pi agent adapter scaffold (placeholder)
//
// package.json exports "./pi" points here. The MVP ships a type/stub surface
// only; real AgentTool wiring (graph store/query for pi agents) lands with a
// later milestone.
//
// Licensed under the Apache License, Version 2.0

export interface PiGraphAdapterStub {
  kind: "claw-graph-pi-adapter";
  status: "scaffold";
  pluginId: string;
  /** Number of AgentTools currently exposed (0 until wired). */
  toolCount: number;
}

export function createPiAdapter(): PiGraphAdapterStub {
  return { kind: "claw-graph-pi-adapter", status: "scaffold", pluginId: "claw-graph", toolCount: 0 };
}
