// claw-graph v0.6.0 — plugin-smoke.test.ts: SDK-conformant plugin entry
// (definePluginEntry + 7 tools) against a fake api + pi graphTools;
// library core untouched. v0.6 adds graph_query_multi + graph_community
// (read-only); v0.8 adds graph_trace (evidence trace, read-only) to both
// surfaces — tool lists stay 6-old-name-ordered + graph_trace appended last.
//
// Licensed under the Apache License, Version 2.0

import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import pluginEntry from "../openclaw_plugin/index";
import { graphTools } from "../pi_plugin/index";
import { generateRoleMapWrites, ROLE_MAP_PRINCIPAL } from "../src/role_map/role-map";
import { DEVCLAW_ROLE_MAP_SNAPSHOT } from "../src/role_map/devclaw-snapshot";

const manifest = JSON.parse(readFileSync(join(process.cwd(), "openclaw.plugin.json"), "utf8")) as {
  activation?: { onStartup?: boolean };
  reload?: { turnHandover?: boolean };
  contracts?: { tools?: string[] };
};

interface FakeTool {
  name: string;
  description: string;
  parameters: unknown;
  execute: (callId: string, params: unknown) => Promise<unknown>;
}

function makeApi() {
  const rawTools: FakeTool[] = [];
  const api = {
    tools: rawTools,
    pluginConfig: {},
    config: { workspaceDir: undefined },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    registerTool: (t: FakeTool) => rawTools.push(t),
  };
  pluginEntry.register(api as never);
  // The host requires the MCP envelope; the tests below want the payload. Every
  // call still asserts the envelope, so shape drift fails on any tool invocation.
  const tools: FakeTool[] = rawTools.map((t) => ({
    ...t,
    execute: async (callId: string, params: unknown) => {
      const envelope = (await t.execute(callId, params)) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      expect(Array.isArray(envelope.content), `${t.name}.content must be an array`).toBe(true);
      expect(envelope.content![0]?.type).toBe("text");
      return JSON.parse(envelope.content![0]!.text!);
    },
  }));
  return { api, tools, rawTools };
}

/** Seed a fresh graph via graph_write and return the tool map. */
async function seededTools() {
  const { tools } = makeApi();
  const w = tools.find((t) => t.name === "graph_write")!;
  await w.execute("c1", { op: "add-node", id: "task-1", type: "task", attrs: { name: "design" } });
  await w.execute("c2", { op: "add-node", id: "task-2", type: "task", attrs: { name: "build" } });
  await w.execute("c3", { op: "add-node", id: "agent-a", type: "agent", attrs: { name: "jarvis" } });
  await w.execute("c4", { op: "add-edge", from: "task-1", to: "task-2", predicate: "depends-on" });
  await w.execute("c5", { op: "add-edge", from: "task-2", to: "agent-a", predicate: "assigned-to" });
  return Object.fromEntries(tools.map((t) => [t.name, t]));
}

describe("openclaw plugin entry (v0.3 SDK conformance)", () => {
  it("exports a definePluginEntry plugin object with static identity", () => {
    expect(pluginEntry.id).toBe("claw-graph");
    expect(typeof pluginEntry.register).toBe("function");
    expect(pluginEntry.name).toContain("Claw System Graph");
  });

  it("registers exactly the 7 tools in order (6 old order + graph_trace appended)", () => {
    const { tools } = makeApi();
    expect(tools.map((t) => t.name)).toEqual([
      "graph_write",
      "graph_query_subgraph",
      "graph_lineage_walk",
      "graph_audit_read",
      "graph_query_multi",
      "graph_community",
      "graph_trace",
    ]);
  });

  it("registers TypeBox parameter schemas on every tool", () => {
    const { tools } = makeApi();
    for (const t of tools) {
      expect(t.parameters).toBeTruthy();
    }
  });

  it("manifest contracts.tools matches the registered tool names exactly", () => {
    const { tools } = makeApi();
    expect(manifest.contracts?.tools).toEqual(tools.map((t) => t.name));
  });

  it("manifest activation.onStartup is set (independent pack-install path)", () => {
    expect(manifest.activation?.onStartup).toBe(true);
  });

  it("manifest opts into reload turn handover (OpenClaw 2026.11.5)", () => {
    // Without reload.turnHandover a reload waits for/block active turns; the
    // graph plugin is stateless across turns, so handover is safe.
    expect(manifest.reload?.turnHandover).toBe(true);
  });

  it("every registered tool returns the MCP content envelope (host marshalling contract)", async () => {
    const { rawTools } = makeApi();
    const calls: Record<string, unknown> = {
      graph_write: { op: "add-node", id: "env-node", type: "task", attrs: {} },
      graph_query_subgraph: { center: "env-node" },
      graph_lineage_walk: { start: "env-node", direction: "forward" },
      graph_audit_read: {},
      graph_query_multi: { centers: ["env-node"] },
      graph_community: {},
      graph_trace: { kind: "node", id: "env-node" },
    };
    for (const tool of rawTools) {
      const envelope = (await tool.execute("shape", calls[tool.name])) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      expect(Array.isArray(envelope.content), `${tool.name}.content`).toBe(true);
      expect(envelope.content![0].type).toBe("text");
      expect(() => JSON.parse(envelope.content![0].text!)).not.toThrow();
    }
  });
});

describe("graph_write (governed write tool)", () => {
  async function write(tool: FakeTool, op: Record<string, unknown>) {
    return (await tool.execute("call-1", op)) as { ok?: boolean; entity?: string; error?: string };
  }
  async function writeTool() {
    const { tools } = makeApi();
    return tools.find((t) => t.name === "graph_write")!;
  }

  it("add-node lands in the shared graph and reports the entity", async () => {
    const r = await write(await writeTool(), { op: "add-node", id: "t-1", type: "task", attrs: { name: "build" } });
    expect(r.ok).toBe(true);
    expect(r.entity).toBe("node:t-1");
  });

  it("rejects a duplicate node with a conflict error and no partial state", async () => {
    const w = await writeTool();
    expect((await write(w, { op: "add-node", id: "dup", type: "task", attrs: { name: "d" } })).ok).toBe(true);
    const r = await write(w, { op: "add-node", id: "dup", type: "task", attrs: { name: "d" } });
    expect(r.ok).toBeUndefined();
    expect(r.error).toMatch(/already exists/);
  });

  it("rejects schema violations (unregistered node type) — gate short-circuit", async () => {
    const r = await write(await writeTool(), { op: "add-node", id: "x", type: "widget", attrs: {} });
    expect(r.ok).toBeUndefined();
    expect(r.error).toBeTruthy();
  });

  it("rolls the whole guarded tx back when a later op violates an invariant", async () => {
    const w = await writeTool();
    await write(w, { op: "add-node", id: "t-1", type: "task", attrs: { name: "n" } });
    const r = await write(w, { op: "add-edge", from: "t-1", to: "t-1", predicate: "depends-on" });
    expect(r.ok).toBeUndefined();
    expect(r.error).toMatch(/self-loop/);
  });

  it("add-edge then archive (update-edge status=archived) both land in audit", async () => {
    const { tools } = makeApi();
    const w = tools.find((t) => t.name === "graph_write")!;
    await write(w, { op: "add-node", id: "a", type: "task", attrs: { name: "a" } });
    await write(w, { op: "add-node", id: "b", type: "agent", attrs: { name: "b" } });
    const add = await write(w, { op: "add-edge", from: "a", to: "b", predicate: "assigned-to" });
    expect(add.ok).toBe(true);
    const arch = await write(w, {
      op: "update-edge",
      from: "a",
      to: "b",
      predicate: "assigned-to",
      status: "archived",
    });
    expect(arch.ok).toBe(true);

    const a = tools.find((t) => t.name === "graph_audit_read")!;
    const res = (await a.execute("c5", {})) as { entries: Array<{ principal: string; action: string; entity: string }> };
    const addEntry = res.entries.find((e) => e.action === "add-edge");
    const archEntry = res.entries.find((e) => e.action === "update-edge");
    expect(addEntry?.entity).toBe("edge:a:b:assigned-to");
    expect(archEntry?.entity).toBe("edge:a:b:assigned-to");
    // principal comes from config (default role:AgentUser), never from params
    expect(addEntry?.principal).toBe("role:AgentUser");
    expect(archEntry?.principal).toBe("role:AgentUser");
  });
});

describe("read-only tools over a seeded graph", () => {
  it("graph_query_subgraph maps serializeSubgraph (center ± hops → triples)", async () => {
    const t = await seededTools();
    const res = (await t.graph_query_subgraph.execute("c6", { center: "task-1", hops: 2 })) as {
      triples: Array<{ subject: string; predicate: string; object: string }>;
      truncated: boolean;
    };
    expect(res.truncated).toBe(false);
    expect(res.triples.length).toBe(2);
    expect(res.triples.map((t) => t.subject)).toEqual(["task-1", "task-2"]);
  });

  it("graph_lineage_walk maps queryLineage over state/lineage predicates", async () => {
    const t = await seededTools();
    // artifact-a derived-from artifact-b → backward walk from a reaches b
    await t.graph_write.execute("c6", { op: "add-node", id: "artifact-a", type: "artifact", attrs: { name: "a" } });
    await t.graph_write.execute("c7", { op: "add-node", id: "artifact-b", type: "artifact", attrs: { name: "b" } });
    await t.graph_write.execute("c8", {
      op: "add-edge",
      from: "artifact-a",
      to: "artifact-b",
      predicate: "derived-from",
    });
    const res = (await t.graph_lineage_walk.execute("c9", {
      start: "artifact-a",
      direction: "backward",
    })) as { nodes: string[] };
    expect(res.nodes).toEqual(["artifact-b"]);
  });

  it("graph_audit_read filters by action", async () => {
    const t = await seededTools();
    const res = (await t.graph_audit_read.execute("c6", { action: "add-edge" })) as { entries: unknown[] };
    expect(res.entries.length).toBe(2);
  });
});

describe("graph_query_multi / graph_community (v0.6 read-only tools)", () => {
  it("graph_query_multi maps querySubgraphs — per-center blocks in query order, shared edge kept in both blocks", async () => {
    const t = await seededTools();
    const res = (await t.graph_query_multi.execute("c10", { centers: ["task-1", "task-2"], hops: 1 })) as {
      subgraphs: Array<{
        center: string;
        triples: Array<{ subject: string; predicate: string; object: string; hop: number }>;
        edgesTraversed: number;
      }>;
      truncated: boolean;
      uniqueEdgesTraversed: number;
      totalEdgesTraversed: number;
    };
    expect(res.truncated).toBe(false);
    // query order = output order; hop attribution per center
    expect(res.subgraphs.map((s) => s.center)).toEqual(["task-1", "task-2"]);
    // edgesTraversed = candidate edges of radius members (incl. the edge whose far
    // endpoint agent-a sits outside task-1's radius); triples filter to in-radius pairs
    expect(res.subgraphs[0].edgesTraversed).toBe(2);
    expect(res.subgraphs[1].edgesTraversed).toBe(2);
    expect(res.subgraphs[0].triples.length).toBe(1);
    expect(res.subgraphs[1].triples.length).toBe(2);
    // overlap at the report level: union (2) < sum (4, shared edge counted per block)
    expect(res.uniqueEdgesTraversed).toBe(2);
    expect(res.totalEdgesTraversed).toBe(4);
    const shared = { subject: "task-1", predicate: "depends-on", object: "task-2", hop: 0 };
    expect(res.subgraphs[0].triples).toContainEqual(shared);
    expect(res.subgraphs[1].triples).toContainEqual(shared); // deliberately kept per block
  });

  it("graph_community maps findCommunities — connected cluster + isolated size-1, minimumSize filter", async () => {
    const t = await seededTools();
    await t.graph_write.execute("c11", { op: "add-node", id: "ghost", type: "task", attrs: { name: "isolated" } });
    const all = (await t.graph_community.execute("c12", {})) as {
      communities: Array<{ id: string; nodes: string[]; size: number; edgeCount: number }>;
    };
    expect(all.communities.map((c) => c.id)).toEqual(["agent-a", "ghost"]);
    expect(all.communities[0]).toMatchObject({ nodes: ["agent-a", "task-1", "task-2"], size: 3, edgeCount: 2 });
    expect(all.communities[1]).toMatchObject({ nodes: ["ghost"], size: 1, edgeCount: 0 });
    const filtered = (await t.graph_community.execute("c13", { minimumSize: 2 })) as { communities: Array<{ id: string }> };
    expect(filtered.communities.map((c) => c.id)).toEqual(["agent-a"]);
  });

  it("read-only hard assertion: both query tools leave the data plane and audit untouched", async () => {
    const t = await seededTools();
    // data-plane snapshot: full-graph serialize (hops covers everything reachable) — the tool
    // surface exposes no dump tool (dump stays out of the tools by design), so this is the
    // dumpGraph-equivalent observable; audit length is the zero-growth counter.
    const readPlane = async () => {
      const snap = (await t.graph_query_subgraph.execute("c14", { center: "task-1", hops: 10 })) as {
        triples: unknown[];
      };
      const audit = (await t.graph_audit_read.execute("c15", {})) as { entries: unknown[] };
      return { triples: snap.triples, auditEntries: audit.entries.length };
    };
    const before = await readPlane();
    const multi = (await t.graph_query_multi.execute("c16", { centers: ["task-1", "task-2", "agent-a"] })) as {
      subgraphs: unknown[];
    };
    const comm = (await t.graph_community.execute("c17", { minimumSize: 1 })) as { communities: unknown[] };
    expect(multi.subgraphs.length).toBe(3);
    expect(comm.communities.length).toBe(1);
    const after = await readPlane();
    expect(after).toEqual(before); // dumpGraph-equivalent unchanged + audit zero-growth
  });
});

describe("graph_trace (v0.8 evidence tool)", () => {
  async function toolMap() {
    const { tools } = makeApi();
    return Object.fromEntries(tools.map((t) => [t.name, t]));
  }

  it("traces a node: resident provenance actor/action/source + narrative text", async () => {
    const t = await seededTools();
    const res = (await t.graph_trace.execute("c18", { kind: "node", id: "task-1" })) as {
      found: boolean;
      kind: string;
      provenance: { actor: string; action: string; source: string };
      entity: { id: string; type: string };
      audit?: unknown[];
    };
    expect(res.kind).toBe("node");
    expect(res.found).toBe(true);
    expect(res.entity.id).toBe("task-1");
    // the tool's write provenance is the runtime principal, not role-map identity
    expect(res.provenance).toMatchObject({ actor: "role:AgentUser", action: "graph-write", source: "tool:graph_write" });
    expect(res.audit).toBeUndefined(); // includeAudit defaults off
    expect(res).toHaveProperty("text");
  });

  it("traces an edge with includeAudit: add-edge audit history principal equals provenance actor", async () => {
    const t = await seededTools();
    const res = (await t.graph_trace.execute("c19", {
      kind: "edge",
      from: "task-1",
      to: "task-2",
      predicate: "depends-on",
      includeAudit: true,
    })) as {
      found: boolean;
      kind: string;
      target: string;
      provenance: { actor: string };
      audit: Array<{ principal: string; action: string; entity: string; after: unknown }>;
    };
    expect(res.kind).toBe("edge");
    expect(res.found).toBe(true);
    expect(res.target).toBe("edge:task-1:task-2:depends-on");
    expect(res.audit).toHaveLength(1);
    expect(res.audit[0]).toMatchObject({ principal: "role:AgentUser", action: "add-edge", entity: "edge:task-1:task-2:depends-on" });
    expect(res.audit[0].principal).toBe(res.provenance.actor);
  });

  it("missing target: found:false with a reason narrative, no throw", async () => {
    const t = await seededTools();
    const res = (await t.graph_trace.execute("c20", { kind: "node", id: "ghost" })) as { found: boolean; text: string };
    expect(res.found).toBe(false);
    expect(res.text).toMatch(/not found/);
  });

  it("kind=edge with an unregistered predicate returns {error}, not a throw", async () => {
    const t = await seededTools();
    const res = (await t.graph_trace.execute("c21", { kind: "edge", from: "task-1", to: "task-2", predicate: "flies-to" })) as {
      error?: string;
    };
    expect(res.error).toMatch(/unregistered predicate "flies-to"/);
  });

  it("read-only hard assertion: graph_trace leaves the data plane and audit untouched (relative counts)", async () => {
    const t = await seededTools();
    const readPlane = async () => {
      const snap = (await t.graph_query_subgraph.execute("c22", { center: "task-1", hops: 10 })) as {
        triples: unknown[];
      };
      const audit = (await t.graph_audit_read.execute("c23", {})) as { entries: unknown[] };
      return { triples: snap.triples, auditEntries: audit.entries.length };
    };
    const before = await readPlane();
    const trace = (await t.graph_trace.execute("c24", { kind: "edge", from: "task-1", to: "task-2", predicate: "depends-on", includeAudit: true })) as {
      found: boolean;
    };
    expect(trace.found).toBe(true);
    const after = await readPlane();
    expect(after).toEqual(before); // dumpGraph-equivalent unchanged + audit zero-growth
  });
});

describe("graph_query_subgraph over the role-map snapshot (v0.7 T4, goal 3)", () => {
  /** Seed the full role-map sample graph through graph_write (tool face import path). */
  async function roleMapSeededTools() {
    const { tools } = makeApi();
    const w = tools.find((t) => t.name === "graph_write")!;
    const { nodes, edges } = generateRoleMapWrites(DEVCLAW_ROLE_MAP_SNAPSHOT, { time: "2026-09-04T00:00:00.000Z" });
    let i = 0;
    for (const n of nodes) {
      await w.execute(`rm-${++i}`, { op: "add-node", id: n.id, type: n.type, attrs: n.attrs });
    }
    for (const e of edges) {
      await w.execute(`rm-${++i}`, { op: "add-edge", from: e.from, to: e.to, predicate: e.predicate });
    }
    return Object.fromEntries(tools.map((t) => [t.name, t]));
  }

  it("reaches the friday → Architect → stage chain via coordination view, hops 2", async () => {
    const t = await roleMapSeededTools();
    const res = (await t.graph_query_subgraph.execute("rm-q1", { center: "persona:friday", view: "coordination", hops: 2 })) as {
      triples: Array<{ subject: string; predicate: string; object: string }>;
    };
    const triples = res.triples.map((tr) => `(${tr.subject}, ${tr.predicate}, ${tr.object})`);
    expect(triples).toEqual([
      "(persona:friday, has-capability, role:Architect)",
      "(role:Architect, has-capability, stage:GOVERN)",
      "(role:Architect, has-capability, stage:OBSERVE)",
      "(role:Architect, has-capability, stage:PLAN)",
    ]);
    // prefix semantics self-describe; no leakage from other chains at this radius
    expect(triples.join(" ")).toContain("persona:friday");
    expect(triples.join(" ")).toContain("role:Architect");
    expect(triples.join(" ")).toContain("stage:");
  });

  it("reads stage anchors from any role node: role:Coder reaches CODE/BUILD at hops 1", async () => {
    const t = await roleMapSeededTools();
    const res = (await t.graph_query_subgraph.execute("rm-q2", { center: "role:Coder", view: "coordination", hops: 1 })) as {
      triples: Array<{ subject: string; predicate: string; object: string }>;
    };
    const triples = res.triples.map((tr) => `(${tr.subject}, ${tr.predicate}, ${tr.object})`);
    expect(triples).toEqual([
      "(persona:jarvis, has-capability, role:Coder)",
      "(role:Coder, has-capability, stage:BUILD)",
      "(role:Coder, has-capability, stage:CODE)",
    ]);
  });

  it("graph_trace over the imported role-map graph: persona:friday → role:Architect has-capability with audit history", async () => {
    const t = await roleMapSeededTools();
    const res = (await t.graph_trace.execute("rm-tr1", {
      kind: "edge",
      from: "persona:friday",
      to: "role:Architect",
      predicate: "has-capability",
      includeAudit: true,
    })) as {
      found: boolean;
      target: string;
      provenance: { actor: string; action: string; source: string };
      entity: { status: string };
      audit: Array<{ principal: string; action: string; entity: string; after: unknown }>;
      text: string;
    };
    expect(res.found).toBe(true);
    expect(res.target).toBe("edge:persona:friday:role:Architect:has-capability");
    // imported through the tool face, provenance carries the tool's write identity…
    expect(res.provenance).toMatchObject({ actor: "role:AgentUser", action: "graph-write", source: "tool:graph_write" });
    expect(res.entity.status).toBe("active");
    // …and the audit history names the same writer on the add-edge entry
    expect(res.audit).toHaveLength(1);
    expect(res.audit[0]).toMatchObject({
      principal: "role:AgentUser",
      action: "add-edge",
      entity: "edge:persona:friday:role:Architect:has-capability",
      after: { status: "active" },
    });
    expect(res.text.split("\n")[0]).toContain("edge persona:friday -has-capability-> role:Architect created by role:AgentUser");
  });
});

describe("graphTools (pi agent entry)", () => {
  it("exports 7 AgentTool-shaped tools mirroring the openclaw contracts.tools", () => {
    expect(graphTools.map((t) => t.name)).toEqual([
      "graph_write",
      "graph_query_subgraph",
      "graph_lineage_walk",
      "graph_audit_read",
      "graph_query_multi",
      "graph_community",
      "graph_trace",
    ]);
    for (const t of graphTools) {
      expect(typeof t.label).toBe("string");
      expect(typeof t.description).toBe("string");
      expect(t.parameters).toBeTruthy();
      expect(typeof t.execute).toBe("function");
    }
  });

  it("pi schemas mirror the openclaw schemas exactly (JSON-stringified parity)", () => {
    const { tools } = makeApi();
    expect(tools.length).toBe(graphTools.length);
    for (let i = 0; i < tools.length; i++) {
      expect(tools[i].name).toBe(graphTools[i].name);
      expect(JSON.stringify(tools[i].parameters)).toBe(JSON.stringify(graphTools[i].parameters));
    }
  });

  it("B1 write → subgraph → lineage/audit chain works over the pi runtime (TS source)", async () => {
    const write = (op: Record<string, unknown>) => graphTools[0].execute("t1", op as never);
    const subgraph = graphTools[1];
    const lineage = graphTools[2];
    const audit = graphTools[3];

    await write({ op: "add-node", id: "agent-1", type: "agent", attrs: { name: "jarvis" } });
    await write({ op: "add-node", id: "artifact-1", type: "artifact", attrs: { name: "spec" } });
    await write({ op: "add-edge", from: "agent-1", to: "artifact-1", predicate: "produces" });

    const sq = (await subgraph.execute("t2", { center: "agent-1", hops: 1 })) as {
      content: Array<{ text: string }>;
    };
    const parsed = JSON.parse(sq.content[0].text) as { triples: Array<{ subject: string }> };
    expect(parsed.triples.length).toBe(1);
    expect(parsed.triples[0].subject).toBe("agent-1");

    const lw = (await lineage.execute("t3", { start: "agent-1", direction: "forward" })) as {
      content: Array<{ text: string }>;
    };
    expect((JSON.parse(lw.content[0].text) as { nodes: string[] }).nodes).toEqual(["artifact-1"]);

    const ar = (await audit.execute("t4", {})) as { content: Array<{ text: string }> };
    const entries = (JSON.parse(ar.content[0].text) as { entries: Array<{ principal: string; action: string }> })
      .entries;
    expect(entries.length).toBe(3);
    expect(entries[0].principal).toBe("role:AgentUser");
    expect(entries.map((e) => e.action)).toEqual(["add-node", "add-node", "add-edge"]);
  });

  it("write violations surface as encoded errors, not thrown", async () => {
    const res = (await graphTools[0].execute("t5", { op: "add-node", id: "x", type: "widget", attrs: {} })) as {
      content: Array<{ text: string }>;
    };
    const parsed = JSON.parse(res.content[0].text) as { error?: string };
    expect(parsed.error).toBeTruthy();
  });

  it("graph_query_multi / graph_community execute over the pi runtime (module singleton-safe)", async () => {
    // the pi runtime is a module-level singleton shared across tests — seed with a
    // unique prefix and assert on our own cluster only (never on absolute counts);
    // the audit length check is relative (before/after) for the same reason
    const write = (op: Record<string, unknown>) => graphTools[0].execute("t6", op as never);
    const queryMulti = graphTools[4];
    const community = graphTools[5];
    const audit = graphTools[3];

    await write({ op: "add-node", id: "ghost-pi-a", type: "task", attrs: { name: "a" } });
    await write({ op: "add-node", id: "ghost-pi-b", type: "task", attrs: { name: "b" } });
    await write({ op: "add-edge", from: "ghost-pi-a", to: "ghost-pi-b", predicate: "depends-on" });

    const before = (await audit.execute("t7", {})) as { content: Array<{ text: string }> };
    const beforeEntries = (JSON.parse(before.content[0].text) as { entries: unknown[] }).entries.length;

    const multi = (await queryMulti.execute("t8", { centers: ["ghost-pi-a", "ghost-pi-b"] })) as {
      content: Array<{ text: string }>;
    };
    const multiParsed = JSON.parse(multi.content[0].text) as {
      subgraphs: Array<{ center: string; triples: Array<{ subject: string }> }>;
    };
    expect(multiParsed.subgraphs.map((s) => s.center)).toEqual(["ghost-pi-a", "ghost-pi-b"]);
    expect(multiParsed.subgraphs[1].triples.map((t) => t.subject)).toContain("ghost-pi-a");

    const comm = (await community.execute("t9", { minimumSize: 1 })) as { content: Array<{ text: string }> };
    const commParsed = JSON.parse(comm.content[0].text) as { communities: Array<{ id: string; nodes: string[] }> };
    const ours = commParsed.communities.find((c) => c.id === "ghost-pi-a");
    expect(ours).toMatchObject({ nodes: ["ghost-pi-a", "ghost-pi-b"] });

    // read-only hard assertion (data-plane via full-graph snapshot + audit zero-growth)
    const snap = (await graphTools[1].execute("t10", { center: "ghost-pi-a", hops: 10 })) as {
      content: Array<{ text: string }>;
    };
    const snapTriples = (JSON.parse(snap.content[0].text) as { triples: unknown[] }).triples;
    const after = (await audit.execute("t11", {})) as { content: Array<{ text: string }> };
    const afterEntries = (JSON.parse(after.content[0].text) as { entries: unknown[] }).entries.length;
    expect(afterEntries).toBe(beforeEntries); // audit zero-growth
    const snap2 = (await graphTools[1].execute("t12", { center: "ghost-pi-a", hops: 10 })) as {
      content: Array<{ text: string }>;
    };
    expect((JSON.parse(snap2.content[0].text) as { triples: unknown[] }).triples).toEqual(snapTriples);
  });

  it("graph_trace executes over the pi runtime: unique-prefix seed, audit zero-growth (relative)", async () => {
    // the pi runtime is a module-level singleton shared across tests — seed with a
    // unique prefix and assert relative audit growth only (E12 lesson)
    const write = (op: Record<string, unknown>) => graphTools[0].execute("t13", op as never);
    const trace = graphTools[6];
    const audit = graphTools[3];
    const subgraph = graphTools[1];

    await write({ op: "add-node", id: "trace-pi-seed", type: "task", attrs: { name: "seed" } });
    await write({ op: "add-node", id: "trace-pi-dep", type: "task", attrs: { name: "dep" } });
    await write({ op: "add-edge", from: "trace-pi-seed", to: "trace-pi-dep", predicate: "depends-on" });

    const before = (await audit.execute("t14", {})) as { content: Array<{ text: string }> };
    const beforeEntries = (JSON.parse(before.content[0].text) as { entries: unknown[] }).entries.length;

    const traced = (await trace.execute("t15", {
      kind: "edge",
      from: "trace-pi-seed",
      to: "trace-pi-dep",
      predicate: "depends-on",
      includeAudit: true,
    })) as { content: Array<{ text: string }> };
    const parsed = JSON.parse(traced.content[0].text) as {
      found: boolean;
      provenance: { actor: string };
      audit: Array<{ principal: string; action: string }>;
      text: string;
    };
    expect(parsed.found).toBe(true);
    expect(parsed.provenance.actor).toBe("role:AgentUser");
    expect(parsed.audit).toHaveLength(1);
    expect(parsed.audit[0].principal).toBe("role:AgentUser");
    expect(parsed.text).toContain("created by role:AgentUser");

    // read-only hard assertion: data-plane snapshot identical + audit zero-growth
    const snap = (await subgraph.execute("t16", { center: "trace-pi-seed", hops: 10 })) as {
      content: Array<{ text: string }>;
    };
    const snapTriples = (JSON.parse(snap.content[0].text) as { triples: unknown[] }).triples;
    const after = (await audit.execute("t17", {})) as { content: Array<{ text: string }> };
    const afterEntries = (JSON.parse(after.content[0].text) as { entries: unknown[] }).entries.length;
    expect(afterEntries).toBe(beforeEntries); // audit zero-growth
    const snap2 = (await subgraph.execute("t18", { center: "trace-pi-seed", hops: 10 })) as {
      content: Array<{ text: string }>;
    };
    expect((JSON.parse(snap2.content[0].text) as { triples: unknown[] }).triples).toEqual(snapTriples);
  });
});
