// claw-graph v0.2.0 — Audit trail: append-only who/when/action/entity records
//
// Design D2: the audit trail is a SIDE channel attached to GovernedWriteGate
// (optional 4th constructor arg), not a rework of the undo log. Division of
// labor: undo log = transaction rollback stack (discarded at commit); audit =
// permanent, immutable accountability records (principal comes from the write
// context, never inferred from entity provenance). Violations are not
// audited (no write happened) — rejection logging belongs to the 0.4
// governance layer.
//
// Licensed under the Apache License, Version 2.0

import { globToRegExp } from "./gate";
import type { GraphAction } from "./gate";

/** Snapshot of the audited entity after (or, for updates, before) the write. */
export type AuditSnapshot = { attrs: Record<string, unknown> } | { status: "active" | "archived"; confidence?: number };

export interface AuditEntry {
  /** Monotonic sequence (sqlite AUTOINCREMENT / in-memory counter). */
  seq: number;
  /** ISO 8601 timestamp (aligned with Provenance.time). */
  time: string;
  /** Writer identity — the WriteContext.principal, never guessed from provenance. */
  principal: string;
  action: GraphAction;
  /** subjectOf(op) form: node:<id> / edge:<from>:<to>:<predicate>. */
  entity: string;
  /** Pre-image for update actions (node: attrs / edge: status+confidence). */
  before?: AuditSnapshot;
  /** Post-image of the entity (present for adds and updates). */
  after?: AuditSnapshot;
}

export interface AuditFilter {
  principal?: string;
  action?: GraphAction;
  /** Exact entity or glob ("node:task-*"). */
  entity?: string;
  /** ISO time range (inclusive, lexicographic). */
  from?: string;
  to?: string;
  /** Default 1000 — guards unbounded audit tables. */
  limit?: number;
}

export interface AuditStore {
  append(entry: Omit<AuditEntry, "seq" | "time">): AuditEntry;
  readAudit(filter?: AuditFilter): AuditEntry[];
}

/**
 * In-memory AuditStore: append-only array + monotonic counter. Default for
 * tests and lightweight use; SqliteAuditStore (same module, shared db
 * handle) is the durable twin.
 */
export class InMemoryAuditStore implements AuditStore {
  private entries: AuditEntry[] = [];
  private counter = 0;

  append(entry: Omit<AuditEntry, "seq" | "time">): AuditEntry {
    const full: AuditEntry = { ...entry, seq: ++this.counter, time: new Date().toISOString() };
    this.entries.push(full);
    return full;
  }

  readAudit(filter?: AuditFilter): AuditEntry[] {
    const limit = filter?.limit ?? 1000;
    return this.entries.filter((e) => matchesFilter(e, filter)).slice(0, limit);
  }
}

export function matchesFilter(entry: AuditEntry, filter?: AuditFilter): boolean {
  if (!filter) return true;
  if (filter.principal !== undefined && entry.principal !== filter.principal) return false;
  if (filter.action !== undefined && entry.action !== filter.action) return false;
  if (filter.entity !== undefined && !globToRegExp(filter.entity).test(entry.entity)) return false;
  if (filter.from !== undefined && entry.time < filter.from) return false;
  if (filter.to !== undefined && entry.time > filter.to) return false;
  return true;
}

/**
 * Durable AuditStore sharing the sqlite Database handle of a
 * SqliteGraphStore (same file: graph + audit survive restart together).
 * Only the `audit_log` table lives here; type-only import of better-sqlite3
 * keeps this module free of runtime native loads.
 */
export class SqliteAuditStore implements AuditStore {
  private readonly db: import("better-sqlite3").Database;

  constructor(db: import("better-sqlite3").Database) {
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_log (
        seq       INTEGER PRIMARY KEY AUTOINCREMENT,
        time      TEXT NOT NULL,
        principal TEXT NOT NULL,
        action    TEXT NOT NULL,
        entity    TEXT NOT NULL,
        before    TEXT,
        after     TEXT
      )
    `);
  }

  append(entry: Omit<AuditEntry, "seq" | "time">): AuditEntry {
    const time = new Date().toISOString();
    const info = this.db
      .prepare("INSERT INTO audit_log (time, principal, action, entity, before, after) VALUES (?, ?, ?, ?, ?, ?)")
      .run(
        time,
        entry.principal,
        entry.action,
        entry.entity,
        entry.before !== undefined ? JSON.stringify(entry.before) : null,
        entry.after !== undefined ? JSON.stringify(entry.after) : null
      );
    return { ...entry, seq: Number(info.lastInsertRowid), time };
  }

  readAudit(filter?: AuditFilter): AuditEntry[] {
    // Exact-match columns push into SQL; entity globs run through the same
    // matchesFilter contract as the in-memory twin (single glob semantics).
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.principal !== undefined) {
      where.push("principal = ?");
      params.push(filter.principal);
    }
    if (filter?.action !== undefined) {
      where.push("action = ?");
      params.push(filter.action);
    }
    if (filter?.from !== undefined) {
      where.push("time >= ?");
      params.push(filter.from);
    }
    if (filter?.to !== undefined) {
      where.push("time <= ?");
      params.push(filter.to);
    }
    const sql = `SELECT seq, time, principal, action, entity, before, after FROM audit_log${
      where.length > 0 ? ` WHERE ${where.join(" AND ")}` : ""
    } ORDER BY seq ASC`;
    const rows = this.db.prepare(sql).all(...params) as Array<{
      seq: number;
      time: string;
      principal: string;
      action: string;
      entity: string;
      before: string | null;
      after: string | null;
    }>;
    const entries = rows.map((r) => ({
      seq: r.seq,
      time: r.time,
      principal: r.principal,
      action: r.action as GraphAction,
      entity: r.entity,
      ...(r.before !== null ? { before: JSON.parse(r.before) as AuditSnapshot } : {}),
      ...(r.after !== null ? { after: JSON.parse(r.after) as AuditSnapshot } : {}),
    }));
    const limit = filter?.limit ?? 1000;
    return entries.filter((e) => matchesFilter(e, filter)).slice(0, limit);
  }
}
