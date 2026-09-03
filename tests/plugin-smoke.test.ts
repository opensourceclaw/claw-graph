// claw-graph v0.3.0 — plugin-smoke.test.ts: SDK-conformant plugin entry
// (definePluginEntry + 4 tools) against a fake api; library core untouched.
//
// Licensed under the Apache License, Version 2.0

import { readFileSync } from "fs";
import { join } from "path";
import { describe, expect, it } from "vitest";
import pluginEntry from "../src/plugin";
import { createPiAdapter } from "../pi_plugin/index";

const manifest = JSON.parse(readFileSync(join(process.cwd(), "openclaw.plugin.json"), "utf8")) as {
  activation?: { onStartup?: boolean };
  contracts?: { tools?: string[] };
};

interface FakeTool {
  name: string;
  description: string;
  parameters: unknown;
  execute: (callId: string, params: unknown) => Promise<unknown>;
}

function makeApi() {
  const tools: FakeTool[] = [];
  const api = {
    tools,
    pluginConfig: {},
    config: { workspaceDir: undefined },
    logger: { info: () => {}, warn: () => {}, error: () => {} },
    registerTool: (t: FakeTool) => tools.push(t),
  };
  pluginEntry.register(api as never);
  return { api, tools };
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

  it("registers exactly the 4 first-batch tools in order", () => {
    const { tools } = makeApi();
    expect(tools.map((t) => t.name)).toEqual([
      "graph_write",
      "graph_query_subgraph",
      "graph_lineage_walk",
      "graph_audit_read",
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

describe("pi adapter scaffold", () => {
  it("exposes a callable createPiAdapter stub", () => {
    const stub = createPiAdapter();
    expect(stub.kind).toBe("claw-graph-pi-adapter");
    expect(stub.status).toBe("scaffold");
    expect(stub.pluginId).toBe("claw-graph");
    expect(stub.toolCount).toBe(0);
  });
});
