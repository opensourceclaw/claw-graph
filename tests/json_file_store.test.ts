// claw-graph v0.16.0 — JsonFileGraphStore tests
//
// Licensed under the Apache License, Version 2.0

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { JSON_STORE_FORMAT, JSON_STORE_VERSION, JsonFileGraphStore } from "../src/json_file_store";
import type { Node } from "../src/model";

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "claw-graph-json-"));
}

function node(id: string, attrs: Record<string, unknown> = {}): Node {
  return {
    id,
    type: "artifact",
    attrs: { name: id, ...attrs },
    provenance: { actor: "test", action: "add", time: "2026-12-02T00:00:00.000Z" },
  };
}

function edge(from: string, to: string, predicate = "depends-on" as const) {
  return {
    from,
    to,
    predicate,
    status: "active" as const,
    confidence: 0.9,
    provenance: { actor: "test", action: "add", time: "2026-12-02T00:00:00.000Z" },
  };
}

describe("JsonFileGraphStore", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = tmpDir();
    file = path.join(dir, "graph.json");
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("starts empty when the file does not exist, and creates no file", () => {
    const store = new JsonFileGraphStore({ path: file });
    expect([...store.nodes()]).toEqual([]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("persists nodes and edges across instances", () => {
    const a = new JsonFileGraphStore({ path: file });
    const tx = a.beginTx();
    tx.addNode(node("n1"));
    tx.addNode(node("n2"));
    tx.addEdge(edge("n1", "n2"));
    tx.commit();

    const b = new JsonFileGraphStore({ path: file });
    expect([...b.nodes()].map((n) => n.id).sort()).toEqual(["n1", "n2"]);
    expect([...b.edges()]).toHaveLength(1);
    expect(b.getEdge("n1", "n2", "depends-on")).toBeDefined();
  });

  it("writes a versioned envelope", () => {
    const a = new JsonFileGraphStore({ path: file });
    const tx = a.beginTx();
    tx.addNode(node("n1"));
    tx.commit();

    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(raw.format).toBe(JSON_STORE_FORMAT);
    expect(raw.version).toBe(JSON_STORE_VERSION);
    expect(raw.nodes).toHaveLength(1);
  });

  it("leaves the file untouched when the transaction is rolled back", () => {
    const a = new JsonFileGraphStore({ path: file });
    const tx = a.beginTx();
    tx.addNode(node("n1"));
    tx.commit();

    const before = fs.readFileSync(file, "utf8");

    const tx2 = a.beginTx();
    tx2.addNode(node("n2"));
    tx2.rollback();

    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect([...a.nodes()].map((n) => n.id)).toEqual(["n1"]);
  });

  it("quarantines a corrupt file and starts empty", () => {
    fs.writeFileSync(file, "{not json");
    const warn = vi.fn();
    const store = new JsonFileGraphStore({ path: file, onWarn: warn, now: () => 1234 });

    expect([...store.nodes()]).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("unreadable");
    // Original moved aside, not deleted.
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(`${file}.corrupt-1234`)).toBe(true);
    expect(fs.readFileSync(`${file}.corrupt-1234`, "utf8")).toBe("{not json");
  });

  it("quarantines an unknown format or version", () => {
    fs.writeFileSync(file, JSON.stringify({ format: "other", version: 1, nodes: [], edges: [] }));
    const warn = vi.fn();
    expect([...new JsonFileGraphStore({ path: file, onWarn: warn, now: () => 1 }).nodes()]).toEqual([]);
    expect(warn.mock.calls[0][0]).toContain("unknown format");

    fs.writeFileSync(file, JSON.stringify({ format: JSON_STORE_FORMAT, version: 99, nodes: [], edges: [] }));
    const warn2 = vi.fn();
    expect([...new JsonFileGraphStore({ path: file, onWarn: warn2, now: () => 2 }).nodes()]).toEqual([]);
    expect(warn2.mock.calls[0][0]).toContain("unsupported version");
  });

  it("rewrites a valid file after recovering from a corrupt one", () => {
    fs.writeFileSync(file, "{not json");
    const store = new JsonFileGraphStore({ path: file, onWarn: () => {}, now: () => 9 });

    const tx = store.beginTx();
    tx.addNode(node("fresh"));
    tx.commit();

    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    expect(raw.format).toBe(JSON_STORE_FORMAT);
    expect(raw.nodes).toHaveLength(1);
  });

  // B1: a failed persist must roll the transaction back and throw.
  it("rolls back and throws when the snapshot cannot be written", () => {
    const blocker = path.join(dir, "not-a-dir");
    fs.writeFileSync(blocker, "x");
    const store = new JsonFileGraphStore({ path: path.join(blocker, "nested", "graph.json") });

    const tx = store.beginTx();
    tx.addNode(node("n1"));
    expect(() => tx.commit()).toThrow();

    // Nothing was made permanent.
    expect([...store.nodes()]).toEqual([]);
  });

  it("keeps the previous snapshot intact when a later write fails", () => {
    const store = new JsonFileGraphStore({ path: file });
    const tx = store.beginTx();
    tx.addNode(node("kept"));
    tx.commit();
    const before = fs.readFileSync(file, "utf8");

    // Occupy the temp path with a directory so rename/write cannot replace it.
    fs.mkdirSync(`${file}.tmp`);

    const tx2 = store.beginTx();
    tx2.addNode(node("dropped"));
    expect(() => tx2.commit()).toThrow();
    expect([...store.nodes()].map((n) => n.id)).toEqual(["kept"]);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
  });

  it("round-trips archived edges", () => {
    const a = new JsonFileGraphStore({ path: file });
    const tx = a.beginTx();
    tx.addNode(node("n1"));
    tx.addNode(node("n2"));
    tx.addEdge(edge("n1", "n2"));
    tx.commit();

    const tx2 = a.beginTx();
    tx2.updateEdge("n1", "n2", "depends-on", { status: "archived" });
    tx2.commit();

    const b = new JsonFileGraphStore({ path: file });
    const e = b.getEdge("n1", "n2", "depends-on");
    expect(e?.status).toBe("archived");
  });

  it("round-trips an empty graph without inventing entities", () => {
    const a = new JsonFileGraphStore({ path: file });
    const tx = a.beginTx();
    tx.addNode(node("n1"));
    tx.commit();

    const empty = new JsonFileGraphStore({ path: path.join(dir, "empty.json") });
    expect([...empty.nodes()]).toEqual([]);
    expect([...empty.edges()]).toEqual([]);
  });

  it("requires a path", () => {
    expect(() => new JsonFileGraphStore({ path: "" })).toThrow(/requires a path/);
  });
});
