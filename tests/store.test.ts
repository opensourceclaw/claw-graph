// claw-graph v0.2.0 — store.test.ts: GraphStore.nodes() iteration (T2a v0.2 addition)
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { InMemoryGraphStore } from "../src/store";
import type { Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "role:ArchitectAgent", action: "import", time: "2026-09-03T10:00:00Z" };

function node(id: string, type: "task" | "agent" | "artifact" = "task"): Node {
  return { id, type, attrs: { name: id }, provenance: prov };
}

describe("GraphStore.nodes() (v0.2 addition)", () => {
  it("yields every committed node", () => {
    const store = new InMemoryGraphStore();
    const tx = store.beginTx();
    tx.addNode(node("task-1"));
    tx.addNode(node("task-2"));
    tx.addNode(node("agent-a", "agent"));
    tx.commit();

    const ids = [...store.nodes()].map((n) => n.id).sort();
    expect(ids).toEqual(["agent-a", "task-1", "task-2"]);
  });

  it("yields nothing for an empty store", () => {
    expect([...new InMemoryGraphStore().nodes()]).toEqual([]);
  });

  it("does not see nodes from a rolled-back transaction", () => {
    const store = new InMemoryGraphStore();
    const tx = store.beginTx();
    tx.addNode(node("task-x"));
    tx.rollback();
    expect([...store.nodes()]).toEqual([]);
  });
});
