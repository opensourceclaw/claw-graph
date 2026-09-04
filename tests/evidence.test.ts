// claw-graph v0.8.0 — evidence trace tests (T2)
//
// Covers: node/edge trace with provenance assertions (actor/action/time/
// source); found:false without throw (missing node / dangling edge endpoint /
// no such edge / unregistered predicate); the role-map fixture graph traced
// after a full governed import (actor=role:graph-gov-adapter,
// source=v9.0.0-rc.25, 33-entry audit history); includeAudit (seq ascending,
// add-edge principal equals provenance actor, update before/after); the E5
// division-of-labor proof (update edge/node -> entity provenance unchanged,
// audit gains an update entry); deterministic text + maxTokens truncation;
// serializeEvidenceText as a standalone pure function.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { DEVCLAW_ROLE_MAP_SNAPSHOT } from "../src/role_map/devclaw-snapshot";
import { generateRoleMapWrites, roleMapPermissionRules, ROLE_MAP_PRINCIPAL } from "../src/role_map/role-map";
import { serializeEvidenceText, traceEvidence } from "../src/evidence";
import type { EntityEvidence, EvidenceRenderInput } from "../src/evidence";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { Edge, EdgePredicate, Node, Provenance } from "../src/model";
import { InMemoryAuditStore } from "../src/audit";
import { InMemoryGraphStore } from "../src/store";

const FIXED_TIME = "2026-09-04T00:00:00.000Z";

function prov(actor: string, action: string, source?: string): Provenance {
  return { actor, action, time: FIXED_TIME, ...(source !== undefined ? { source } : {}) };
}

/** Allow-all checker for E5 update tests (identity of writers is the subject). */
function allowAll() {
  return new DefaultPermissionChecker([{ id: "allow-all", principal: "*", subject: "*", action: "*", allowed: true }]);
}

function freshGraph() {
  return { store: new InMemoryGraphStore(), audit: new InMemoryAuditStore() };
}

function governed(fresh: { store: InMemoryGraphStore; audit: InMemoryAuditStore }) {
  return new GovernedWriteGate(fresh.store, allowAll(), DEFAULT_INVARIANTS, fresh.audit);
}

/** Full role-map import through the governed gate under the adapter principal (same shape as role-map.test). */
function importRoleMap() {
  const fresh = freshGraph();
  const gate = new GovernedWriteGate(
    fresh.store,
    new DefaultPermissionChecker(roleMapPermissionRules()),
    DEFAULT_INVARIANTS,
    fresh.audit
  );
  const { nodes, edges } = generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT, { time: FIXED_TIME });
  const g = gate.guarded({ principal: ROLE_MAP_PRINCIPAL });
  for (const n of nodes) g.addNode(n);
  for (const e of edges) g.addEdge(e);
  g.commit();
  return fresh;
}

// ── node / edge trace + provenance ───────────────────────────────────────

describe("traceEvidence: node/edge trace", () => {
  it("traces a node: provenance actor/action/time/source + entity matches the store value", () => {
    const fresh = freshGraph();
    const node: Node = {
      id: "task-1",
      type: "task",
      attrs: { name: "Build evidence lib" },
      provenance: prov("agent:jarvis", "add", "task-abc"),
    };
    governed(fresh).guarded({ principal: "agent:jarvis" }).addNode(node).commit();

    const ev = traceEvidence(fresh.store, { node: "task-1" });
    expect(ev.found).toBe(true);
    expect(ev.kind).toBe("node");
    expect(ev.target).toBe("node:task-1");
    expect(ev.provenance).toEqual(prov("agent:jarvis", "add", "task-abc"));
    expect(ev.entity).toEqual(fresh.store.getNode("task-1"));
    expect(ev.audit).toBeUndefined();
  });

  it("traces an edge: provenance + status/confidence entity", () => {
    const fresh = freshGraph();
    const gate = governed(fresh);
    gate
      .guarded({ principal: "agent:edith" })
      .addNode({ id: "task-1", type: "task", attrs: { name: "implement" }, provenance: prov("agent:edith", "add") })
      .addNode({ id: "task-2", type: "task", attrs: { name: "depends" }, provenance: prov("agent:edith", "add") })
      .commit();
    const edge: Edge = {
      from: "task-1",
      to: "task-2",
      predicate: "depends-on",
      status: "active",
      confidence: 0.9,
      provenance: prov("agent:edith", "add", "pr-42"),
    };
    gate.guarded({ principal: "agent:edith" }).addEdge(edge).commit();

    const ev = traceEvidence(fresh.store, { edge: { from: "task-1", to: "task-2", predicate: "depends-on" } });
    expect(ev.found).toBe(true);
    expect(ev.kind).toBe("edge");
    expect(ev.target).toBe("edge:task-1:task-2:depends-on");
    expect(ev.provenance).toEqual(prov("agent:edith", "add", "pr-42"));
    expect(ev.entity).toEqual(fresh.store.getEdge("task-1", "task-2", "depends-on"));
  });

  it("renders the created-by narrative line (design D5 node/edge forms)", () => {
    const fresh = freshGraph();
    governed(fresh)
      .guarded({ principal: "agent:edith" })
      .addNode({ id: "task-1", type: "task", attrs: { name: "x" }, provenance: prov("agent:edith", "add", "pr-42") })
      .commit();
    const ev = traceEvidence(fresh.store, { node: "task-1" });
    expect(ev.text).toBe(`node task-1 (task) created by agent:edith [add] at ${FIXED_TIME} (source: pr-42)`);
    expect(ev.truncated).toBe(false);
  });
});

// ── found:false (never throws) ───────────────────────────────────────────

describe("traceEvidence: found:false semantics", () => {
  it("missing node: found:false with reason narrative, no throw", () => {
    const ev = traceEvidence(new InMemoryGraphStore(), { node: "nope" });
    expect(ev.found).toBe(false);
    expect(ev.entity).toBeUndefined();
    expect(ev.text).toBe("target node:nope not found (no such node in graph)");
  });

  it("missing edge (valid predicate): found:false", () => {
    const ev = traceEvidence(new InMemoryGraphStore(), { edge: { from: "a", to: "b", predicate: "depends-on" } });
    expect(ev.found).toBe(false);
    expect(ev.text).toBe("target edge:a:b:depends-on not found (no such edge in graph)");
  });

  it("unregistered predicate boundary: found:false, named in the reason", () => {
    const ev = traceEvidence(new InMemoryGraphStore(), {
      edge: { from: "a", to: "b", predicate: "flies-to" as EdgePredicate },
    });
    expect(ev.found).toBe(false);
    expect(ev.text).toBe('target edge:a:b:flies-to not found (unregistered predicate "flies-to")');
  });

  it("dangling edge endpoint (edge in store, endpoint node missing): found:false with reason", () => {
    const store = new InMemoryGraphStore();
    const tx = store.beginTx();
    // Raw store write bypasses the gate, so a dangling edge is representable.
    tx.addEdge({ from: "ghost-a", to: "ghost-b", predicate: "depends-on", status: "active", provenance: prov("agent:x", "add") });
    tx.commit();

    const ev = traceEvidence(store, { edge: { from: "ghost-a", to: "ghost-b", predicate: "depends-on" } });
    expect(ev.found).toBe(false);
    expect(ev.text).toBe(
      'target edge:ghost-a:ghost-b:depends-on not found (dangling endpoint(s): node "ghost-a" missing, node "ghost-b" missing)'
    );
  });
});

// ── serializeEvidenceText: standalone pure renderer ──────────────────────

describe("serializeEvidenceText (pure, deterministic)", () => {
  function nodeInput(extra?: Partial<EvidenceRenderInput>): EvidenceRenderInput {
    return {
      target: "node:task-1",
      kind: "node",
      found: true,
      provenance: prov("agent:jarvis", "add", "task-abc"),
      entity: { id: "task-1", type: "task", attrs: { name: "x" }, provenance: prov("agent:jarvis", "add", "task-abc") } as Node,
      ...extra,
    };
  }

  it("omits the source tail when provenance has no source", () => {
    const { text } = serializeEvidenceText(
      nodeInput({ provenance: prov("agent:jarvis", "add"), entity: { id: "task-1", type: "task", attrs: { name: "x" }, provenance: prov("agent:jarvis", "add") } as Node })
    );
    expect(text).toBe(`node task-1 (task) created by agent:jarvis [add] at ${FIXED_TIME}`);
  });

  it("renders audit lines in seq order with only-present before/after images", () => {
    const input: EvidenceRenderInput = {
      ...nodeInput(),
      audit: [
        { seq: 2, time: FIXED_TIME, principal: "agent:beta", action: "update-node", entity: "node:task-1",
          before: { attrs: { name: "x" } }, after: { attrs: { name: "y" } } },
        { seq: 1, time: FIXED_TIME, principal: "agent:jarvis", action: "add-node", entity: "node:task-1",
          after: { attrs: { name: "x" } } },
      ],
    };
    const { text, truncated } = serializeEvidenceText(input);
    expect(truncated).toBe(false);
    // Renderer is seq-ordered regardless of input order? No — audit lines keep the given array order.
    expect(text).toBe(
      [
        `node task-1 (task) created by agent:jarvis [add] at ${FIXED_TIME} (source: task-abc)`,
        `#2 ${FIXED_TIME} agent:beta update-node node:task-1 before {"attrs":{"name":"x"}} after {"attrs":{"name":"y"}}`,
        `#1 ${FIXED_TIME} agent:jarvis add-node node:task-1 after {"attrs":{"name":"x"}}`,
      ].join("\n")
    );
  });

  it("is a pure deterministic function: repeated calls render identical text", () => {
    const a = serializeEvidenceText(nodeInput());
    const b = serializeEvidenceText(nodeInput());
    expect(b).toEqual(a);
  });

  it("maxTokens truncates per chars/4 budget and flags truncated", () => {
    const input = nodeInput({
      audit: [
        { seq: 1, time: FIXED_TIME, principal: "agent:jarvis", action: "add-node", entity: "node:task-1", after: { attrs: { name: "x" } } },
        { seq: 2, time: FIXED_TIME, principal: "agent:beta", action: "update-node", entity: "node:task-1" },
      ],
    });
    const full = serializeEvidenceText(input);
    expect(full.truncated).toBe(false);
    // Budget exactly the first line (entity line): the first audit line projects over.
    const firstLine = full.text.split("\n")[0];
    const budget = Math.ceil((firstLine.length + 1) / 4);
    const cut = serializeEvidenceText(input, { maxTokens: budget });
    expect(cut.truncated).toBe(true);
    expect(cut.text).toBe(firstLine);
    // A tiny budget truncates everything.
    expect(serializeEvidenceText(input, { maxTokens: 1 })).toEqual({ text: "", truncated: true });
  });

  it("renders the edge narrative form", () => {
    const edge: Edge = {
      from: "role:Architect", to: "stage:PLAN", predicate: "has-capability", status: "active",
      provenance: prov(ROLE_MAP_PRINCIPAL, "import", "v9.0.0-rc.25"),
    };
    const { text } = serializeEvidenceText({
      target: "edge:role:Architect:stage:PLAN:has-capability",
      kind: "edge",
      found: true,
      provenance: edge.provenance,
      entity: edge,
    });
    expect(text).toBe(
      `edge role:Architect -has-capability-> stage:PLAN created by ${ROLE_MAP_PRINCIPAL} [import] at ${FIXED_TIME} (source: v9.0.0-rc.25)`
    );
  });

  it("renders the found:false reason line", () => {
    const { text } = serializeEvidenceText({ target: "node:gone", kind: "node", found: false, reason: "no such node in graph" });
    expect(text).toBe("target node:gone not found (no such node in graph)");
  });
});

// ── role-map fixture trace (full governed import) ────────────────────────

describe("traceEvidence: role-map fixture graph (E8 sample)", () => {
  it("traces persona:friday has-capability role:Architect: actor=role:graph-gov-adapter + source=v9.0.0-rc.25", () => {
    const { store } = importRoleMap();
    const ev = traceEvidence(store, { edge: { from: "persona:friday", to: "role:Architect", predicate: "has-capability" } });
    expect(ev.found).toBe(true);
    expect(ev.kind).toBe("edge");
    expect(ev.target).toBe("edge:persona:friday:role:Architect:has-capability");
    expect(ev.provenance).toEqual({ actor: ROLE_MAP_PRINCIPAL, action: "import", time: FIXED_TIME, source: "v9.0.0-rc.25" });
    expect(ev.text).toBe(
      `edge persona:friday -has-capability-> role:Architect created by ${ROLE_MAP_PRINCIPAL} [import] at ${FIXED_TIME} (source: v9.0.0-rc.25)`
    );
  });

  it("traces the persona:friday node with its role anchor attrs", () => {
    const { store } = importRoleMap();
    const ev = traceEvidence(store, { node: "persona:friday" });
    expect(ev.found).toBe(true);
    expect((ev.entity as Node).attrs).toEqual({ name: "Friday", role: "Architect" });
    expect(ev.text).toBe(
      `node persona:friday (agent) created by ${ROLE_MAP_PRINCIPAL} [import] at ${FIXED_TIME} (source: v9.0.0-rc.25)`
    );
  });

  it("includeAudit on the role-map edge: audit principal equals provenance actor, 33-entry full history", () => {
    const { store, audit } = importRoleMap();
    // Full history of the governed import: 19 add-node + 14 add-edge, seq strictly ascending.
    const history = audit.readAudit({});
    expect(history).toHaveLength(33);
    const seqs = history.map((e) => e.seq);
    expect([...seqs].sort((a, b) => a - b)).toEqual(seqs);

    const ev = traceEvidence(store, { edge: { from: "persona:friday", to: "role:Architect", predicate: "has-capability" } }, { includeAudit: true, audit });
    expect(ev.audit).toHaveLength(1);
    expect(ev.audit?.[0].principal).toBe(ev.provenance?.actor); // add-edge principal == provenance actor
    expect(ev.audit?.[0].action).toBe("add-edge");
    expect(ev.audit?.[0].entity).toBe(ev.target); // audit entity == target display form
    expect(ev.audit?.[0].after).toEqual({ status: "active" });
    // Narrative: entity line first, then the audit line (no before image on adds).
    const lines = ev.text.split("\n");
    expect(lines[0]).toBe(
      `edge persona:friday -has-capability-> role:Architect created by ${ROLE_MAP_PRINCIPAL} [import] at ${FIXED_TIME} (source: v9.0.0-rc.25)`
    );
    expect(lines[1]).toMatch(/^#\d+ .* role:graph-gov-adapter add-edge edge:persona:friday:role:Architect:has-capability after \{"status":"active"\}$/);
  });

  it("deterministic text: repeated traces of the same graph are identical", () => {
    const { store, audit } = importRoleMap();
    const opts = { includeAudit: true, audit };
    const a = traceEvidence(store, { node: "persona:friday" }, opts);
    expect(traceEvidence(store, { node: "persona:friday" }, opts)).toEqual(a);
  });

  it("includeAudit without an audit channel degrades to absent audit (no throw)", () => {
    const { store } = importRoleMap();
    const ev = traceEvidence(store, { node: "persona:friday" }, { includeAudit: true });
    expect(ev.audit).toBeUndefined();
    expect(ev.found).toBe(true);
  });
});

// ── E5 division of labor: update does not rewrite entity provenance ──────

describe("traceEvidence: E5 — provenance is the birth certificate, audit is the résumé", () => {
  function seedEdge() {
    const fresh = freshGraph();
    const gate = governed(fresh);
    gate
      .guarded({ principal: "agent:alpha" })
      .addNode({ id: "t1", type: "task", attrs: { name: "one" }, provenance: prov("agent:alpha", "add") })
      .addNode({ id: "t2", type: "task", attrs: { name: "two" }, provenance: prov("agent:alpha", "add") })
      .addEdge({
        from: "t1",
        to: "t2",
        predicate: "depends-on",
        status: "active",
        provenance: prov("agent:alpha", "add", "plan:seed"),
      })
      .commit();
    return fresh;
  }

  it("edge: update-edge by beta leaves provenance.actor=alpha; audit gains the update entry with before/after", () => {
    const fresh = seedEdge();
    governed(fresh).guarded({ principal: "agent:beta" }).updateEdge("t1", "t2", "depends-on", { status: "archived" }).commit();

    const ev = traceEvidence(fresh.store, { edge: { from: "t1", to: "t2", predicate: "depends-on" } }, { includeAudit: true, audit: fresh.audit });
    expect(ev.found).toBe(true);
    // E5: the resident provenance still names the creator, not the last writer.
    expect(ev.provenance).toEqual(prov("agent:alpha", "add", "plan:seed"));
    expect((ev.entity as Edge).status).toBe("archived");
    // Résumé: two write-history entries for this entity, seq ascending
    // (the seed tx also audited two add-node writes before the add-edge),
    // update carries pre/post images.
    expect(ev.audit).toHaveLength(2);
    const [add, update] = ev.audit!;
    expect(add.seq).toBeLessThan(update.seq);
    expect(add).toMatchObject({ principal: "agent:alpha", action: "add-edge", entity: "edge:t1:t2:depends-on", after: { status: "active" } });
    expect(add.before).toBeUndefined();
    expect(update).toMatchObject({
      principal: "agent:beta",
      action: "update-edge",
      entity: "edge:t1:t2:depends-on",
      before: { status: "active" },
      after: { status: "archived" },
    });
    const lines = ev.text.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(`edge t1 -depends-on-> t2 created by agent:alpha [add] at ${FIXED_TIME} (source: plan:seed)`);
    expect(lines[1]).toMatch(/^#\d+ .* agent:alpha add-edge edge:t1:t2:depends-on after \{"status":"active"\}$/);
    expect(lines[2]).toMatch(/^#\d+ .* agent:beta update-edge edge:t1:t2:depends-on before \{"status":"active"\} after \{"status":"archived"\}$/);
  });

  it("node: update-node rewrites attrs only; provenance.actor stays the creator", () => {
    const fresh = freshGraph();
    governed(fresh)
      .guarded({ principal: "agent:alpha" })
      .addNode({ id: "t1", type: "task", attrs: { name: "one" }, provenance: prov("agent:alpha", "add", "seed-1") })
      .commit();
    governed(fresh).guarded({ principal: "agent:beta" }).updateNode("t1", { attrs: { name: "one-renamed" } }).commit();

    const ev = traceEvidence(fresh.store, { node: "t1" }, { includeAudit: true, audit: fresh.audit });
    expect(ev.provenance?.actor).toBe("agent:alpha");
    expect((ev.entity as Node).attrs).toEqual({ name: "one-renamed" });
    expect(ev.audit).toHaveLength(2);
    expect(ev.audit?.[1]).toMatchObject({
      principal: "agent:beta",
      action: "update-node",
      before: { attrs: { name: "one" } },
      after: { attrs: { name: "one-renamed" } },
    });
  });

  it("auditLimit caps the returned history (seq ascending, earliest first)", () => {
    const fresh = freshGraph();
    const gate = governed(fresh);
    const g = gate.guarded({ principal: "agent:alpha" });
    g.addNode({ id: "t1", type: "task", attrs: { name: "n1" }, provenance: prov("agent:alpha", "add") });
    g.commit();
    for (let i = 2; i <= 5; i++) {
      governed(fresh).guarded({ principal: "agent:alpha" }).updateNode("t1", { attrs: { name: `n${i}` } }).commit();
    }
    const limited = traceEvidence(fresh.store, { node: "t1" }, { includeAudit: true, audit: fresh.audit, auditLimit: 3 });
    expect(limited.audit?.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(limited.audit).toHaveLength(3);
    const all = traceEvidence(fresh.store, { node: "t1" }, { includeAudit: true, audit: fresh.audit });
    expect(all.audit).toHaveLength(5); // default: full history (no auditLimit)
  });

  it("maxTokens truncates the trace text mid-history", () => {
    const fresh = seedEdge();
    governed(fresh).guarded({ principal: "agent:beta" }).updateEdge("t1", "t2", "depends-on", { status: "archived" }).commit();
    const ev = traceEvidence(fresh.store, { edge: { from: "t1", to: "t2", predicate: "depends-on" } }, { includeAudit: true, audit: fresh.audit });
    const entityLine = ev.text.split("\n")[0];
    const budget = Math.ceil((entityLine.length + 1) / 4);
    const cut = traceEvidence(fresh.store, { edge: { from: "t1", to: "t2", predicate: "depends-on" } }, { includeAudit: true, audit: fresh.audit, maxTokens: budget });
    expect(cut.truncated).toBe(true);
    expect(cut.text).toBe(entityLine);
  });
});
