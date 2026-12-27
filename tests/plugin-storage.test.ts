// claw-graph v0.17.0 — plugin storage selection tests
//
// Regression: `storage` parsing used a ternary (`sqlite ? sqlite : memory`)
// that silently downgraded any other value — including "json" — to memory.
// A user enabling JSON durability would have got an in-memory graph.
//
// Licensed under the Apache License, Version 2.0

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildRuntime } from "../openclaw_plugin/index";
import { JsonFileGraphStore } from "../src/json_file_store";

describe("plugin storage selection", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-graph-plugin-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("builds a JsonFileGraphStore for storage: json", () => {
    const jsonPath = path.join(dir, "graph.json");
    const runtime = buildRuntime({
      storage: "json",
      jsonPath,
    }, dir);
    expect(runtime.store).toBeInstanceOf(JsonFileGraphStore);

    const tx = runtime.store.beginTx();
    tx.addNode({
      id: "n1",
      type: "artifact",
      attrs: { name: "n1" },
      provenance: { actor: "test", action: "add", time: "2026-12-02T00:00:00.000Z" },
    });
    tx.commit();
    expect(fs.existsSync(jsonPath)).toBe(true);
  });

  it("does not degrade an unknown storage value into json", () => {
    const runtime = buildRuntime({ storage: "jsonfile" } as any, dir);
    expect(runtime.store).not.toBeInstanceOf(JsonFileGraphStore);
  });

  it("defaults to memory when storage is absent", () => {
    const runtime = buildRuntime({} as any, dir);
    expect(runtime.store).not.toBeInstanceOf(JsonFileGraphStore);
  });

  it("throws for storage: json without workspaceDir or jsonPath", () => {
    expect(() => buildRuntime({ storage: "json" } as any, undefined)).toThrow(
      /requires workspaceDir or an explicit jsonPath/,
    );
  });

  it("still builds an in-memory store for storage: memory", () => {
    const runtime = buildRuntime({ storage: "memory" } as any, dir);
    expect(runtime.store).not.toBeInstanceOf(JsonFileGraphStore);
  });
});
