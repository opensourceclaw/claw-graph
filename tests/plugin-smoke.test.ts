// claw-graph v0.1.0 — plugin-smoke.test.ts: export-surface scaffolds are importable
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { PLUGIN_ID, createPlugin } from "../src/plugin";
import { createPiAdapter } from "../pi_plugin/index";

describe("openclaw plugin scaffold", () => {
  it("exposes a callable createPlugin with the registry identity", () => {
    const def = createPlugin();
    expect(def.id).toBe(PLUGIN_ID);
    expect(def.kind).toBe("graph");
    expect(def.capabilities).toEqual(["graph-store", "graph-query", "graph-evolve"]);
    expect(def.tools).toEqual([]);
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
