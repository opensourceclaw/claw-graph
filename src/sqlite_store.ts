// claw-graph v0.2.0 — SqliteGraphStore: durable backend behind the GraphStore interface
//
// Native isolation (design D1): this file is the ONLY module that touches
// better-sqlite3. The core entry (src/index.ts) never imports it; consumers
// reach it via the "./sqlite" subpath. better-sqlite3 is an optional peer —
// loading is lazy (constructor time), so importing this module in a clean
// environment is safe and constructing without the package installed throws
// a semantic error pointing at the install command.
//
// Transaction mapping (design §1.3): GraphTransaction maps 1:1 onto sqlite
// BEGIN IMMEDIATE / COMMIT / ROLLBACK; the database transaction replaces the
// in-memory undo log. commit() is synchronous, so a commit IS persistence —
// reopening the same file restores the graph (no separate save step).
//
// Licensed under the Apache License, Version 2.0

import type { Edge, EdgePredicate, Node, NodeId } from "./model";
import { DuplicateWriteError } from "./store";
import type { EdgePatch, GraphStore, GraphTransaction, NodePatch } from "./store";
import type { Database } from "better-sqlite3";

type DatabaseConstructor = typeof import("better-sqlite3");

const SCHEMA_VERSION = 1;
const MISSING_MODULE_HINT = "run: npm i better-sqlite3@^12";

const DDL = `
CREATE TABLE IF NOT EXISTS nodes (
  id         TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  attrs      TEXT NOT NULL,     -- JSON
  provenance TEXT NOT NULL      -- JSON {actor, action, time}
);
CREATE TABLE IF NOT EXISTS edges (
  from_id    TEXT NOT NULL,
  to_id      TEXT NOT NULL,
  predicate  TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',
  confidence REAL,
  provenance TEXT NOT NULL,     -- JSON
  PRIMARY KEY (from_id, to_id, predicate)
);
CREATE INDEX IF NOT EXISTS idx_edges_from ON edges(from_id);
CREATE INDEX IF NOT EXISTS idx_edges_to   ON edges(to_id);
`;

interface RowNode {
  id: string;
  type: Node["type"];
  attrs: string;
  provenance: string;
}

interface RowEdge {
  from_id: string;
  to_id: string;
  predicate: string;
  status: string;
  confidence: number | null;
  provenance: string;
}

/** Lazy native loader, separated so the failure mode is testable. */
export function loadBetterSqlite3(): DatabaseConstructor {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require("better-sqlite3") as DatabaseConstructor;
  } catch {
    throw new Error(`SqliteGraphStore requires the optional peer 'better-sqlite3' — ${MISSING_MODULE_HINT}`);
  }
}

export interface SqliteGraphStoreOptions {
  /** Open (or create) the database file at this path. */
  path?: string;
  /** Share an existing connection (e.g. to co-locate the audit store on the same file). */
  db?: Database;
  /** @internal test seam — overrides the native loader (R1 clean-environment path). */
  loader?: () => DatabaseConstructor;
}

export class SqliteGraphStore implements GraphStore {
  private readonly db: Database;
  private openTx = false;

  constructor(opts: SqliteGraphStoreOptions) {
    if (opts.db) {
      this.db = opts.db;
    } else if (opts.path !== undefined) {
      let DatabaseCtor: DatabaseConstructor;
      try {
        DatabaseCtor = (opts.loader ?? loadBetterSqlite3)();
      } catch {
        throw new Error(`SqliteGraphStore requires the optional peer 'better-sqlite3' — ${MISSING_MODULE_HINT}`);
      }
      this.db = new DatabaseCtor(opts.path);
    } else {
      throw new Error("SqliteGraphStore requires either { path } or { db }");
    }

    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");
    this.db.pragma("foreign_keys = ON");

    const version = this.db.pragma("user_version", { simple: true }) as number;
    if (version > SCHEMA_VERSION) {
      this.db.close();
      throw new Error(
        `database schema version ${version} is newer than claw-graph ${SCHEMA_VERSION} supports; upgrade the library before opening this file`
      );
    }
    this.db.exec(DDL);
    if (version < SCHEMA_VERSION) {
      this.db.pragma(`user_version = ${SCHEMA_VERSION}`);
    }
  }

  /** Shared connection handle — lets co-located stores (e.g. SqliteAuditStore) write the same file. */
  dbHandle(): Database {
    return this.db;
  }

  close(): void {
    this.db.close();
  }

  beginTx(): GraphTransaction {
    if (this.openTx) {
      throw new Error("a transaction is already open; commit or rollback it first");
    }
    this.db.exec("BEGIN IMMEDIATE");
    this.openTx = true;
    const self = this;
    return {
      addNode: (node: Node) => self.txAddNode(node),
      addEdge: (edge: Edge) => self.txAddEdge(edge),
      updateNode: (id: NodeId, patch: NodePatch) => self.txUpdateNode(id, patch),
      updateEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch) =>
        self.txUpdateEdge(from, to, predicate, patch),
      getNode: (id: NodeId) => self.getNode(id),
      getEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate) => self.getEdge(from, to, predicate),
      commit: () => self.commitTx(),
      rollback: () => self.rollbackTx(),
    };
  }

  getNode(id: NodeId): Node | undefined {
    const row = this.db.prepare("SELECT id, type, attrs, provenance FROM nodes WHERE id = ?").get(id) as
      | RowNode
      | undefined;
    return row ? parseNode(row) : undefined;
  }

  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined {
    const row = this.db.prepare("SELECT * FROM edges WHERE from_id = ? AND to_id = ? AND predicate = ?").get(from, to, predicate) as
      | RowEdge
      | undefined;
    return row ? parseEdge(row) : undefined;
  }

  *nodes(): Iterable<Node> {
    const rows = this.db.prepare("SELECT id, type, attrs, provenance FROM nodes ORDER BY id").all() as RowNode[];
    for (const row of rows) yield parseNode(row);
  }

  *edges(): Iterable<Edge> {
    const rows = this.db.prepare("SELECT * FROM edges ORDER BY from_id, to_id, predicate").all() as RowEdge[];
    for (const row of rows) yield parseEdge(row);
  }

  *outEdges(id: NodeId): Iterable<Edge> {
    const rows = this.db.prepare("SELECT * FROM edges WHERE from_id = ? ORDER BY to_id, predicate").all(id) as RowEdge[];
    for (const row of rows) yield parseEdge(row);
  }

  *inEdges(id: NodeId): Iterable<Edge> {
    const rows = this.db.prepare("SELECT * FROM edges WHERE to_id = ? ORDER BY from_id, predicate").all(id) as RowEdge[];
    for (const row of rows) yield parseEdge(row);
  }

  // ── Transaction internals ──────────────────────────────────────────────

  private txAddNode(node: Node): void {
    if (this.getNode(node.id)) {
      throw new DuplicateWriteError(`node "${node.id}" already exists`);
    }
    this.db
      .prepare("INSERT INTO nodes (id, type, attrs, provenance) VALUES (?, ?, ?, ?)")
      .run(node.id, node.type, JSON.stringify(node.attrs), JSON.stringify(node.provenance));
  }

  private txAddEdge(edge: Edge): void {
    if (this.getEdge(edge.from, edge.to, edge.predicate)) {
      throw new DuplicateWriteError(`edge ${edge.from} -${edge.predicate}-> ${edge.to} already exists`);
    }
    this.db
      .prepare("INSERT INTO edges (from_id, to_id, predicate, status, confidence, provenance) VALUES (?, ?, ?, ?, ?, ?)")
      .run(
        edge.from,
        edge.to,
        edge.predicate,
        edge.status,
        edge.confidence ?? null,
        JSON.stringify(edge.provenance)
      );
  }

  private txUpdateNode(id: NodeId, patch: NodePatch): void {
    const row = this.db.prepare("SELECT attrs FROM nodes WHERE id = ?").get(id);
    if (!row) {
      throw new DuplicateWriteError(`node "${id}" does not exist`);
    }
    this.db.prepare("UPDATE nodes SET attrs = ? WHERE id = ?").run(JSON.stringify(patch.attrs), id);
  }

  private txUpdateEdge(from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch): void {
    const row = this.db.prepare("SELECT from_id FROM edges WHERE from_id = ? AND to_id = ? AND predicate = ?").get(from, to, predicate);
    if (!row) {
      throw new DuplicateWriteError(`edge ${from} -${predicate}-> ${to} does not exist`);
    }
    const sets: string[] = [];
    const values: unknown[] = [];
    if (patch.status !== undefined) {
      sets.push("status = ?");
      values.push(patch.status);
    }
    if (patch.confidence !== undefined) {
      sets.push("confidence = ?");
      values.push(patch.confidence);
    }
    if (sets.length > 0) {
      values.push(from, to, predicate);
      this.db.prepare(`UPDATE edges SET ${sets.join(", ")} WHERE from_id = ? AND to_id = ? AND predicate = ?`).run(...values);
    }
  }

  private commitTx(): void {
    try {
      this.db.exec("COMMIT");
    } finally {
      this.openTx = false;
    }
  }

  private rollbackTx(): void {
    try {
      this.db.exec("ROLLBACK");
    } catch {
      // nothing to roll back (already committed/rolled back) — mirror InMemory no-op
    } finally {
      this.openTx = false;
    }
  }
}

function parseNode(row: RowNode): Node {
  return {
    id: row.id,
    type: row.type,
    attrs: JSON.parse(row.attrs) as Record<string, unknown>,
    provenance: JSON.parse(row.provenance),
  };
}

function parseEdge(row: RowEdge): Edge {
  return {
    from: row.from_id,
    to: row.to_id,
    predicate: row.predicate as Edge["predicate"],
    status: row.status as Edge["status"],
    ...(row.confidence !== null ? { confidence: row.confidence } : {}),
    provenance: JSON.parse(row.provenance),
  };
}
