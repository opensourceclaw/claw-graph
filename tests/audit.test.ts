// claw-graph v0.2.0 — audit.test.ts: audit trail model + stores (T3a/T3b)
//
// T3a: AuditEntry shape, monotonic seq/time, InMemoryAuditStore filters.
// T3b: SqliteAuditStore (same file db, restart survival) + GovernedWriteGate
// 4th-arg wiring: all 5 op kinds recorded, rollback/violation -> zero entries,
// principal === ctx.principal, update before != after for node AND edge.
//
// Licensed under the Apache License, Version 2.0

import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { InMemoryAuditStore, SqliteAuditStore } from "../src/audit";
import { DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import { SqliteGraphStore } from "../src/sqlite_store";
import type { Edge, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "role:ArchitectAgent", action: "add", time: "2026-09-03T10:00:00Z" };
const ALLOW_ALL = [{ id: "ALL", principal: "*", subject: "*", action: "*", allowed: true }];
const ctx = { principal: "role:ArchitectAgent" };

function node(id: string, type: Node["type"] = "task", name = id): Node {
  return { id, type, attrs: { name }, provenance: prov };
}
function edge(from: string, to: string, predicate: Edge["predicate"]): Edge {
  return { from, to, predicate, status: "active", provenance: prov };
}

let tempDir: string | undefined;
afterEach(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});
function tempDbPath(): string {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-graph-audit-"));
  return path.join(tempDir, "audit.db");
}

describe("InMemoryAuditStore (T3a)", () => {
  it("assigns monotonic seq and ISO time on append", () => {
    const audit = new InMemoryAuditStore();
    const a1 = audit.append({ principal: "p1", action: "add-node", entity: "node:n1", after: { attrs: { name: "x" } } });
    const a2 = audit.append({ principal: "p1", action: "add-node", entity: "node:n2" });
    expect(a1.seq).toBe(1);
    expect(a2.seq).toBe(2);
    expect(a1.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(a2.time >= a1.time).toBe(true);
    expect(audit.readAudit()).toHaveLength(2);
  });

  it("filters by principal / action / entity glob / time range / limit", () => {
    const audit = new InMemoryAuditStore();
    const t0 = new Date(Date.now() - 5000).toISOString();
    audit.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:task-1" });
    audit.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:task-2" });
    audit.append({ principal: "agent:jarvis", action: "add-edge", entity: "edge:a:b:depends-on" });
    audit.append({ principal: "role:ArchitectAgent", action: "update-node", entity: "node:task-1", before: { attrs: { name: "a" } }, after: { attrs: { name: "b" } } });
    const t1 = new Date().toISOString();

    expect(audit.readAudit({ principal: "agent:jarvis" })).toHaveLength(1);
    expect(audit.readAudit({ action: "add-node" })).toHaveLength(2);
    expect(audit.readAudit({ entity: "node:task-*" })).toHaveLength(3);
    expect(audit.readAudit({ entity: "edge:*" })).toHaveLength(1);
    expect(audit.readAudit({ from: t0, to: t1 })).toHaveLength(4);
    expect(audit.readAudit({ from: t0 })).toHaveLength(4);
    expect(audit.readAudit({ limit: 2 })).toHaveLength(2);
    expect(audit.readAudit({ principal: "nobody" })).toHaveLength(0);
  });
});

describe("SqliteAuditStore (T3b)", () => {
  it("persists across reopen", () => {
    const dbPath = tempDbPath();
    const store1 = new SqliteGraphStore({ path: dbPath });
    const audit1 = new SqliteAuditStore(store1.dbHandle());
    audit1.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:n1" });
    store1.close();

    const store2 = new SqliteGraphStore({ path: dbPath });
    const audit2 = new SqliteAuditStore(store2.dbHandle());
    const rows = audit2.readAudit();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:n1" });
    expect(typeof rows[0].seq).toBe("number");
    expect(rows[0].time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    store2.close();
  });

  it("keeps the in-memory filter contract (entity globs + limit)", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const audit = new SqliteAuditStore(store.dbHandle());
    audit.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:task-1" });
    audit.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:task-2" });
    audit.append({ principal: "agent:jarvis", action: "add-edge", entity: "edge:a:b:depends-on" });

    expect(audit.readAudit({ entity: "node:task-*" })).toHaveLength(2);
    expect(audit.readAudit({ principal: "agent:jarvis" })).toHaveLength(1);
    expect(audit.readAudit({ action: "add-edge" })).toHaveLength(1);
    expect(audit.readAudit({ limit: 2 })).toHaveLength(2);
    store.close();
  });
});

describe("GovernedWriteGate audit wiring (T3b)", () => {
  it("records all five op kinds with principal from ctx and before/after snapshots", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const audit = new SqliteAuditStore(store.dbHandle());
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL), undefined, audit);

    const writer = gate.guarded(ctx);
    writer
      .addNode(node("task-1", "task", "v1"))
      .addNode(node("agent-a", "agent"))
      .addEdge(edge("task-1", "agent-a", "assigned-to"))
      .updateNode("task-1", { attrs: { name: "v2" } })
      .updateEdge("task-1", "agent-a", "assigned-to", { status: "archived", confidence: 0.8 })
      .commit();

    const entries = audit.readAudit();
    expect(entries).toHaveLength(5);
    entries.forEach((e) => expect(e.principal).toBe("role:ArchitectAgent"));

    const [addN1, addN2, addE, updN, updE] = entries;
    expect(addN1.action).toBe("add-node");
    expect(addN1.entity).toBe("node:task-1");
    expect(addN1.after).toEqual({ attrs: { name: "v1" } });
    expect(addN2.entity).toBe("node:agent-a");
    expect(addE).toMatchObject({ action: "add-edge", entity: "edge:task-1:agent-a:assigned-to", after: { status: "active" } });

    // review note: update before != after, node AND edge kinds
    expect(updN).toMatchObject({ action: "update-node", entity: "node:task-1" });
    expect(updN.before).toEqual({ attrs: { name: "v1" } });
    expect(updN.after).toEqual({ attrs: { name: "v2" } });
    expect(updN.before).not.toEqual(updN.after);

    expect(updE).toMatchObject({ action: "update-edge", entity: "edge:task-1:agent-a:assigned-to" });
    expect(updE.before).toEqual({ status: "active" });
    // review note: edge post-image carries the status/confidence change
    expect(updE.after).toEqual({ status: "archived", confidence: 0.8 });
    expect(updE.before).not.toEqual(updE.after);
    store.close();
  });

  it("audits zero entries on violation (no write, no audit) and on rollback", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const audit = new SqliteAuditStore(store.dbHandle());
    const denyAll = [{ id: "DENY", principal: "*", subject: "*", action: "*", allowed: false }];
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(denyAll), undefined, audit);

    expect(() => gate.guarded(ctx).addNode(node("nope")).commit()).toThrow();
    expect(audit.readAudit()).toHaveLength(0);

    const gateAllow = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL), undefined, audit);
    const handle = gateAllow.guarded(ctx);
    handle.addNode(node("task-rb"));
    handle.addNode(node("task-keep"));
    handle.commit();
    expect(audit.readAudit()).toHaveLength(2);
    store.close();
  });

  it("keeps v0.1 behaviour when no audit store is passed (zero overhead, no dependency)", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL));
    gate.guarded(ctx).addNode(node("plain")).commit();
    expect(store.getNode("plain")).toBeDefined();
    store.close();
  });
});
