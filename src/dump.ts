// claw-graph v0.2.0 — dump.ts: backend-agnostic import/export primitives
//
// Design D4/T4: GraphDump is plain data (JSON.stringify-able), so file-based
// archiving falls out for free without a dedicated file backend. transfer
// between stores (InMemory <-> sqlite) = loadGraph(dst, dumpGraph(src)).
// loadGraph deliberately bypasses the governed gate — importing is an admin
// action; the caller owns authorization (the 0.4 governance layer may wrap).
//
// Licensed under the Apache License, Version 2.0

import { DuplicateWriteError } from "./store";
import type { GraphStore, GraphTransaction } from "./store";
import type { Edge, Node } from "./model";

export interface GraphDump {
  nodes: Node[];
  edges: Edge[];
}

export function dumpGraph(src: GraphStore): GraphDump {
  return { nodes: [...src.nodes()], edges: [...src.edges()] };
}

export interface LoadGraphOptions {
  /** When true, existing entities are updated in place instead of failing on conflict. */
  upsert?: boolean;
}

export function loadGraph(dst: GraphStore, dump: GraphDump, opts: LoadGraphOptions = {}): void {
  const tx = dst.beginTx();
  try {
    for (const node of dump.nodes) {
      loadNode(tx, node, opts);
    }
    for (const edge of dump.edges) {
      loadEdge(tx, edge, opts);
    }
    tx.commit();
  } catch (e) {
    tx.rollback();
    throw e;
  }
}

function loadNode(tx: GraphTransaction, node: Node, opts: LoadGraphOptions): void {
  try {
    tx.addNode(node);
  } catch (e) {
    if (opts.upsert && e instanceof DuplicateWriteError) {
      const cur = tx.getNode(node.id);
      if (cur) {
        tx.updateNode(node.id, { attrs: node.attrs });
        return;
      }
    }
    throw e;
  }
}

function loadEdge(tx: GraphTransaction, edge: Edge, opts: LoadGraphOptions): void {
  try {
    tx.addEdge(edge);
  } catch (e) {
    if (opts.upsert && e instanceof DuplicateWriteError) {
      const cur = tx.getEdge(edge.from, edge.to, edge.predicate);
      if (cur) {
        const patch: { status: Edge["status"]; confidence?: number } = { status: edge.status };
        if (edge.confidence !== undefined) patch.confidence = edge.confidence;
        tx.updateEdge(edge.from, edge.to, edge.predicate, patch);
        return;
      }
    }
    throw e;
  }
}
