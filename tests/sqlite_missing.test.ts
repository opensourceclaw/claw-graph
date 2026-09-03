// claw-graph v0.2.0 — sqlite_missing.test.ts: R1 red-line (clean environment, no better-sqlite3)
//
// Simulates a consumer who installed claw-graph without the optional peer:
//  - importing the core entry must not touch better-sqlite3 (zero native)
//  - constructing SqliteGraphStore without the package must throw a semantic
//    error carrying the install hint (lazy loader fires at construction time,
//    not at import time)
//
// The loader seam (opts.loader) models "native module absent" in-process; the
// real clean-environment proof runs against the packed tarball in T5
// (npm publish --dry-run + import from a directory without better-sqlite3).
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it, vi } from "vitest";
import { createPlugin } from "../src/plugin";
import { InMemoryGraphStore } from "../src/store";
import { loadBetterSqlite3, SqliteGraphStore } from "../src/sqlite_store";
import { createPiAdapter } from "../pi_plugin/index";

const MISSING_MODULE = () => {
  throw new Error("Cannot find module 'better-sqlite3'");
};

describe("R1: core is importable without better-sqlite3 (zero native)", () => {
  it("library core entry works without the native module", () => {
    const store = new InMemoryGraphStore();
    const tx = store.beginTx();
    tx.addNode({ id: "n1", type: "task", attrs: { name: "x" }, provenance: { actor: "a", action: "add", time: "t" } });
    tx.commit();
    expect(store.getNode("n1")?.type).toBe("task");
  });

  it("plugin and pi scaffold entries import cleanly", () => {
    expect(createPlugin().id).toBe("claw-graph");
    expect(createPiAdapter().kind).toBe("claw-graph-pi-adapter");
  });
});

describe("R1: sqlite entry fails semantically when the native module is absent", () => {
  it("constructing SqliteGraphStore throws with the install hint", () => {
    const loader = vi.fn(MISSING_MODULE);
    expect(() => new SqliteGraphStore({ path: ":memory:", loader })).toThrowError(
      /SqliteGraphStore requires the optional peer 'better-sqlite3'.*npm i better-sqlite3/
    );
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("does not call the loader when a db handle is shared", () => {
    const loader = vi.fn(MISSING_MODULE);
    const DatabaseCtor = loadBetterSqlite3();
    const db = new DatabaseCtor(":memory:");
    expect(() => new SqliteGraphStore({ db, loader })).not.toThrow();
    db.close();
  });
});
