// claw-graph v0.5.0 — evolution.test.ts: EvolutionStore lite propositions
// (three-state machine, accountability chain, no auto-apply). Hard items:
// full lifecycle leaves dumpGraph(store) identical and the graph audit trail
// untouched — proposals live in their own channel, never in the graph.
//
// Licensed under the Apache License, Version 2.0

import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import { InMemoryAuditStore } from "../src/audit";
import { InMemoryEvolutionStore, SqliteEvolutionStore } from "../src/evolution";
import type { EvolutionProposal, EvolutionStore } from "../src/evolution";
import { InMemoryGraphStore } from "../src/store";
import { dumpGraph } from "../src/dump";
import { SqliteGraphStore } from "../src/sqlite_store";
import type { Edge, Node, Provenance } from "../src/model";

const prov: Provenance = { actor: "role:ArchitectAgent", action: "add", time: "2026-09-03T00:00:00Z" };
const ALLOW_ALL = [{ id: "T-ALL", principal: "*", subject: "*", action: "*", allowed: true }];

function node(id: string, type: Node["type"] = "task"): Node {
  return { id, type, attrs: { name: id }, provenance: prov };
}
function edge(from: string, to: string, predicate: Edge["predicate"]): Edge {
  return { from, to, predicate, status: "active", provenance: prov };
}

/** A governed graph with an audit store attached, plus its gate. */
function governedGraph() {
  const store = new InMemoryGraphStore();
  const audit = new InMemoryAuditStore();
  const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_ALL), undefined, audit);
  const g = gate.guarded({ principal: "role:Test" });
  g.addNode(node("task-1")).addNode(node("task-2")).addNode(node("artifact-1", "artifact"));
  g.addEdge(edge("task-1", "task-2", "depends-on"));
  g.commit();
  return { store, audit, graph: store };
}

const sampleInput = {
  title: "Reassign task-2 to build",
  summary: "task-2 is an implementation task; it should be assigned to the build agent.",
  evidence: [{ kind: "edge", ref: "edge:task-2:artifact-1:produces" } as const],
  assessment: { expectedBenefit: "clearer ownership", risk: "low" },
  proposedEdits: ["[update-edge] task-2 -assigned-to-> agent-b (status=archived)"],
};

describe("evolution lifecycle over InMemoryEvolutionStore", () => {
  const mk = (): { store: InMemoryEvolutionStore; graph: InMemoryGraphStore; audit: InMemoryAuditStore } => {
    const { store: g, audit, graph } = governedGraph();
    return { store: new InMemoryEvolutionStore(), graph: g, audit };
  };

  it("propose records an open proposal with history[0] = proposed", () => {
    const { store } = mk();
    const p = store.propose(sampleInput, { principal: "agent:jarvis" });
    expect(p.id).toBe("prop:1");
    expect(p.status).toBe("open");
    expect(p.history).toHaveLength(1);
    expect(p.history[0].action).toBe("proposed");
    expect(p.history[0].principal).toBe("agent:jarvis");
    expect(p.proposedEdits).toEqual(sampleInput.proposedEdits);
  });

  it("accept/reject carry the full accountability chain", () => {
    const { store } = mk();
    const p = store.propose(sampleInput, { principal: "agent:jarvis" });
    const acc = store.accept(p.id, { principal: "role:ArchitectAgent" }, "approved in review");
    expect(acc.status).toBe("accepted");
    expect(acc.history.map((h) => h.action)).toEqual(["proposed", "accepted"]);
    expect(acc.history[1].principal).toBe("role:ArchitectAgent");
    expect(acc.history[1].note).toBe("approved in review");

    const p2 = store.propose(sampleInput, { principal: "agent:jarvis" });
    const rej = store.reject(p2.id, { principal: "role:ArchitectAgent" }, "out of scope");
    expect(rej.status).toBe("rejected");
    expect(rej.history[1].note).toBe("out of scope");
  });

  it("terminal states cannot transition again; unknown ids throw; get returns undefined", () => {
    const { store } = mk();
    const p = store.propose(sampleInput, { principal: "agent:jarvis" });
    store.accept(p.id, { principal: "role:ArchitectAgent" });
    expect(() => store.accept(p.id, { principal: "role:X" })).toThrow(/terminal/);
    expect(() => store.reject(p.id, { principal: "role:X" })).toThrow(/terminal/);
    expect(() => store.accept("prop:999", { principal: "role:X" })).toThrow(/no evolution proposal/);
    expect(store.get("prop:999")).toBeUndefined();
  });

  it("principal is mandatory on every operation (accountability chain)", () => {
    const { store } = mk();
    expect(() => store.propose(sampleInput, { principal: "" })).toThrow(/principal/);
    const p = store.propose(sampleInput, { principal: "agent:jarvis" });
    expect(() => store.accept(p.id, { principal: "" })).toThrow(/principal/);
  });

  it("list filters by status and proposer, seq order preserved", () => {
    const { store } = mk();
    store.propose(sampleInput, { principal: "agent:jarvis" });
    store.propose({ ...sampleInput, title: "Second" }, { principal: "role:ArchitectAgent" });
    const open = store.list({ status: "open" });
    expect(open.map((p) => p.title)).toEqual([sampleInput.title, "Second"]);
    const byProposer = store.list({ principal: "agent:jarvis" });
    expect(byProposer.map((p) => p.id)).toEqual(["prop:1"]);
  });

  it("FULL LIFECYCLE leaves the graph identical and the audit trail untouched", () => {
    const { store, graph, audit } = mk();
    const before = dumpGraph(graph);
    expect(audit.readAudit().length).toBe(4); // seed writes only (3 nodes + 1 edge)

    const p = store.propose(sampleInput, { principal: "agent:jarvis" });
    const accepted = store.accept(p.id, { principal: "role:ArchitectAgent" });
    expect(accepted.status).toBe("accepted");
    const p2 = store.propose({ ...sampleInput, title: "Never adopted" }, { principal: "agent:jarvis" });
    store.reject(p2.id, { principal: "role:ArchitectAgent" }, "declined");

    // The graph does not change and no new audit entries exist — proposals
    // are recorded, never applied (there is no apply path by construction).
    expect(dumpGraph(graph)).toEqual(before);
    expect(audit.readAudit().length).toBe(4);
  });
});

describe("evolution lifecycle over SqliteEvolutionStore (shared graph db)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const tmpDir = (): string => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "clawgraph-evolution-"));
    dirs.push(d);
    return d;
  };

  it("persists proposals across a store reopen (same db file, no migration)", () => {
    const dbPath = path.join(tmpDir(), "graph.db");
    const s1 = new SqliteGraphStore({ path: dbPath });
    const seedTx = s1.beginTx();
    seedTx.addNode(node("task-1"));
    seedTx.commit();
    const e1 = new SqliteEvolutionStore(s1.dbHandle());
    const p = e1.propose(sampleInput, { principal: "agent:jarvis" });
    e1.accept(p.id, { principal: "role:ArchitectAgent" });
    // reopen the same file: proposals survive; user_version untouched (v0.4 db, no migration)
    const s2 = new SqliteGraphStore({ path: dbPath });
    const e2 = new SqliteEvolutionStore(s2.dbHandle());
    const list = e2.list();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe(sampleInput.title);
    expect(list[0].status).toBe("accepted");
    expect(list[0].history.map((h) => h.action)).toEqual(["proposed", "accepted"]);
    expect(s2.getNode("task-1")).toBeTruthy(); // graph data intact alongside
  });

  it("matches in-memory semantics for lifecycle guards", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const ev = new SqliteEvolutionStore(store.dbHandle());
    const p = ev.propose(sampleInput, { principal: "agent:jarvis" });
    ev.reject(p.id, { principal: "role:ArchitectAgent" }, "nope");
    expect(() => ev.accept(p.id, { principal: "role:X" })).toThrow(/terminal/);
    expect(ev.get("prop:1")?.status).toBe("rejected");
    expect(ev.list({ status: "open" })).toEqual([]);
  });

  it("works as a fresh store over an existing graph db handle", () => {
    const store = new SqliteGraphStore({ path: ":memory:" });
    const ev = new SqliteEvolutionStore(store.dbHandle());
    const p: EvolutionProposal = ev.propose(sampleInput, { principal: "agent:edith" });
    expect(p.id).toBe("prop:1");
  });
});

describe("interface parity", () => {
  it("InMemory and Sqlite stores expose the same store surface", () => {
    const mem: EvolutionStore = new InMemoryEvolutionStore();
    const store = new SqliteGraphStore({ path: ":memory:" });
    const sql: EvolutionStore = new SqliteEvolutionStore(store.dbHandle());
    const check = (s: EvolutionStore) => {
      for (const m of ["propose", "get", "list", "accept", "reject"] as const) {
        expect(typeof s[m]).toBe("function");
      }
    };
    check(mem);
    check(sql);
  });
});
