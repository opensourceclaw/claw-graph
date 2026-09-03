// claw-graph v0.2.0 — sqlite_store.test.ts: SqliteGraphStore (T2b)
//
// Covers: restart survival (cross-run), rollback does not persist,
// DuplicateWriteError shape parity, user_version downgrade guard,
// :memory: + path dual form, edge status/confidence round-trip.
//
// Licensed under the Apache License, Version 2.0

import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SqliteGraphStore } from "../src/sqlite_store";
import { DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import { DuplicateWriteError } from "../src/store";
import type { Edge, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "role:ArchitectAgent", action: "import", time: "2026-09-03T10:00:00Z" };

function node(id: string, type: Node["type"] = "task"): Node {
  return { id, type, attrs: { name: id }, provenance: prov };
}
function edge(from: string, to: string, predicate: Edge["predicate"]): Edge {
  return { from, to, predicate, status: "active", provenance: prov };
}

function writeSample(store: SqliteGraphStore): void {
  const tx = store.beginTx();
  tx.addNode(node("task-1"));
  tx.addNode(node("task-2"));
  tx.addNode(node("agent-a", "agent"));
  tx.addEdge(edge("task-1", "task-2", "depends-on"));
  tx.updateEdge("task-1", "task-2", "depends-on", { status: "archived", confidence: 0.9 });
  tx.commit();
}

let tempDir: string | undefined;

afterEach(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

function tempDbPath(): string {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-graph-sqlite-"));
  return path.join(tempDir, "graph.db");
}

describe("SqliteGraphStore basics", () => {
  it("supports :memory: dual form", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    writeSample(store);
    expect([...store.nodes()].map((n) => n.id).sort()).toEqual(["agent-a", "task-1", "task-2"]);
    expect([...store.edges()]).toHaveLength(1);
    store.close();
  });

  it("persists across reopen — cross-run survival (path form)", () => {
    const dbPath = tempDbPath();
    const first = new SqliteGraphStore({ path: dbPath });
    writeSample(first);
    first.close();

    const second = new SqliteGraphStore({ path: dbPath });
    const nodes = [...second.nodes()].map((n) => n.id).sort();
    expect(nodes).toEqual(["agent-a", "task-1", "task-2"]);
    const archived = second.getEdge("task-1", "task-2", "depends-on");
    expect(archived).toBeDefined();
    expect(archived!.status).toBe("archived");
    expect(archived!.confidence).toBe(0.9);
    expect(second.getNode("agent-a")!.type).toBe("agent");
    second.close();
  });

  it("rolled-back writes do not hit disk", () => {
    const dbPath = tempDbPath();
    const first = new SqliteGraphStore({ path: dbPath });
    const tx = first.beginTx();
    tx.addNode(node("task-ghost"));
    tx.addNode(node("task-real"));
    tx.rollback();
    // commit a real write afterwards to prove the file is usable
    const tx2 = first.beginTx();
    tx2.addNode(node("task-real"));
    tx2.commit();
    first.close();

    const second = new SqliteGraphStore({ path: dbPath });
    expect(second.getNode("task-ghost")).toBeUndefined();
    expect(second.getNode("task-real")).toBeDefined();
    second.close();
  });

  it("DuplicateWriteError shape parity with InMemory", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const tx = store.beginTx();
    tx.addNode(node("task-dup"));
    expect(() => tx.addNode(node("task-dup"))).toThrowError(DuplicateWriteError);
    expect(() => tx.addNode(node("task-dup"))).toThrowError('node "task-dup" already exists');
    tx.addEdge(edge("task-dup", "task-x", "depends-on"));
    expect(() => tx.addEdge(edge("task-dup", "task-x", "depends-on"))).toThrowError(
      "edge task-dup -depends-on-> task-x already exists"
    );
    tx.rollback();
    store.close();
  });

  it("rejects updates of missing entities with the in-memory error text", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const tx = store.beginTx();
    expect(() => tx.updateNode("nope", { attrs: {} })).toThrowError('node "nope" does not exist');
    expect(() => tx.updateEdge("a", "b", "depends-on", { status: "archived" })).toThrowError(
      "edge a -depends-on-> b does not exist"
    );
    tx.rollback();
    store.close();
  });

  it("guards against opening a newer schema (user_version downgrade)", () => {
    const dbPath = tempDbPath();
    const first = new SqliteGraphStore({ path: dbPath });
    first.close();
    const DatabaseCtor = require("better-sqlite3") as typeof import("better-sqlite3");
    const raw = new DatabaseCtor(dbPath);
    raw.pragma("user_version = 99");
    raw.close();
    expect(() => new SqliteGraphStore({ path: dbPath })).toThrowError(/newer than/);
  });

  it("throws when constructed without path or db", () => {
    expect(() => new SqliteGraphStore({} as never)).toThrowError(/path.*db|db.*path/);
  });
});

describe("SqliteGraphStore + governed gate interplay", () => {
  it("works behind GovernedWriteGate", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const ALLOW_ALL = [{ id: "ALL", principal: "*", subject: "*", action: "*", allowed: true }];
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    const ctx = { principal: "role:ArchitectAgent" };
    gate.guarded(ctx).addNode(node("t1")).addNode(node("t2")).commit();
    expect(store.getNode("t1")).toBeDefined();
    store.close();
  });
});
