// claw-graph v0.1.0 — GraphStore interface + in-memory implementation with undo-log transactions
//
// Persistence boundary: 0.3 milestones plug a file/sqlite backend behind the same interface.
// Undo log doubles as the future audit trail (charter milestone 0.3 provenance/audit).
//
// Licensed under the Apache License, Version 2.0

import { edgeKey } from "./model";
import type { Edge, EdgePredicate, Node, NodeId } from "./model";

/** Read view of the graph (used by gate checks and queries). */
export interface GraphReader {
  getNode(id: NodeId): Node | undefined;
  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined;
}

export interface GraphStore extends GraphReader {
  /** Open a transaction. Only one transaction may be open at a time. */
  beginTx(): GraphTransaction;
  /** All nodes (v0.2 addition: dump/import + sqlite restore verification need node enumeration). */
  nodes(): Iterable<Node>;
  /** All edges (active and archived). */
  edges(): Iterable<Edge>;
  /** Edges originating at id. */
  outEdges(id: NodeId): Iterable<Edge>;
  /** Edges terminating at id (backward lineage without materialized inverse edges). */
  inEdges(id: NodeId): Iterable<Edge>;
}

export type NodePatch = { attrs: Record<string, unknown> };
export type EdgePatch = Partial<Pick<Edge, "status" | "confidence">>;

export interface GraphTransaction extends GraphReader {
  /** Writes are applied immediately (visible to later checks in the same tx). */
  addNode(node: Node): void;
  addEdge(edge: Edge): void;
  updateNode(id: NodeId, patch: NodePatch): void;
  updateEdge(from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch): void;
  /** Apply the tx permanently. */
  commit(): void;
  /** Undo every staged write, in reverse order. */
  rollback(): void;
}

export class DuplicateWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DuplicateWriteError";
  }
}

type UndoOp =
  | { kind: "add-node"; id: NodeId }
  | { kind: "add-edge"; key: string }
  | { kind: "update-node"; id: NodeId; prev: Node }
  | { kind: "update-edge"; key: string; prev: Edge };

interface TxState {
  undoLog: UndoOp[];
}

/**
 * In-memory GraphStore: Map of nodes + from/to edge indexes + (from,to,predicate)
 * uniqueness. Direct low-level writes throw on uniqueness violation; use the
 * governed write gate (src/gate.ts) as the normal entry point.
 */
export class InMemoryGraphStore implements GraphStore {
  private readonly nodeById = new Map<NodeId, Node>();
  private readonly edgeByKey = new Map<string, Edge>();
  /** Indexes store edge keys only; edgeByKey stays the single source of truth. */
  private readonly outIndex = new Map<NodeId, string[]>();
  private readonly inIndex = new Map<NodeId, string[]>();
  private openTx: TxState | undefined;

  beginTx(): GraphTransaction {
    if (this.openTx) {
      throw new Error("a transaction is already open; commit or rollback it first");
    }
    this.openTx = { undoLog: [] };
    const tx = this.openTx;

    return {
      addNode: (node: Node) => this.txAddNode(tx, node),
      addEdge: (edge: Edge) => this.txAddEdge(tx, edge),
      updateNode: (id: NodeId, patch: NodePatch) => this.txUpdateNode(tx, id, patch),
      updateEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch) =>
        this.txUpdateEdge(tx, from, to, predicate, patch),
      getNode: (id: NodeId) => this.getNode(id),
      getEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate) => this.getEdge(from, to, predicate),
      commit: () => this.commit(tx),
      rollback: () => this.rollback(tx),
    };
  }

  getNode(id: NodeId): Node | undefined {
    return this.nodeById.get(id);
  }

  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined {
    return this.edgeByKey.get(edgeKey(from, to, predicate));
  }

  *nodes(): Iterable<Node> {
    for (const n of this.nodeById.values()) yield n;
  }

  *edges(): Iterable<Edge> {
    for (const e of this.edgeByKey.values()) yield e;
  }

  *outEdges(id: NodeId): Iterable<Edge> {
    for (const key of this.outIndex.get(id) ?? []) {
      const e = this.edgeByKey.get(key);
      if (e) yield e;
    }
  }

  *inEdges(id: NodeId): Iterable<Edge> {
    for (const key of this.inIndex.get(id) ?? []) {
      const e = this.edgeByKey.get(key);
      if (e) yield e;
    }
  }

  // ── Private tx internals ───────────────────────────────────────────────

  private txAddNode(tx: TxState, node: Node): void {
    if (this.nodeById.has(node.id)) {
      throw new DuplicateWriteError(`node "${node.id}" already exists`);
    }
    this.nodeById.set(node.id, node);
    tx.undoLog.push({ kind: "add-node", id: node.id });
  }

  private txAddEdge(tx: TxState, edge: Edge): void {
    const key = edgeKey(edge.from, edge.to, edge.predicate);
    if (this.edgeByKey.has(key)) {
      throw new DuplicateWriteError(`edge ${edge.from} -${edge.predicate}-> ${edge.to} already exists`);
    }
    this.edgeByKey.set(key, edge);
    this.pushIndexKey(this.outIndex, edge.from, key);
    this.pushIndexKey(this.inIndex, edge.to, key);
    tx.undoLog.push({ kind: "add-edge", key });
  }

  private txUpdateNode(tx: TxState, id: NodeId, patch: NodePatch): void {
    const prev = this.nodeById.get(id);
    if (!prev) {
      throw new DuplicateWriteError(`node "${id}" does not exist`);
    }
    this.nodeById.set(id, { ...prev, attrs: patch.attrs });
    tx.undoLog.push({ kind: "update-node", id, prev });
  }

  private txUpdateEdge(tx: TxState, from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch): void {
    const key = edgeKey(from, to, predicate);
    const prev = this.edgeByKey.get(key);
    if (!prev) {
      throw new DuplicateWriteError(`edge ${from} -${predicate}-> ${to} does not exist`);
    }
    this.edgeByKey.set(key, { ...prev, ...patch });
    tx.undoLog.push({ kind: "update-edge", key, prev });
  }

  private commit(tx: TxState): void {
    if (this.openTx !== tx) return;
    tx.undoLog = [];
    this.openTx = undefined;
  }

  private rollback(tx: TxState): void {
    if (this.openTx !== tx) return;
    for (let i = tx.undoLog.length - 1; i >= 0; i--) {
      const op = tx.undoLog[i];
      switch (op.kind) {
        case "add-node":
          this.nodeById.delete(op.id);
          break;
        case "add-edge":
          this.deleteEdge(op.key);
          break;
        case "update-node":
          this.nodeById.set(op.id, op.prev);
          break;
        case "update-edge":
          this.edgeByKey.set(op.key, op.prev);
          break;
      }
    }
    tx.undoLog = [];
    this.openTx = undefined;
  }

  private deleteEdge(key: string): void {
    const e = this.edgeByKey.get(key);
    if (!e) return;
    this.edgeByKey.delete(key);
    this.removeIndexKey(this.outIndex, e.from, key);
    this.removeIndexKey(this.inIndex, e.to, key);
  }

  private pushIndexKey(idx: Map<NodeId, string[]>, id: NodeId, key: string): void {
    const list = idx.get(id);
    if (list) list.push(key);
    else idx.set(id, [key]);
  }

  private removeIndexKey(idx: Map<NodeId, string[]>, id: NodeId, key: string): void {
    const list = idx.get(id);
    if (!list) return;
    const next = list.filter((k) => k !== key);
    if (next.length > 0) idx.set(id, next);
    else idx.delete(id);
  }
}
