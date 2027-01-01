// claw-graph v0.18.0 — JsonFileGraphStore fsync option tests (design C-2a)
//
// C-2a: fsync defaults ON (behavior change, safety direction); `fsync: false`
// is an explicit, documented opt-out restoring the v0.17 behavior. Existing
// tests/json_file_store.test.ts is untouched by design (new assertions live
// here — "全部既有测试不动" discipline, design §4.2).
//
// Licensed under the Apache License, Version 2.0

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JSON_STORE_FORMAT, JsonFileGraphStore } from "../src/json_file_store";
import type { Node } from "../src/model";

const PROV = { actor: "test", action: "add", time: "2026-12-02T00:00:00.000Z" };

function node(id: string): Node {
  return { id, type: "artifact", attrs: { name: id }, provenance: PROV };
}

describe("JsonFileGraphStore fsync option (v0.18.0 C-2a)", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-graph-json-fsync-"));
    file = path.join(dir, "graph.json");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("fsync defaults ON: a commit actually calls fsyncSync", () => {
    const spy = vi.spyOn(fs, "fsyncSync");
    const store = new JsonFileGraphStore({ path: file });
    const tx = store.beginTx();
    tx.addNode(node("n1"));
    tx.commit();
    expect(spy).toHaveBeenCalled();
    // Snapshot content is unchanged by the fd-write path (same bytes).
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(parsed.format).toBe(JSON_STORE_FORMAT);
    expect(parsed.nodes).toHaveLength(1);
  });

  it("fsync: false — fsyncSync is NOT called; persist still correct (v0.17 behavior, explicit opt-in)", () => {
    const spy = vi.spyOn(fs, "fsyncSync");
    const store = new JsonFileGraphStore({ path: file, fsync: false });
    const tx = store.beginTx();
    tx.addNode(node("n1"));
    tx.commit();
    expect(spy).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(file, "utf8")).nodes).toHaveLength(1);
  });

  it("fsync failure — commit throws, memory rolls back, tmp cleaned (rollback semantics preserved)", () => {
    const store = new JsonFileGraphStore({ path: file });
    const spy = vi.spyOn(fs, "fsyncSync").mockImplementation(() => {
      throw new Error("injected EIO");
    });

    expect(() => {
      const tx = store.beginTx();
      tx.addNode(node("n1"));
      tx.commit();
    }).toThrow(/injected EIO/);
    spy.mockRestore();

    // B1 contract: a failed persist rolls the tx back and throws.
    expect([...store.nodes()]).toEqual([]);
    expect(fs.existsSync(`${file}.tmp`)).toBe(false);
    expect(fs.existsSync(file)).toBe(false); // nothing was renamed into place
  });

  it("fsync: false keeps the rollback-on-rename-failure behavior (existing semantics)", () => {
    const store = new JsonFileGraphStore({ path: file, fsync: false });
    const tx = store.beginTx();
    tx.addNode(node("kept"));
    tx.commit();
    const before = fs.readFileSync(file, "utf8");

    // Occupy the temp path with a directory so the write cannot replace it.
    fs.mkdirSync(`${file}.tmp`);

    const tx2 = store.beginTx();
    tx2.addNode(node("dropped"));
    expect(() => tx2.commit()).toThrow();
    expect([...store.nodes()].map((n) => n.id)).toEqual(["kept"]);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });
});