// claw-graph v0.2.0 — dump.test.ts: dumpGraph/loadGraph import-export primitives (T4)
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { dumpGraph, loadGraph } from "../src/dump";
import { SqliteGraphStore } from "../src/sqlite_store";
import { InMemoryGraphStore } from "../src/store";
import type { Edge, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "role:ArchitectAgent", action: "import", time: "2026-09-03T10:00:00Z" };

function node(id: string, type: Node["type"] = "task"): Node {
  return { id, type, attrs: { name: id }, provenance: prov };
}
function edge(from: string, to: string, predicate: Edge["predicate"]): Edge {
  return { from, to, predicate, status: "active", provenance: prov };
}
function buildSrc(): InMemoryGraphStore {
  const store = new InMemoryGraphStore();
  const tx = store.beginTx();
  tx.addNode(node("task-1"));
  tx.addNode(node("task-2"));
  tx.addNode(node("agent-a", "agent"));
  tx.addEdge(edge("task-1", "task-2", "depends-on"));
  tx.addEdge(edge("task-2", "agent-a", "assigned-to"));
  tx.commit();
  return store;
}

describe("dumpGraph/loadGraph (T4)", () => {
  it("round-trips losslessly between two in-memory stores", () => {
    const src = buildSrc();
    const dst = new InMemoryGraphStore();
    loadGraph(dst, dumpGraph(src));
    expect(JSON.stringify(dumpGraph(dst))).toEqual(JSON.stringify(dumpGraph(src)));
    expect(dst.getEdge("task-2", "agent-a", "assigned-to")).toBeDefined();
  });

  it("transfers InMemory -> sqlite and back losslessly", () => {
    const src = buildSrc();
    const sqlite = new SqliteGraphStore({ path: ":memory:" });
    loadGraph(sqlite, dumpGraph(src));
    expect([...sqlite.nodes()]).toHaveLength(3);
    expect([...sqlite.edges()]).toHaveLength(2);

    const back = new InMemoryGraphStore();
    loadGraph(back, dumpGraph(sqlite));
    const sortDump = (d: ReturnType<typeof dumpGraph>) => ({
      nodes: [...d.nodes].sort((a, b) => a.id.localeCompare(b.id)),
      edges: [...d.edges].sort((a, b) => `${a.from}:${a.to}:${a.predicate}`.localeCompare(`${b.from}:${b.to}:${b.predicate}`)),
    });
    expect(sortDump(dumpGraph(back))).toEqual(sortDump(dumpGraph(src)));
    sqlite.close();
  });

  it("survives JSON serialization (file-archive story without a file backend)", () => {
    const src = buildSrc();
    const json = JSON.stringify(dumpGraph(src));
    const parsed = JSON.parse(json) as ReturnType<typeof dumpGraph>;
    const dst = new InMemoryGraphStore();
    loadGraph(dst, parsed);
    expect([...dst.nodes()]).toHaveLength(3);
    expect([...dst.edges()]).toHaveLength(2);
  });

  it("rolls back the whole load when any entry conflicts (strict default)", () => {
    const dst = new InMemoryGraphStore();
    const tx = dst.beginTx();
    tx.addNode(node("task-1"));
    tx.commit();

    expect(() => loadGraph(dst, dumpGraph(buildSrc()))).toThrow(/already exists/);
    expect([...dst.nodes()]).toHaveLength(1); // nothing partial landed
  });

  it("upserts onto a pre-populated target without losing foreign edges", () => {
    const dst = new InMemoryGraphStore();
    const tx = dst.beginTx();
    tx.addNode(node("task-1"));
    tx.addNode(node("task-extra"));
    tx.commit();

    loadGraph(dst, dumpGraph(buildSrc()), { upsert: true });
    expect(dst.getNode("task-1")?.attrs).toEqual({ name: "task-1" });
    expect(dst.getNode("task-extra")).toBeDefined();
    expect([...dst.edges()]).toHaveLength(2);
  });

  it("throws cleanly when the target tx is already open", () => {
    const dst = new InMemoryGraphStore();
    dst.beginTx(); // leaked open tx
    expect(() => loadGraph(dst, dumpGraph(buildSrc()))).toThrow(/already open/);
  });
});
