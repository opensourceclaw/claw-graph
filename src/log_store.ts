// claw-graph v0.18.0 — append-log GraphStore backend (graph + audit atomic)
//
// Zero third-party dependencies (node:fs only). Wraps InMemoryGraphStore with
// the Plan B model (memory-first + undo log — the same model as the json
// backend and the in-memory reference, design §2.1) and appends every
// committed transaction as ONE NDJSON record: graph ops and audit entries
// share the record and the fsync, so they land together or not at all
// (design §2.2 L2', §3.3).
//
// Commit path (design §3.2 — review-mandated patterns, do not "optimize"):
//   - seq is consumed BEFORE the write attempt (B-1 rule 1: a failed commit
//     never re-uses its seq);
//   - writeSync is looped over a Buffer (C-1a constraint 2: for STRINGS the
//     third writeSync argument is a FILE position, not a string offset);
//   - #bytesWritten accumulates ACTUAL bytes (C-1a constraint 1: a too-large
//     offset would make B-1's truncate cut at the wrong position);
//   - one fsync per commit (process-crash safe; power loss is NOT claimed —
//     design §6-6);
//   - on failure the failed line is truncated away (B-1 rule 2) and the
//     instance is poisoned ONLY when even the truncate fails (B-1 rule 3).
//
// Recovery (design §3.4): snapshot first, then log replay — all lines
// validated up front, applied in ONE tx. Torn tail → truncate + warn;
// mid-log corruption / format-version mismatch → quarantine + refuse
// startup (fail-closed, never silent).
//
// Compaction (design §3.5): rename-based, idempotent, interruptible;
// consecutive failures counted; COMPACT_FAIL_LIMIT → writes refused (B-2),
// reads unaffected; reopen resets.
//
// Single-writer assumption (design §6-2): no cross-process locking, same as
// v0.16. Two processes on one logDir will corrupt it.
//
// Licensed under the Apache License, Version 2.0

import fs from "node:fs";
import path from "node:path";

import { loadGraph } from "./dump";
import { matchesFilter } from "./audit";
import type { AuditEntry, AuditFilter, AuditStore } from "./audit";
import { TX_STAGED_AUDIT } from "./audit-features";
import type { Edge, EdgePredicate, Node, NodeId } from "./model";
import { InMemoryGraphStore } from "./store";
import type { EdgePatch, GraphStore, GraphTransaction, NodePatch } from "./store";

export const LOG_STORE_FORMAT = "claw-graph-log";
export const LOG_STORE_VERSION = 1;

/**
 * B-2 (design §3.5): consecutive compaction failures before writes are
 * refused. Engineering judgment value, NOT measured (design §9-7) — the
 * README must use that wording too.
 */
export const COMPACT_FAIL_LIMIT = 3;

const DEFAULT_COMPACT_EVERY = 1000;

const LOG_FILE = "graph.log";
const SNAPSHOT_FILE = "graph.snapshot.json";

/**
 * Storage-layer semantic errors: poisoned instance, write-blocked by the
 * compaction streak, unpaired audit append, recovery refusals. Kept distinct
 * from DuplicateWriteError (a governed write conflict via the gate) so
 * callers' catch branches never cross (design pitfall 12).
 */
export class LogStoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LogStoreError";
  }
}

// ── log record shape ─────────────────────────────────────────────────────

type LogOp =
  | { t: "addNode"; node: Node }
  | { t: "updateNode"; id: NodeId; patch: NodePatch }
  | { t: "addEdge"; edge: Edge }
  | { t: "updateEdge"; from: NodeId; to: NodeId; predicate: EdgePredicate; patch: EdgePatch }
  | { t: "audit"; entry: AuditEntry };

interface LogRecord {
  seq: number;
  ops: LogOp[];
}

interface SnapshotFile {
  format: typeof LOG_STORE_FORMAT;
  version: number;
  seq: number;
  nodes: Node[];
  edges: Edge[];
}

// ── fs seam (design §5: T3/T4/T4c/T17 failure injection) ─────────────────

/**
 * @internal The complete I/O surface LogGraphStore uses. Default = node:fs.
 * Tests inject wrappers around the default (spread + override the method
 * under fault) — the seam replaces I/O primitives only, never control flow.
 */
export interface LogFsLike {
  mkdirSync(dir: string, options: { recursive: boolean }): void;
  existsSync(target: string): boolean;
  readFileSync(target: string, encoding: "utf8"): string;
  /** "a+" (not "a"): the log fd must serve recovery reads AND append writes —
   *  "a" is O_WRONLY on POSIX and readSync on it fails with EBADF. */
  openSync(target: string, flags: "a+" | "w" | "r"): number;
  writeSync(fd: number, buffer: Buffer, offset: number, length: number): number;
  readSync(fd: number, buffer: Buffer, offset: number, length: number, position: number): number;
  fsyncSync(fd: number): void;
  ftruncateSync(fd: number, length: number): void;
  fstatSync(fd: number): { size: number };
  closeSync(fd: number): void;
  renameSync(oldPath: string, newPath: string): void;
}

const defaultFs: LogFsLike = {
  mkdirSync: (dir, options) => void fs.mkdirSync(dir, options),
  existsSync: (target) => fs.existsSync(target),
  readFileSync: (target, encoding) => fs.readFileSync(target, encoding),
  openSync: (target, flags) => fs.openSync(target, flags),
  writeSync: (fd, buffer, offset, length) => fs.writeSync(fd, buffer, offset, length),
  readSync: (fd, buffer, offset, length, position) => fs.readSync(fd, buffer, offset, length, position),
  fsyncSync: (fd) => void fs.fsyncSync(fd),
  ftruncateSync: (fd, length) => void fs.ftruncateSync(fd, length),
  fstatSync: (fd) => fs.fstatSync(fd),
  closeSync: (fd) => void fs.closeSync(fd),
  renameSync: (oldPath, newPath) => void fs.renameSync(oldPath, newPath),
};

/** @internal Recovery-sink contract LogAuditStore fulfils (design §3.3). */
interface LogAuditSink {
  materialize(): void;
  discardStaged(): void;
  restoreRecovered(entries: AuditEntry[]): void;
}

export interface LogGraphStoreOptions {
  /** Log directory: holds graph.log + graph.snapshot.json (design §3.1). */
  logDir: string;
  /** Committed records between compactions (design Q3, default 1000). */
  compactEvery?: number;
  /** Warning sink (recovery truncation, compaction failures, poisoning). */
  onWarn?: (message: string) => void;
  /** Clock for quarantine filenames (tests), same pattern as JsonFileGraphStore. */
  now?: () => number;
  /** @internal test seam — fs operations (design §5). */
  fsImpl?: LogFsLike;
}

export class LogGraphStore implements GraphStore {
  private readonly inner: InMemoryGraphStore;
  private readonly logDir: string;
  private readonly logPath: string;
  private readonly snapshotPath: string;
  private readonly compactEvery: number;
  private readonly onWarn?: (message: string) => void;
  private readonly now: () => number;
  private readonly fs: LogFsLike;

  private fd = -1;
  /** Actual bytes written to the log (C-1a constraint 1 — truncate anchor). */
  private bytesWritten = 0;
  private seq = 0;
  private linesSinceCompact = 0;
  private compactionFailStreak = 0;
  /** Set while a compaction has renamed graph.log (fd points at old inode). */
  private logRenamedDuringCompact = false;
  /** B-1 rule 3: uncleanable write failure → instance refuses further commits. */
  private poisoned = false;
  /** Ops of the currently open tx (undefined when none). */
  private currentStaged: LogOp[] | undefined;
  private auditSink: LogAuditSink | undefined;
  private recoveredAudit: AuditEntry[] = [];

  constructor(opts: LogGraphStoreOptions) {
    if (!opts?.logDir) throw new Error("LogGraphStore requires a logDir");
    this.logDir = opts.logDir;
    this.logPath = path.join(opts.logDir, LOG_FILE);
    this.snapshotPath = path.join(opts.logDir, SNAPSHOT_FILE);
    this.compactEvery = opts.compactEvery ?? DEFAULT_COMPACT_EVERY;
    this.onWarn = opts.onWarn;
    this.now = opts.now ?? Date.now;
    this.fs = opts.fsImpl ?? defaultFs;
    this.inner = new InMemoryGraphStore();

    this.fs.mkdirSync(this.logDir, { recursive: true });
    const logExisted = this.fs.existsSync(this.logPath);
    // "a+" — append writes AND recovery reads on one fd (see LogFsLike).
    this.fd = this.fs.openSync(this.logPath, "a+");
    this.bytesWritten = this.fs.fstatSync(this.fd).size;
    if (!logExisted) {
      // Key constraint 4 (author's rigor addition, not a review condition):
      // persist the directory entry once — power-loss semantics only; process
      // crash safety does not depend on it. Best effort: warn, never fail.
      try {
        const dirFd = this.fs.openSync(this.logDir, "r");
        try {
          this.fs.fsyncSync(dirFd);
        } finally {
          this.fs.closeSync(dirFd);
        }
      } catch (error) {
        this.onWarn?.(`[claw-graph] directory fsync after log creation failed (${String(error)})`);
      }
    }
    const snapSeq = this.loadSnapshot();
    this.replayLog(snapSeq);
  }

  // ── GraphReader / enumeration (Plan B: reads always hit memory) ────────

  getNode(id: NodeId): Node | undefined {
    return this.inner.getNode(id);
  }
  getEdge(from: NodeId, to: NodeId, predicate: EdgePredicate): Edge | undefined {
    return this.inner.getEdge(from, to, predicate);
  }
  nodes(): Iterable<Node> {
    return this.inner.nodes();
  }
  edges(): Iterable<Edge> {
    return this.inner.edges();
  }
  outEdges(id: NodeId): Iterable<Edge> {
    return this.inner.outEdges(id);
  }
  inEdges(id: NodeId): Iterable<Edge> {
    return this.inner.inEdges(id);
  }

  // ── transactions ────────────────────────────────────────────────────────

  /**
   * Wrapper tx: every write records the op AND applies it to the inner store
   * immediately (store-level visibility — the Plan B model, design §2.1;
   * gate.ts:231 prev-reads-from-store depends on it). Reads delegate to the
   * inner store. The single-tx constraint is inherited from InMemoryGraphStore
   * (store.ts:76-78: beginTx throws when one is already open).
   */
  beginTx(): GraphTransaction {
    const inner = this.inner.beginTx();
    const staged: LogOp[] = [];
    this.currentStaged = staged;
    const outer = this;
    const wrapped: GraphTransaction = {
      addNode: (node: Node) => {
        staged.push({ t: "addNode", node });
        inner.addNode(node);
      },
      addEdge: (edge: Edge) => {
        staged.push({ t: "addEdge", edge });
        inner.addEdge(edge);
      },
      updateNode: (id: NodeId, patch: NodePatch) => {
        staged.push({ t: "updateNode", id, patch });
        inner.updateNode(id, patch);
      },
      updateEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch) => {
        staged.push({ t: "updateEdge", from, to, predicate, patch });
        inner.updateEdge(from, to, predicate, patch);
      },
      getNode: (id: NodeId) => this.inner.getNode(id),
      getEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate) =>
        this.inner.getEdge(from, to, predicate),
      commit: () => outer.commitTx(staged, inner),
      rollback: () => outer.rollbackTx(staged, inner),
    };
    return wrapped;
  }

  /**
   * @internal Pairing contract (design §2.2): LogAuditStore registers itself
   * here; recovered audit entries buffered during construction are handed
   * over. Not part of the public API.
   */
  registerAuditSink(sink: LogAuditSink): void {
    this.auditSink = sink;
    if (this.recoveredAudit.length > 0) {
      sink.restoreRecovered(this.recoveredAudit);
      this.recoveredAudit = [];
    }
  }

  /**
   * @internal Staging entry for LogAuditStore.append() while a tx is open.
   * Throws without an open tx (fail-closed — silent drops or non-atomic
   * writes are both more dangerous, design §2.2/§3.3).
   */
  stageAuditOp(entry: AuditEntry): void {
    if (this.currentStaged === undefined) {
      throw new LogStoreError(
        "LogAuditStore.append() requires an open transaction — LogAuditStore must be paired with a LogGraphStore and used through the gate (design §2.2)",
      );
    }
    this.currentStaged.push({ t: "audit", entry });
  }

  /** Close the log fd. Commits after close fail (and poison, per B-1 rule 3). */
  close(): void {
    if (this.fd >= 0) {
      this.fs.closeSync(this.fd);
      this.fd = -1;
    }
  }

  // ── commit / rollback ───────────────────────────────────────────────────

  private commitTx(staged: LogOp[], inner: GraphTransaction): void {
    this.currentStaged = undefined;
    // Instance-level refusals (poisoned / compaction streak) must still roll
    // the optimistic in-memory apply back — Plan B contract (design §2.1:
    // after a refused/failed commit the caller sees the PRE-commit state).
    const refuse = (message: string): never => {
      inner.rollback();
      staged.length = 0;
      this.auditSink?.discardStaged();
      throw new LogStoreError(message);
    };
    if (this.poisoned) {
      refuse("store poisoned by an uncleanable write failure — reopen required (design §3.8)");
    }
    if (this.compactionFailStreak >= COMPACT_FAIL_LIMIT) {
      refuse(
        `compaction failing repeatedly (${this.compactionFailStreak} ≥ ${COMPACT_FAIL_LIMIT}) — refusing writes; reads are unaffected, reopen resets (design §3.5 B-2)`,
      );
    }
    if (staged.length === 0) {
      // Empty tx: nothing to record — no line, no seq consumption.
      inner.commit();
      return;
    }

    const seq = this.seq + 1;
    const line = JSON.stringify({ seq, ops: staged }) + "\n";
    // C-1a constraint 2: Buffer FIRST — for strings, writeSync's third
    // argument is a FILE position, not a string offset.
    const buf = Buffer.from(line, "utf8");
    const lineStart = this.bytesWritten;
    // B-1 rule 1: seq is consumed BEFORE the write attempt — a failed commit
    // never re-uses its seq, and a surviving failed line can never collide.
    this.seq = seq;
    try {
      let written = 0;
      while (written < buf.length) {
        // C-1a: POSIX allows short writes — loop to completion.
        written += this.fs.writeSync(this.fd, buf, written, buf.length - written);
      }
      this.fs.fsyncSync(this.fd);
      // C-1a constraint 1: ACTUAL bytes, never the expected length.
      this.bytesWritten += written;
    } catch (error) {
      // Plan B rollback: memory reverts via the inner undo log (deterministic,
      // in-memory), staged ops (incl. audit) are discarded.
      inner.rollback();
      staged.length = 0;
      this.auditSink?.discardStaged();
      try {
        // B-1 rule 2: remove the failed line (bytes may have reached the OS;
        // recovery must never replay a commit the caller was told failed).
        this.fs.ftruncateSync(this.fd, lineStart);
      } catch {
        // B-1 rule 3: even the truncate failed — disk state is unknown.
        this.poisoned = true;
        this.onWarn?.(
          `[claw-graph] log commit failed (${String(error)}) AND truncate failed — store POISONED; reopen required (design §2.1 rule 3)`,
        );
      }
      throw error;
    }

    this.auditSink?.materialize();
    inner.commit();
    staged.length = 0;

    this.linesSinceCompact += 1;
    if (this.linesSinceCompact >= this.compactEvery) this.safeCompact();
  }

  private rollbackTx(staged: LogOp[], inner: GraphTransaction): void {
    this.currentStaged = undefined;
    staged.length = 0;
    this.auditSink?.discardStaged();
    inner.rollback();
  }

  // ── compaction (design §3.5 — rename-based, idempotent, interruptible) ──

  private safeCompact(): void {
    this.logRenamedDuringCompact = false;
    try {
      this.compact();
      this.linesSinceCompact = 0;
      this.compactionFailStreak = 0;
    } catch (error) {
      this.compactionFailStreak += 1;
      this.onWarn?.(
        `[claw-graph] compaction failed (${String(error)}); committed transactions are unaffected (already fsynced); streak ${this.compactionFailStreak}/${COMPACT_FAIL_LIMIT}`,
      );
      if (this.logRenamedDuringCompact) {
        // The rename replaced the file: our fd points at an unlinked inode —
        // writing to it would silently lose data. Best-effort reopen; poison
        // the instance if that fails (disk state after a successful rename is
        // correct; only this instance's handle is stale).
        try {
          if (this.fd >= 0) {
            this.fs.closeSync(this.fd);
            this.fd = -1; // old handle is dead — never double-close it later
          }
          this.fd = this.fs.openSync(this.logPath, "a+");
          this.bytesWritten = this.fs.fstatSync(this.fd).size;
        } catch (reopenError) {
          this.poisoned = true;
          this.onWarn?.(
            `[claw-graph] could not reopen log after failed compaction (${String(reopenError)}) — store POISONED; reopen required`,
          );
        }
      }
    }
  }

  private compact(): void {
    const seq = this.seq;
    const snapshot: SnapshotFile = {
      format: LOG_STORE_FORMAT,
      version: LOG_STORE_VERSION,
      seq,
      nodes: [...this.inner.nodes()],
      edges: [...this.inner.edges()],
    };

    // ① snapshot.tmp + fsync  ② rename
    const snapTmp = `${this.snapshotPath}.tmp`;
    this.writeTmp(snapTmp, Buffer.from(JSON.stringify(snapshot), "utf8"));
    this.fs.renameSync(snapTmp, this.snapshotPath);
    const dirFd1 = this.fs.openSync(this.logDir, "r");
    try {
      this.fs.fsyncSync(dirFd1);
    } finally {
      this.fs.closeSync(dirFd1);
    }

    // ③ log.tmp — remaining lines are those with seq > snapshot seq: none by
    //    construction (single-writer, compaction is synchronous right after a
    //    commit), so the rewritten log is empty.  ④ rename.
    const logTmp = `${this.logPath}.tmp`;
    this.writeTmp(logTmp, Buffer.alloc(0));
    this.fs.renameSync(logTmp, this.logPath);
    this.logRenamedDuringCompact = true;
    const dirFd2 = this.fs.openSync(this.logDir, "r");
    try {
      this.fs.fsyncSync(dirFd2);
    } finally {
      this.fs.closeSync(dirFd2);
    }

    // ⑥ reopen on the new inode (pitfall 10: bytesWritten MUST reset).
    this.fs.closeSync(this.fd);
    this.fd = -1; // handle is dead — if the reopen below throws, nothing stale survives
    this.fd = this.fs.openSync(this.logPath, "a+");
    this.bytesWritten = this.fs.fstatSync(this.fd).size;
  }

  private writeTmp(target: string, buf: Buffer): void {
    const fd = this.fs.openSync(target, "w");
    try {
      let written = 0;
      while (written < buf.length) {
        written += this.fs.writeSync(fd, buf, written, buf.length - written);
      }
      this.fs.fsyncSync(fd);
    } finally {
      this.fs.closeSync(fd);
    }
  }

  // ── recovery (design §3.4) ──────────────────────────────────────────────

  /** Returns the snapshot seq (0 when absent/unusable); throws on refuse-startup. */
  private loadSnapshot(): number {
    if (!this.fs.existsSync(this.snapshotPath)) return 0;
    let raw: unknown;
    try {
      raw = JSON.parse(this.fs.readFileSync(this.snapshotPath, "utf8"));
    } catch (error) {
      // Unparsable → corrupt class: quarantine, rebuild from log, warn.
      this.quarantineSnapshot("corrupt", `unreadable (${String(error)})`);
      this.onWarn?.(
        "[claw-graph] snapshot unreadable; rebuilt from log only — if the log was compacted, pre-snapshot history is NOT in the log and data may be incomplete",
      );
      return 0;
    }
    const rec = raw as Partial<SnapshotFile>;
    if (rec?.format !== LOG_STORE_FORMAT) {
      // format/version mismatch → refuse startup (design §3.4: a future-version
      // snapshot implies future-version log semantics this code cannot
      // safely interpret — stricter than json's quarantine-and-start-empty).
      this.quarantineSnapshot("corrupt", `unknown format ${String(rec?.format)}`);
      throw new LogStoreError(
        `snapshot format mismatch (${String(rec?.format)}) — refusing startup (design §3.4)`,
      );
    }
    if (rec.version !== LOG_STORE_VERSION) {
      this.quarantineSnapshot("version-mismatch", `unsupported version ${String(rec.version)}`);
      throw new LogStoreError(
        `snapshot version ${String(rec.version)} unsupported — refusing startup (design §3.4)`,
      );
    }
    if (
      !Array.isArray(rec.nodes) ||
      !Array.isArray(rec.edges) ||
      typeof rec.seq !== "number" ||
      !Number.isInteger(rec.seq) ||
      rec.seq < 0
    ) {
      this.quarantineSnapshot("corrupt", "nodes/edges/seq malformed");
      this.onWarn?.("[claw-graph] snapshot malformed; rebuilt from log only (data may be incomplete)");
      return 0;
    }
    try {
      // Recovery is an admin action: loadGraph deliberately bypasses the gate
      // (dump.ts header precedent, design §3.4).
      loadGraph(this.inner, { nodes: rec.nodes, edges: rec.edges });
    } catch (error) {
      this.quarantineSnapshot("corrupt", `load failed (${String(error)})`);
      this.onWarn?.("[claw-graph] snapshot load failed; rebuilt from log only (data may be incomplete)");
      return 0;
    }
    return rec.seq;
  }

  private quarantineSnapshot(suffix: "corrupt" | "version-mismatch", reason: string): void {
    const backup = `${this.snapshotPath}.${suffix}-${this.now()}`;
    try {
      this.fs.renameSync(this.snapshotPath, backup);
      this.onWarn?.(`[claw-graph] snapshot ${reason}; moved to ${backup}`);
    } catch (error) {
      this.onWarn?.(`[claw-graph] snapshot ${reason}; could not quarantine (${String(error)})`);
    }
  }

  private replayLog(snapSeq: number): void {
    this.seq = snapSeq;
    const size = this.fs.fstatSync(this.fd).size;
    if (size === 0) return;
    const buf = Buffer.allocUnsafe(size);
    let read = 0;
    while (read < size) {
      const n = this.fs.readSync(this.fd, buf, read, size - read, read);
      if (n === 0) break;
      read += n;
    }

    // Split into newline-terminated segments, tracking byte offsets.
    const segments: Array<{ start: number; end: number; text: string }> = [];
    let offset = 0;
    let torn = false;
    while (offset < buf.length) {
      const nl = buf.indexOf(0x0a, offset);
      if (nl === -1) {
        torn = true; // unterminated remainder
        break;
      }
      segments.push({ start: offset, end: nl + 1, text: buf.subarray(offset, nl).toString("utf8") });
      offset = nl + 1;
    }

    // Parse. Design §3.4: an UNTERMINATED last line, or a parse/structure
    // failure on the LAST line → torn tail (truncate + warn); a failure on
    // any middle line → mid-log corruption (quarantine + refuse startup).
    let truncTo = torn ? offset : buf.length;
    const records: LogRecord[] = [];
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i] as { start: number; end: number; text: string };
      let parsed: unknown;
      try {
        parsed = JSON.parse(seg.text);
      } catch {
        parsed = undefined;
      }
      const valid = parsed !== undefined && isLogRecord(parsed);
      if (!valid) {
        if (i === segments.length - 1) {
          truncTo = seg.start; // last line → torn-tail class
          continue;
        }
        this.midLogCorruption(`line ${i + 1} unparsable or structurally invalid`);
      }
      records.push(parsed as LogRecord);
    }

    if (truncTo < buf.length) {
      try {
        this.fs.ftruncateSync(this.fd, truncTo);
      } catch (error) {
        throw new LogStoreError(
          `torn tail detected but truncate failed (${String(error)}) — refusing startup`,
        );
      }
      this.bytesWritten = truncTo;
      this.onWarn?.(
        `[claw-graph] torn tail in ${LOG_FILE}: truncated ${buf.length - truncTo} bytes to the last complete record (design §3.4)`,
      );
    }

    // Apply: seq strictly increasing; lines ≤ snapSeq are already in the
    // snapshot (skip — no double application, design §3.4 / T2).
    const toApply: LogRecord[] = [];
    let lastSeq = -1;
    for (const rec of records) {
      if (rec.seq <= lastSeq) {
        this.midLogCorruption(`seq not strictly increasing (${lastSeq} → ${rec.seq})`);
      }
      lastSeq = rec.seq;
      if (rec.seq > snapSeq) toApply.push(rec);
      if (rec.seq > this.seq) this.seq = rec.seq;
    }
    if (toApply.length === 0) return;

    // One tx for the whole replay: validate-then-apply keeps failure
    // semantics clean (no half-applied recovery, design §3.4).
    const tx = this.inner.beginTx();
    try {
      for (const rec of toApply) {
        for (const op of rec.ops) this.applyOp(tx, op);
      }
      tx.commit();
    } catch (error) {
      try {
        tx.rollback();
      } catch {
        // best effort
      }
      throw new LogStoreError(`log replay failed (${String(error)}) — refusing startup`);
    }
  }

  private applyOp(tx: GraphTransaction, op: LogOp): void {
    switch (op.t) {
      case "addNode":
        tx.addNode(op.node);
        break;
      case "updateNode":
        tx.updateNode(op.id, op.patch);
        break;
      case "addEdge":
        tx.addEdge(op.edge);
        break;
      case "updateEdge":
        tx.updateEdge(op.from, op.to, op.predicate, op.patch);
        break;
      case "audit":
        // Audit entries restore verbatim (seq/time are part of the record —
        // audit history must be exact across restarts, design §3.3).
        this.recoveredAudit.push(op.entry);
        break;
    }
  }

  private midLogCorruption(reason: string): never {
    const backup = `${this.logPath}.corrupt-${this.now()}`;
    try {
      this.fs.renameSync(this.logPath, backup);
    } catch (error) {
      this.onWarn?.(`[claw-graph] mid-log corruption (${reason}); could not quarantine (${String(error)})`);
    }
    throw new LogStoreError(
      `mid-log corruption (${reason}) — quarantined to ${backup}; refusing startup (cannot safely infer which transactions survived, design §3.4)`,
    );
  }
}

// ── lightweight structural validation (design §3.4: not full TypeBox —
//    the log is written by this store; the check guards "parses but shape
//    is garbage", which fails closed as mid-log corruption) ────────────────

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isLogRecord(v: unknown): v is LogRecord {
  if (!isRecord(v)) return false;
  if (typeof v.seq !== "number" || !Number.isInteger(v.seq) || v.seq < 0) return false;
  if (!Array.isArray(v.ops)) return false;
  return v.ops.every(isLogOp);
}

function isLogOp(op: unknown): boolean {
  if (!isRecord(op)) return false;
  switch (op.t) {
    case "addNode":
      return (
        isRecord(op.node) &&
        typeof op.node.id === "string" &&
        typeof op.node.type === "string" &&
        isRecord(op.node.attrs) &&
        isRecord(op.node.provenance)
      );
    case "updateNode":
      return typeof op.id === "string" && isRecord(op.patch) && isRecord(op.patch.attrs);
    case "addEdge":
      return (
        isRecord(op.edge) &&
        typeof op.edge.from === "string" &&
        typeof op.edge.to === "string" &&
        typeof op.edge.predicate === "string" &&
        typeof op.edge.status === "string" &&
        isRecord(op.edge.provenance)
      );
    case "updateEdge":
      return (
        typeof op.from === "string" &&
        typeof op.to === "string" &&
        typeof op.predicate === "string" &&
        isRecord(op.patch)
      );
    case "audit":
      return (
        isRecord(op.entry) &&
        typeof op.entry.seq === "number" &&
        typeof op.entry.time === "string" &&
        typeof op.entry.principal === "string" &&
        typeof op.entry.action === "string" &&
        typeof op.entry.entity === "string"
      );
    default:
      return false;
  }
}

// ── LogAuditStore (design §3.3 — tx-staged, atomic with graph ops) ────────

export class LogAuditStore implements AuditStore {
  /** Feature marker read by gate.ts — the SAME symbol (S-1, design §2.2). */
  readonly [TX_STAGED_AUDIT] = true;

  private committed: AuditEntry[] = [];
  private staged: AuditEntry[] = [];
  private counter = 0;

  constructor(private readonly logStore: LogGraphStore) {
    logStore.registerAuditSink(this);
  }

  /**
   * Stages the entry into the currently open tx (called by gate.ts inside
   * auditAfter while the tx is open). Without an open tx this THROWS —
   * fail-closed; silent drops and non-atomic writes are both more dangerous
   * (design §2.2). This is a documented deviation from the AuditStore
   * "standalone-usable" convention: audit entries are produced by the gate
   * flow, and direct appends bypassing a tx are not a supported pattern.
   */
  append(entry: Omit<AuditEntry, "seq" | "time">): AuditEntry {
    // Order matters: stageAuditOp THROWS without an open tx — it must run
    // before any mutation, so a failed append leaks neither a seq nor a
    // staged entry (T13).
    const full: AuditEntry = { ...entry, seq: this.counter + 1, time: new Date().toISOString() };
    this.logStore.stageAuditOp(full);
    this.counter = full.seq;
    this.staged.push(full);
    return full;
  }

  readAudit(filter?: AuditFilter): AuditEntry[] {
    // Merged view: committed + staged, sorted by seq (staged seq is always
    // greater — the counter never rewinds; gaps after rollback are legal,
    // design §2.2 / pitfall 9). Same filter+limit semantics as
    // InMemoryAuditStore (audit.ts:67-70).
    const merged = [...this.committed, ...this.staged].sort((a, b) => a.seq - b.seq);
    return merged.filter((e) => matchesFilter(e, filter)).slice(0, filter?.limit ?? 1000);
  }

  /** @internal LogGraphStore calls this after a successful fsync. */
  materialize(): void {
    this.committed.push(...this.staged);
    this.staged = [];
  }

  /** @internal LogGraphStore calls this on rollback. Counter does NOT rewind. */
  discardStaged(): void {
    this.staged = [];
  }

  /** @internal Handover of audit entries recovered from the log. */
  restoreRecovered(entries: AuditEntry[]): void {
    for (const e of entries) {
      this.committed.push(e);
      if (e.seq > this.counter) this.counter = e.seq;
    }
  }
}