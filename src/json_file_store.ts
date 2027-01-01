// claw-graph v0.17.0 — JSON file-backed GraphStore
//
// Zero third-party dependencies. Wraps InMemoryGraphStore (the reference
// implementation) and persists a versioned snapshot after every successful
// commit, so all transaction / uniqueness / undo semantics are inherited
// rather than re-implemented.
//
// Commit ordering (review B1): write tmp -> rename -> inner.commit. A persisted
// commit means memory and disk agree; a failed write rolls the transaction back
// and throws, so the caller can never mistake a lost write for a successful one.
//
// Licensed under the Apache License, Version 2.0

import fs from "node:fs";
import path from "node:path";

import { dumpGraph, loadGraph } from "./dump";
import type { GraphDump } from "./dump";
import type { Edge, EdgePredicate, Node, NodeId } from "./model";
import { InMemoryGraphStore } from "./store";
import type { EdgePatch, GraphStore, GraphTransaction, NodePatch } from "./store";

export const JSON_STORE_FORMAT = "claw-graph-json";
export const JSON_STORE_VERSION = 1;

interface JsonStoreFile extends GraphDump {
  format: typeof JSON_STORE_FORMAT;
  version: number;
}

export interface JsonFileGraphStoreOptions {
  /** Snapshot file path. Parent directories are created on first write. */
  path: string;
  /** Optional warning sink (load/store problems). Silent when omitted. */
  onWarn?: (message: string) => void;
  /** Clock override for the corrupt-backup filename (tests). */
  now?: () => number;
  /**
   * fsync the snapshot before rename. Default true.
   * Set false only if you accept that a power loss may lose recent commits
   * (this was the v0.17 behavior, and the comment claiming "durable" was a bug).
   */
  fsync?: boolean;
}

export class JsonFileGraphStore implements GraphStore {
  private readonly inner: InMemoryGraphStore;
  private readonly file: string;
  private readonly onWarn?: (message: string) => void;
  private readonly now: () => number;
  private readonly fsync: boolean;

  constructor(opts: JsonFileGraphStoreOptions) {
    if (!opts?.path) throw new Error("JsonFileGraphStore requires a path");
    this.file = opts.path;
    this.onWarn = opts.onWarn;
    this.now = opts.now ?? Date.now;
    // v0.18.0 (design v0.18 §2.3, C-2a): fsync is ON by default. The v0.17
    // behavior (no fsync while the commit comment claimed "Disk is durable")
    // was the bug; opting out is now an explicit, documented choice.
    this.fsync = opts.fsync !== false;
    this.inner = new InMemoryGraphStore();
    this.load();
  }

  // ── GraphReader ────────────────────────────────────────────────────────
  getNode(id: NodeId): Node | undefined {
    return this.inner.getNode(id);
  }
  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined {
    return this.inner.getEdge(from, to, predicate);
  }

  // ── enumeration ────────────────────────────────────────────────────────
  nodes(): Iterable<Node> {
    return this.inner.nodes();
  }
  edges(): Iterable<Edge> {
    return this.inner.edges();
  }
  outEdges(id: NodeId): Iterable<Edge> {
    return this.inner.outEdges(id);
  }
  inEdges(id: NodeId): Iterable<Edge> {
    return this.inner.inEdges(id);
  }

  // ── transactions ───────────────────────────────────────────────────────
  /**
   * Delegates to the inner store so write semantics are identical, then
   * swaps `commit` for a version that persists BEFORE making the write
   * permanent.
   */
  beginTx(): GraphTransaction {
    const inner = this.inner.beginTx();
    const outer = this;

    const wrapped: GraphTransaction = {
      addNode: (node) => inner.addNode(node),
      addEdge: (edge) => inner.addEdge(edge),
      updateNode: (id: NodeId, patch: NodePatch) => inner.updateNode(id, patch),
      updateEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch) =>
        inner.updateEdge(from, to, predicate, patch),
      getNode: (id: NodeId) => inner.getNode(id),
      getEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate) => inner.getEdge(from, to, predicate),
      commit: () => {
        // 1) Persist first. If this throws the in-memory tx is rolled back and
        //    the caller sees the failure — memory never diverges from disk.
        try {
          outer.persist();
        } catch (error) {
          inner.rollback();
          throw error;
        }
        // 2) Snapshot is on disk; make it permanent in memory. Since v0.18.0
        //    the snapshot is fsynced before the rename by default (opts.fsync);
        //    opts.fsync === false restores the v0.17 no-fsync behavior at the
        //    caller's risk — a power loss may lose recent commits. (The v0.17
        //    comment here claimed "Disk is durable" while persist() never
        //    fsynced — that was the bug; design v0.18 §2.3 records the fix.)
        inner.commit();
      },
      rollback: () => inner.rollback(),
    };
    return wrapped;
  }

  // ── internals ──────────────────────────────────────────────────────────

  /** Atomically replace the snapshot file with the current graph. */
  private persist(): void {
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });

    const payload: JsonStoreFile = {
      format: JSON_STORE_FORMAT,
      version: JSON_STORE_VERSION,
      ...dumpGraph(this.inner),
    };

    const tmp = `${this.file}.tmp`;
    try {
      const buf = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
      if (this.fsync) {
        // v0.18.0 (C-2a): fsync the snapshot BEFORE the rename — process-crash
        // durability for a committed write. Explicit fd write (not
        // writeFileSync) so the fsync targets the very bytes just written.
        const fd = fs.openSync(tmp, "w");
        try {
          let written = 0;
          while (written < buf.length) {
            written += fs.writeSync(fd, buf, written, buf.length - written);
          }
          fs.fsyncSync(fd);
        } finally {
          fs.closeSync(fd);
        }
      } else {
        fs.writeFileSync(tmp, buf);
      }
      fs.renameSync(tmp, this.file);
    } catch (error) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // best effort; the previous snapshot is untouched
      }
      throw error;
    }
  }

  /**
   * Load the snapshot, or start empty. Never throws: a corrupt or
   * future-versioned file is moved aside (`.corrupt-<ts>`) and reported, so a
   * bad snapshot cannot stop the plugin from starting.
   */
  private load(): void {
    if (!fs.existsSync(this.file)) return;

    let raw: unknown;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch (error) {
      this.quarantine(`unreadable (${String(error)})`);
      return;
    }

    const record = raw as Partial<JsonStoreFile>;
    if (record?.format !== JSON_STORE_FORMAT) {
      this.quarantine(`unknown format ${String(record?.format)}`);
      return;
    }
    if (record.version !== JSON_STORE_VERSION) {
      this.quarantine(`unsupported version ${String(record.version)}`);
      return;
    }
    if (!Array.isArray(record.nodes) || !Array.isArray(record.edges)) {
      this.quarantine("nodes/edges are not arrays");
      return;
    }

    try {
      loadGraph(this.inner, { nodes: record.nodes, edges: record.edges });
    } catch (error) {
      this.quarantine(`load failed (${String(error)})`);
    }
  }

  /** Move the bad file aside and warn; the store continues empty. */
  private quarantine(reason: string): void {
    const backup = `${this.file}.corrupt-${this.now()}`;
    try {
      fs.renameSync(this.file, backup);
      this.onWarn?.(`[claw-graph] snapshot ${reason}; moved to ${backup} and started empty`);
    } catch (error) {
      this.onWarn?.(
        `[claw-graph] snapshot ${reason}; could not move aside (${String(error)}); started empty`,
      );
    }
  }
}
