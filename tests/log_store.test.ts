// claw-graph v0.18.0 — append-log store tests (design T1–T17 + T4b/T4c)
//
// Fault injection uses the fsImpl seam (design §5): wrappers around real
// node:fs that override the primitive under fault. T4c injects REAL short
// writes (writeSync returning < requested) — Jarvis's code-review watch item
// #1: the seam must not be a walk-through.
//
// Licensed under the Apache License, Version 2.0

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DefaultPermissionChecker, DEFAULT_INVARIANTS, GovernedWriteGate } from "../src/gate";
import {
  COMPACT_FAIL_LIMIT,
  LOG_STORE_FORMAT,
  LOG_STORE_VERSION,
  LogAuditStore,
  LogGraphStore,
  LogStoreError,
  type LogFsLike,
} from "../src/log_store";
import { TX_STAGED_AUDIT } from "../src/audit-features";
import { InMemoryAuditStore } from "../src/audit";
import { dumpGraph, loadGraph } from "../src/dump";
import { JsonFileGraphStore } from "../src/json_file_store";
import { buildRuntime } from "../openclaw_plugin/index";
import { DuplicateWriteError, InMemoryGraphStore } from "../src/store";
import type { GraphStore } from "../src/store";
import type { Edge, Node } from "../src/model";

const PROV = { actor: "test", action: "add", time: "2026-12-02T00:00:00.000Z" };

function node(id: string, attrs: Record<string, unknown> = {}): Node {
  return { id, type: "artifact", attrs: { name: id, ...attrs }, provenance: PROV };
}

function edge(from: string, to: string, predicate: "depends-on" = "depends-on"): Edge {
  return { from, to, predicate, status: "active", confidence: 0.9, provenance: PROV };
}

/** Real node:fs behind the seam — the default every fault wrapper spreads. */
function baseFs(): LogFsLike {
  return {
    mkdirSync: (d, o) => void fs.mkdirSync(d, o),
    existsSync: (p) => fs.existsSync(p),
    readFileSync: (p, e) => fs.readFileSync(p, e),
    openSync: (p, f) => fs.openSync(p, f),
    writeSync: (fd, b, o, l) => fs.writeSync(fd, b, o, l),
    readSync: (fd, b, o, l, pos) => fs.readSync(fd, b, o, l, pos),
    fsyncSync: (fd) => void fs.fsyncSync(fd),
    ftruncateSync: (fd, l) => void fs.ftruncateSync(fd, l),
    fstatSync: (fd) => fs.fstatSync(fd),
    closeSync: (fd) => void fs.closeSync(fd),
    renameSync: (o, n) => void fs.renameSync(o, n),
  };
}

describe("LogGraphStore (v0.18.0 append-log backend)", () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-graph-log-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function sub(name: string): string {
    return path.join(dir, name);
  }

  function makeStore(opts: { logDir?: string; compactEvery?: number; fsImpl?: LogFsLike; warnings?: string[] } = {}): LogGraphStore {
    const warnings = opts.warnings ?? [];
    return new LogGraphStore({
      logDir: opts.logDir ?? sub("log"),
      ...(opts.compactEvery !== undefined ? { compactEvery: opts.compactEvery } : {}),
      ...(opts.fsImpl !== undefined ? { fsImpl: opts.fsImpl } : {}),
      onWarn: (m) => warnings.push(m),
    });
  }

  function logPath(ld: string): string {
    return path.join(ld, "graph.log");
  }

  function readLogLines(ld: string): Array<{ seq: number; ops: Array<Record<string, unknown>> }> {
    const p = logPath(ld);
    if (!fs.existsSync(p)) return [];
    return fs
      .readFileSync(p, "utf8")
      .split("\n")
      .filter((l) => l.length > 0)
      .map((l) => JSON.parse(l) as { seq: number; ops: Array<Record<string, unknown>> });
  }

  // ── T1 torn tail ────────────────────────────────────────────────────────

  it("T1: torn tail — 3 complete records + 1 partial line recover to 3, partial truncated", () => {
    const ld = sub("t1");
    const warnings: string[] = [];
    const store = makeStore({ logDir: ld, warnings });
    for (const id of ["n1", "n2", "n3"]) {
      const tx = store.beginTx();
      tx.addNode(node(id));
      tx.commit();
    }
    store.close();

    const goodBytes = fs.statSync(logPath(ld)).size;
    // Append an unterminated partial line (no trailing \n) — a torn write.
    fs.appendFileSync(logPath(ld), '{"seq":4,"ops":[{"t":"addNode","node":{"id":"n4"');

    const store2 = makeStore({ logDir: ld, warnings });
    expect(store2.getNode("n1")).toBeDefined();
    expect(store2.getNode("n3")).toBeDefined();
    expect(store2.getNode("n4")).toBeUndefined();
    expect(fs.statSync(logPath(ld)).size).toBe(goodBytes); // truncated back
    expect(warnings.some((w) => w.includes("torn"))).toBe(true);
  });

  // ── T2 snapshot + replay boundary ───────────────────────────────────────

  it("T2: snapshot seq boundary — lines ≤ snapSeq skipped, no double application", () => {
    const ld = sub("t2");
    fs.mkdirSync(ld, { recursive: true });
    // Crafted snapshot seq=5 holding n1,n2 (design §2.4 baseline numbers).
    fs.writeFileSync(
      path.join(ld, "graph.snapshot.json"),
      JSON.stringify({
        format: LOG_STORE_FORMAT,
        version: LOG_STORE_VERSION,
        seq: 5,
        nodes: [node("n1"), node("n2")],
        edges: [],
      }),
    );
    // Log carries seq 3..7: 3,4,5 are ≤ snapSeq (skip); 6,7 replay.
    const lines = [3, 4, 5, 6, 7].map((seq) =>
      JSON.stringify({ seq, ops: [{ t: "addNode", node: node(`n${seq}`) }] }) + "\n",
    );
    fs.writeFileSync(logPath(ld), lines.join(""));

    const store = makeStore({ logDir: ld });
    const ids = [...store.nodes()].map((n) => n.id).sort();
    // snapshot 2 + replayed 6,7 = 4 nodes; n3/n4/n5 must NOT appear.
    expect(ids).toEqual(["n1", "n2", "n6", "n7"]);
  });

  // ── T3 compaction crash points (design §3.5 table) ──────────────────────

  function compactionFailureFs(point: "snapshot-write" | "snapshot-rename" | "log-write" | "log-rename" | "reopen"): LogFsLike {
    const base = baseFs();
    switch (point) {
      case "snapshot-write":
        return {
          ...base,
          openSync: (p, f) => {
            if (p.endsWith("graph.snapshot.json.tmp")) throw new Error("injected: snapshot tmp write");
            return base.openSync(p, f);
          },
        };
      case "snapshot-rename":
        return {
          ...base,
          renameSync: (o, n) => {
            if (o.endsWith("graph.snapshot.json.tmp")) throw new Error("injected: snapshot rename");
            return base.renameSync(o, n);
          },
        };
      case "log-write":
        return {
          ...base,
          openSync: (p, f) => {
            if (p.endsWith("graph.log.tmp")) throw new Error("injected: log tmp write");
            return base.openSync(p, f);
          },
        };
      case "log-rename":
        return {
          ...base,
          renameSync: (o, n) => {
            if (o.endsWith("graph.log.tmp")) throw new Error("injected: log rename");
            return base.renameSync(o, n);
          },
        };
      case "reopen": {
        // The constructor's log open (1st) succeeds; EVERY later open of
        // graph.log fails — the compaction reopen AND safeCompact's
        // best-effort retry — so the instance must poison (fd points at a
        // renamed-away inode; the disk state itself is correct).
        let logOpens = 0;
        return {
          ...base,
          openSync: (p, f) => {
            if (p.endsWith("graph.log")) {
              logOpens += 1;
              if (logOpens >= 2) throw new Error("injected: reopen after rename");
            }
            return base.openSync(p, f);
          },
        };
      }
    }
  }

  const CRASH_POINTS = ["snapshot-write", "snapshot-rename", "log-write", "log-rename", "reopen"] as const;

  for (const point of CRASH_POINTS) {
    it(`T3[${point}]: compaction crash — committed data survives, clean reopen intact`, () => {
      const ld = sub(`t3-${point}`);
      const warnings: string[] = [];
      const store = makeStore({ logDir: ld, compactEvery: 1, fsImpl: compactionFailureFs(point), warnings });
      // The COMMIT succeeds — compaction failure never retracts a committed tx.
      const tx = store.beginTx();
      tx.addNode(node("n1"));
      tx.commit();
      expect(store.getNode("n1")).toBeDefined();
      expect(warnings.some((w) => w.includes("compaction failed"))).toBe(true);
      store.close();

      // Clean reopen: snapshot (if renamed) + log replay → data intact.
      const store2 = makeStore({ logDir: ld });
      expect(store2.getNode("n1")).toBeDefined();
      expect([...store2.nodes()].length).toBe(1);
    });
  }

  it("T3b: post-compaction truncate precision — bytesWritten reset (Jarvis watch item #2)", () => {
    const ld = sub("t3b");
    let armed = false;
    const base = baseFs();
    const fsImpl: LogFsLike = {
      ...base,
      fsyncSync: (fd) => {
        if (armed) throw new Error("injected fsync EIO");
        base.fsyncSync(fd);
      },
    };
    const store = makeStore({ logDir: ld, compactEvery: 1, fsImpl });
    // Commit 1 triggers compaction: snapshot holds n1, log rewritten empty.
    const tx1 = store.beginTx();
    tx1.addNode(node("n1"));
    tx1.commit();
    expect(fs.existsSync(path.join(ld, "graph.snapshot.json"))).toBe(true);
    expect(fs.statSync(logPath(ld)).size).toBe(0);

    // Commit 2 fails at fsync — its truncate anchor MUST be 0 (reset after
    // the compaction reopen), not the stale pre-compaction offset. A stale
    // anchor would ftruncate to a wrong size (zero-extension or mis-cut).
    armed = true;
    expect(() => {
      const tx2 = store.beginTx();
      tx2.addNode(node("n2"));
      tx2.commit();
    }).toThrow(/injected fsync EIO/);
    armed = false;
    expect(fs.statSync(logPath(ld)).size).toBe(0); // precise truncate

    store.close();
    const store2 = makeStore({ logDir: ld });
    expect(store2.getNode("n1")).toBeDefined(); // snapshot state intact
    expect(store2.getNode("n2")).toBeUndefined(); // failed commit gone
  });

  it("T3[reopen]: poisoned instance refuses commits; disk state is correct for the next open", () => {
    const ld = sub("t3-reopen-poison");
    const warnings: string[] = [];
    const store = makeStore({ logDir: ld, compactEvery: 1, fsImpl: compactionFailureFs("reopen"), warnings });
    const tx = store.beginTx();
    tx.addNode(node("n1"));
    tx.commit();
    expect(warnings.some((w) => w.includes("POISONED"))).toBe(true);
    expect(() => {
      const tx2 = store.beginTx();
      tx2.addNode(node("n2"));
      tx2.commit();
    }).toThrow(LogStoreError);
    store.close();
    const store2 = makeStore({ logDir: ld });
    expect(store2.getNode("n1")).toBeDefined();
    expect(store2.getNode("n2")).toBeUndefined();
  });

  // ── T4 fsync failure (B-1 rules 1+2) ────────────────────────────────────

  it("T4: fsync failure — throw + rollback integrity + no disk residue + seq strictly increasing", () => {
    const ld = sub("t4");
    let armed = false;
    const base = baseFs();
    const fsImpl: LogFsLike = {
      ...base,
      fsyncSync: (fd) => {
        if (armed) throw new Error("injected fsync EIO");
        base.fsyncSync(fd);
      },
    };
    const store = makeStore({ logDir: ld, fsImpl });

    const tx1 = store.beginTx();
    tx1.addNode(node("n1"));
    tx1.commit();
    const committedBytes = fs.statSync(logPath(ld)).size;

    armed = true;
    expect(() => {
      const tx2 = store.beginTx();
      tx2.addNode(node("n2"));
      tx2.commit();
    }).toThrow(/injected fsync EIO/);
    armed = false;

    // Rollback integrity: the failed commit left no memory trace.
    expect(store.getNode("n2")).toBeUndefined();
    expect(store.getNode("n1")).toBeDefined();
    // No disk residue: truncate removed the failed line (B-1 rule 2).
    expect(fs.statSync(logPath(ld)).size).toBe(committedBytes);
    // B-1 rule 1: the failed commit consumed seq 2 → next line is seq 3.
    const tx3 = store.beginTx();
    tx3.addNode(node("n3"));
    tx3.commit();
    const seqs = readLogLines(ld).map((l) => l.seq);
    expect(seqs).toEqual([1, 3]);
    expect(seqs.every((s, i) => i === 0 || s > (seqs[i - 1] as number))).toBe(true);
    expect(store.getNode("n3")).toBeDefined();
  });

  it("T4b: truncate also fails — instance poisoned; reads fine; reopen shows disk truth", () => {
    const ld = sub("t4b");
    let armed = false;
    const base = baseFs();
    const fsImpl: LogFsLike = {
      ...base,
      fsyncSync: (fd) => {
        if (armed) throw new Error("injected fsync EIO");
        base.fsyncSync(fd);
      },
      ftruncateSync: (fd, l) => {
        if (armed) throw new Error("injected truncate EIO");
        base.ftruncateSync(fd, l);
      },
    };
    const warnings: string[] = [];
    const store = makeStore({ logDir: ld, fsImpl, warnings });

    const tx1 = store.beginTx();
    tx1.addNode(node("n1"));
    tx1.commit();

    armed = true;
    expect(() => {
      const tx2 = store.beginTx();
      tx2.addNode(node("n2"));
      tx2.commit();
    }).toThrow(/injected fsync EIO/);
    armed = false;

    expect(warnings.some((w) => w.includes("POISONED"))).toBe(true);
    // Poisoned: commits refused, reads unaffected (design key constraint 4).
    expect(() => {
      const tx3 = store.beginTx();
      tx3.addNode(node("n3"));
      tx3.commit();
    }).toThrow(LogStoreError);
    expect(store.getNode("n1")).toBeDefined();
    store.close();

    // Reopen: the failed line's bytes were intact on disk (writeSync had
    // completed; only fsync/truncate were injected failures) — recovery
    // replays it. This is the design's honest semantics for an uncleanable
    // failure: "disk state unknown — next recovery sees the truth" (§2.1 r3).
    const store2 = makeStore({ logDir: ld });
    expect(store2.getNode("n1")).toBeDefined();
    expect(store2.getNode("n2")).toBeDefined(); // the truth: it survived
  });

  // ── T4c short writes (C-1a — Jarvis watch item #1) ──────────────────────

  it("T4c: injected short writes — loop completes, actual-byte accounting, truncate never deletes committed lines", () => {
    const ld = sub("t4c");
    const base = baseFs();
    let writeSyncCalls = 0;
    let failFsync = false;
    const fsImpl: LogFsLike = {
      ...base,
      writeSync: (fd, buffer, offset, length) => {
        writeSyncCalls += 1;
        // Cap every call at 4 bytes — a REAL short write, not a pretend one.
        return base.writeSync(fd, buffer, offset, Math.min(length, 4));
      },
      fsyncSync: (fd) => {
        if (failFsync) throw new Error("injected fsync EIO");
        base.fsyncSync(fd);
      },
    };
    const store = makeStore({ logDir: ld, fsImpl });

    // Commit 1: multi-byte content through the short-write loop.
    const tx1 = store.beginTx();
    tx1.addNode(node("n1", { label: "中文内容测试" }));
    tx1.commit();
    expect(writeSyncCalls > 1).toBe(true); // the loop genuinely iterated
    const lines1 = readLogLines(ld);
    expect(lines1.length).toBe(1);
    const op0 = lines1[0]?.ops[0] as { node?: { attrs?: Record<string, unknown> } } | undefined;
    expect(op0?.node?.attrs).toMatchObject({ label: "中文内容测试" }); // bytes exact
    const sizeAfterN1 = fs.statSync(logPath(ld)).size;

    // Commit 2 fails at fsync WHILE short writes are still active — the
    // truncate must land at the exact lineStart (actual-byte accounting).
    failFsync = true;
    expect(() => {
      const tx2 = store.beginTx();
      tx2.addNode(node("n2"));
      tx2.commit();
    }).toThrow(/injected fsync EIO/);
    failFsync = false;

    // The core assertion: the committed n1 line is STILL intact.
    expect(fs.statSync(logPath(ld)).size).toBe(sizeAfterN1);
    expect(readLogLines(ld).length).toBe(1);
    expect(store.getNode("n1")).toBeDefined();
    expect(store.getNode("n2")).toBeUndefined();

    // And the store keeps working under short writes.
    const tx3 = store.beginTx();
    tx3.addNode(node("n3"));
    tx3.commit();
    expect(readLogLines(ld).length).toBe(2);
    expect(store.getNode("n3")).toBeDefined();
  });

  // ── T5 mid-log corruption ───────────────────────────────────────────────

  it("T5: mid-log corruption — refuses startup, quarantine file exists", () => {
    const ld = sub("t5");
    const store = makeStore({ logDir: ld });
    const tx1 = store.beginTx();
    tx1.addNode(node("n1"));
    tx1.commit();
    const tx2 = store.beginTx();
    tx2.addNode(node("n2"));
    tx2.commit();
    store.close();

    // Corrupt the FIRST (middle) line, keeping its newline.
    const content = fs.readFileSync(logPath(ld), "utf8");
    const parts = content.split("\n");
    parts[0] = "{corrupt!!!";
    fs.writeFileSync(logPath(ld), parts.join("\n"));

    expect(() => makeStore({ logDir: ld })).toThrow(LogStoreError);
    expect(fs.readdirSync(ld).some((f) => f.startsWith("graph.log.corrupt-"))).toBe(true);
  });

  it("T5b: snapshot version mismatch — refuses startup, quarantined as version-mismatch", () => {
    const ld = sub("t5b");
    fs.mkdirSync(ld, { recursive: true });
    fs.writeFileSync(
      path.join(ld, "graph.snapshot.json"),
      JSON.stringify({ format: LOG_STORE_FORMAT, version: 99, seq: 0, nodes: [], edges: [] }),
    );
    expect(() => makeStore({ logDir: ld })).toThrow(LogStoreError);
    expect(fs.readdirSync(ld).some((f) => f.includes("version-mismatch"))).toBe(true);
  });

  it("T5c: snapshot unreadable — quarantined, rebuilt from log (warn, not silent)", () => {
    const ld = sub("t5c");
    const store = makeStore({ logDir: ld });
    const tx = store.beginTx();
    tx.addNode(node("n1"));
    tx.commit();
    store.close();
    // Snapshot appears corrupt (garbage), log intact.
    fs.writeFileSync(path.join(ld, "graph.snapshot.json"), "{not json");
    const warnings: string[] = [];
    const store2 = makeStore({ logDir: ld, warnings });
    expect(store2.getNode("n1")).toBeDefined(); // rebuilt from log
    expect(warnings.some((w) => w.includes("unreadable"))).toBe(true);
    expect(fs.readdirSync(ld).some((f) => f.includes("graph.snapshot.json.corrupt-"))).toBe(true);
  });

  // ── T6 read visibility (Plan B) ─────────────────────────────────────────

  it("T6: staged writes visible at tx AND store level; rollback clears both", () => {
    const store = makeStore();
    const tx = store.beginTx();
    tx.addNode(node("n1", { v: 1 }));
    expect(tx.getNode("n1")).toBeDefined(); // tx-level (store.ts:34 contract)
    expect(store.getNode("n1")).toBeDefined(); // store-level (gate prev reads)
    tx.updateNode("n1", { attrs: { v: 2 } });
    expect(store.getNode("n1")?.attrs).toMatchObject({ v: 2 }); // second write sees first
    tx.rollback();
    expect(store.getNode("n1")).toBeUndefined();
    expect(tx.getNode("n1")).toBeUndefined();
  });

  // ── T7 differential vs InMemoryGraphStore ───────────────────────────────

  it("T7: same op sequence on both backends — terminal state deep-equal, conflict parity", () => {
    const log = makeStore();
    const mem = new InMemoryGraphStore();
    for (const s of [log, mem] as GraphStore[]) {
      const tx = s.beginTx();
      tx.addNode(node("n1"));
      tx.addNode(node("n2"));
      tx.addEdge(edge("n1", "n2"));
      tx.commit();
      const tx2 = s.beginTx();
      tx2.updateNode("n1", { attrs: { name: "n1", v: 7 } });
      tx2.updateEdge("n1", "n2", "depends-on", { status: "archived", confidence: 0.5 });
      tx2.commit();
      const tx3 = s.beginTx();
      tx3.addNode(node("n3"));
      tx3.rollback(); // rolled back — must vanish identically
      const tx4 = s.beginTx();
      // Duplicate add throws at the write call (InMemoryGraphStore semantics).
      expect(() => tx4.addNode(node("n1"))).toThrow(DuplicateWriteError);
      tx4.rollback();
    }
    expect(dumpGraph(log)).toEqual(dumpGraph(mem));
  });

  // ── T8 dump/load round-trip ─────────────────────────────────────────────

  it("T8: dump/load round-trip between log stores is idempotent", () => {
    const src = makeStore();
    const tx = src.beginTx();
    tx.addNode(node("n1"));
    tx.addNode(node("n2"));
    tx.addEdge(edge("n1", "n2"));
    tx.commit();

    const dst = makeStore({ logDir: sub("t8-dst") });
    loadGraph(dst, dumpGraph(src));
    expect(dumpGraph(dst)).toEqual(dumpGraph(src));
    loadGraph(dst, dumpGraph(src), { upsert: true });
    expect(dumpGraph(dst)).toEqual(dumpGraph(src));
  });

  // ── T9 graph+audit atomicity (L2') ──────────────────────────────────────

  const ALLOW_RULES = [{ id: "t", principal: "test", subject: "*", action: "*", allowed: true }];

  it("T9: graph op and audit entry share ONE log record; rollback drops both; restart restores both", () => {
    const ld = sub("t9");
    const store = makeStore({ logDir: ld });
    const audit = new LogAuditStore(store);
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_RULES), DEFAULT_INVARIANTS, audit);

    const guard = gate.guarded({ principal: "test" });
    guard.addNode(node("n1"));
    guard.commit();

    // ONE line carries both the graph op and the audit op (atomicity).
    const lines = readLogLines(ld);
    expect(lines.length).toBe(1);
    const kinds = lines[0]!.ops.map((o) => o.t);
    expect(kinds).toContain("addNode");
    expect(kinds).toContain("audit");
    expect(audit.readAudit()).toHaveLength(1);

    // Restart: both restored, audit seq/time exact (not regenerated).
    store.close();
    const store2 = makeStore({ logDir: ld });
    const audit2 = new LogAuditStore(store2);
    expect(store2.getNode("n1")).toBeDefined();
    const entries = audit2.readAudit();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.entity).toBe("node:n1");
    expect(entries[0]?.seq).toBe(1);
    expect(typeof entries[0]?.time).toBe("string");

    // Rollback: a gate rejection (self-loop invariant) rolls the tx — the
    // graph op and any staged audit both vanish, no new line lands.
    const gate2 = new GovernedWriteGate(store2, new DefaultPermissionChecker(ALLOW_RULES), DEFAULT_INVARIANTS, audit2);
    expect(() => {
      const g = gate2.guarded({ principal: "test" });
      g.addEdge(edge("n1", "n1")); // self-loop → invariant reject → rollback
    }).toThrow();
    expect(readLogLines(ld).length).toBe(1); // no new line
    expect(audit2.readAudit()).toHaveLength(1); // staged audit discarded
  });

  // ── T10 performance regression guard ────────────────────────────────────

  it("T10: single commit at N=5000 stays under 10ms (design §5)", () => {
    const store = makeStore();
    const tx = store.beginTx();
    for (let i = 0; i < 5000; i++) tx.addNode(node(`n${i}`));
    tx.commit();

    const tx2 = store.beginTx();
    tx2.addNode(node("n5000"));
    const t0 = process.hrtime.bigint();
    tx2.commit();
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    expect(ms).toBeLessThan(10);
  });

  // ── T11 plugin whitelist ────────────────────────────────────────────────

  it("T11: storage \"log\" is not swallowed; typos still degrade to memory; B6 throw", () => {
    const rt = buildRuntime({ storage: "log", logPath: sub("t11") }, dir);
    expect(rt.store).toBeInstanceOf(LogGraphStore);
    expect(rt.audit).toBeInstanceOf(LogAuditStore);

    const typo = buildRuntime({ storage: "logjsonfile" } as never, dir);
    expect(typo.store).not.toBeInstanceOf(LogGraphStore);
    expect(typo.store).toBeInstanceOf(InMemoryGraphStore);

    const json = buildRuntime({ storage: "json" }, dir);
    expect(json.store).not.toBeInstanceOf(LogGraphStore);
    expect(json.store).toBeInstanceOf(JsonFileGraphStore);

    expect(() => buildRuntime({ storage: "log" } as never, undefined)).toThrow(
      /requires workspaceDir or an explicit logPath/,
    );
  });

  // ── T12 json → log import ───────────────────────────────────────────────

  it("T12: json → log one-time import — counts match, import is ONE atomic record", () => {
    const jsonPath = path.join(dir, "graph.json");
    const json = new JsonFileGraphStore({ path: jsonPath });
    const tx = json.beginTx();
    tx.addNode(node("n1"));
    tx.addNode(node("n2"));
    tx.addEdge(edge("n1", "n2"));
    tx.commit();

    const ld = sub("t12-imported");
    const log = makeStore({ logDir: ld });
    loadGraph(log, dumpGraph(json));
    expect([...log.nodes()].length).toBe(2);
    expect([...log.edges()].length).toBe(1);
    expect(dumpGraph(log)).toEqual(dumpGraph(json));
    // S-3: the import lands as a single log record (accepted trade-off).
    expect(readLogLines(ld).length).toBe(1);
  });

  // ── T13 pairing contract ────────────────────────────────────────────────

  it("T13: LogAuditStore.append() without an open tx throws LogStoreError", () => {
    const store = makeStore();
    const audit = new LogAuditStore(store);
    expect(() =>
      audit.append({ principal: "test", action: "add-node", entity: "node:x", after: { attrs: {} } }),
    ).toThrow(LogStoreError);

    const tx = store.beginTx();
    const entry = audit.append({ principal: "test", action: "add-node", entity: "node:x", after: { attrs: {} } });
    expect(entry.seq).toBe(1);
    expect(typeof entry.time).toBe("string");
    tx.rollback();
    expect(audit.readAudit()).toHaveLength(0); // staged discarded with the tx
  });

  // ── T14 legacy audit isolation ──────────────────────────────────────────

  it("T14: legacy AuditStores keep collect-then-flush (gate branch is inert for them)", () => {
    const mem = new InMemoryGraphStore();
    const audit = new InMemoryAuditStore();
    expect((audit as unknown as Record<string, unknown>)[TX_STAGED_AUDIT]).toBeUndefined();

    const gate = new GovernedWriteGate(mem, new DefaultPermissionChecker(ALLOW_RULES), DEFAULT_INVARIANTS, audit);
    const guard = gate.guarded({ principal: "test" });
    guard.addNode(node("n1"));
    guard.commit();
    expect(audit.readAudit()).toHaveLength(1); // legacy flush worked
  });

  // ── T15 audit seq gaps after rollback ───────────────────────────────────

  it("T15: rollback leaves audit seq gaps — counter never rewinds, monotonicity holds", () => {
    const store = makeStore();
    const audit = new LogAuditStore(store);
    const mk = (entity: string) => ({ principal: "p", action: "add-node" as const, entity, after: { attrs: {} } });

    const tx1 = store.beginTx();
    audit.append(mk("node:a")); // seq 1
    audit.append(mk("node:b")); // seq 2
    tx1.rollback();
    expect(audit.readAudit()).toHaveLength(0);

    const tx2 = store.beginTx();
    const e3 = audit.append(mk("node:c"));
    expect(e3.seq).toBe(3); // counter did NOT rewind
    tx2.commit();
    expect(audit.readAudit().map((e) => e.seq)).toEqual([3]); // gap is legal
  });

  // ── T16 readAudit merged view ───────────────────────────────────────────

  it("T16: readAudit merges committed+staged sorted by seq; limit applies to the merged view", () => {
    const store = makeStore();
    const audit = new LogAuditStore(store);
    const mk = (entity: string) => ({ principal: "p", action: "add-node" as const, entity, after: { attrs: {} } });

    const tx1 = store.beginTx();
    audit.append(mk("node:a"));
    tx1.commit();
    const tx2 = store.beginTx();
    audit.append(mk("node:b"));
    tx2.commit();
    expect(audit.readAudit().map((e) => e.seq)).toEqual([1, 2]);

    const tx3 = store.beginTx();
    audit.append(mk("node:c")); // seq 3, staged
    expect(audit.readAudit().map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(audit.readAudit({ limit: 2 }).map((e) => e.seq)).toEqual([1, 2]);

    tx3.rollback();
    expect(audit.readAudit().map((e) => e.seq)).toEqual([1, 2]); // staged gone
  });

  // ── T17 compaction failure streak → write block (B-2) ───────────────────

  it("T17: COMPACT_FAIL_LIMIT consecutive compaction failures block writes; reads fine; reopen resets", () => {
    const ld = sub("t17");
    const warnings: string[] = [];
    const base = baseFs();
    const failFs: LogFsLike = {
      ...base,
      renameSync: (o, n) => {
        if (o.endsWith("graph.snapshot.json.tmp")) throw new Error("injected: snapshot rename");
        return base.renameSync(o, n);
      },
    };
    const store = makeStore({ logDir: ld, compactEvery: 1, fsImpl: failFs, warnings });

    // Three commits → three failed compactions (streak 1, 2, 3).
    for (const id of ["n1", "n2", "n3"]) {
      const tx = store.beginTx();
      tx.addNode(node(id));
      tx.commit();
    }
    expect(warnings.filter((w) => w.includes("compaction failed")).length).toBe(COMPACT_FAIL_LIMIT);

    // Fourth commit → refused (LogStoreError), and the optimistic apply rolls
    // back (Plan B contract): n4 must NOT be visible.
    expect(() => {
      const tx = store.beginTx();
      tx.addNode(node("n4"));
      tx.commit();
    }).toThrow(LogStoreError);
    expect(store.getNode("n4")).toBeUndefined();
    // Reads unaffected.
    expect(store.getNode("n3")).toBeDefined();
    expect([...store.nodes()].length).toBe(3);
    store.close();

    // Reopen with clean fs: writes restored (counter reset), data intact.
    const store2 = makeStore({ logDir: ld });
    const tx = store2.beginTx();
    tx.addNode(node("n4"));
    tx.commit();
    expect(store2.getNode("n4")).toBeDefined();
    expect([...store2.nodes()].length).toBe(4);
  });

  // ── T18: end-to-end gate chain (solidifies Jarvis code-review §3) ───────

  it("T18: full gate chain — write survives reopen with exact audit seq/time; fsync-failed commit leaves no trace anywhere; runtime wiring round-trips", () => {
    const ld = sub("t18");
    let armed = false;
    const base = baseFs();
    const fsImpl: LogFsLike = {
      ...base,
      fsyncSync: (fd) => {
        if (armed) throw new Error("INJECTED EIO");
        base.fsyncSync(fd);
      },
    };
    const store = makeStore({ logDir: ld, fsImpl });
    const audit = new LogAuditStore(store);
    const gate = new GovernedWriteGate(store, new DefaultPermissionChecker(ALLOW_RULES), DEFAULT_INVARIANTS, audit);

    // Phase 1: successful governed write (graph + audit share one record).
    const g1 = gate.guarded({ principal: "test" });
    g1.addNode(node("ok"));
    g1.commit();
    expect(store.getNode("ok")).toBeDefined();
    expect(audit.readAudit()).toHaveLength(1);

    // Phase 2: governed write failing at fsync — atomicity (Plan B + L2').
    armed = true;
    expect(() => {
      const g2 = gate.guarded({ principal: "test" });
      g2.addNode(node("bad"));
      g2.commit();
    }).toThrow(/INJECTED EIO/);
    armed = false;
    expect(store.getNode("bad")).toBeUndefined(); // no memory residue
    expect(audit.readAudit()).toHaveLength(1); // no audit entry for the failed write
    expect(readLogLines(ld)).toHaveLength(1); // disk: only the "ok" record

    // Phase 3: reopen — graph and audit survive; audit seq/time exact.
    store.close();
    const store2 = makeStore({ logDir: ld });
    const audit2 = new LogAuditStore(store2);
    expect(store2.getNode("ok")).toBeDefined();
    expect(store2.getNode("bad")).toBeUndefined();
    const entries = audit2.readAudit();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.entity).toBe("node:ok");
    expect(entries[0]?.seq).toBe(1);
    expect(typeof entries[0]?.time).toBe("string");

    // Phase 4: the plugin runtime wiring round-trips (Jarvis §3.1 shape).
    const rt = buildRuntime({ storage: "log", logPath: sub("t18-runtime") }, dir);
    const g3 = rt.gate.guarded({ principal: rt.principal });
    g3.addNode(node("plugin-write"));
    g3.commit();
    expect(rt.store.getNode("plugin-write")).toBeDefined();
    expect(rt.audit.readAudit()).toHaveLength(1);
  });

  // ── misc: empty tx, single-tx constraint, close ─────────────────────────

  it("empty tx writes no line and consumes no seq", () => {
    const ld = sub("empty");
    const store = makeStore({ logDir: ld });
    const tx = store.beginTx();
    tx.commit();
    expect(readLogLines(ld).length).toBe(0);
    const tx2 = store.beginTx();
    tx2.addNode(node("n1"));
    tx2.commit();
    expect(readLogLines(ld).map((l) => l.seq)).toEqual([1]);
  });

  it("only one tx at a time (inherited from InMemoryGraphStore)", () => {
    const store = makeStore();
    store.beginTx();
    expect(() => store.beginTx()).toThrow(/already open/);
  });
});