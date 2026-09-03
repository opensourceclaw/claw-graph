// claw-graph v0.5.0 — evolution.ts: governed evolution propositions (lite)
//
// A proposition is a SELF-CONTAINED proposal to improve the graph (spec +
// evidence + assessment), recorded in its own channel — NOT a graph entity,
// NOT an audit record (the audit trail only logs writes that happened).
// Adoption is external: an accepted proposition signals approval; the caller
// applies the intent through the governed write gate itself. Structural
// guarantee: there is NO apply/execute method and proposedEdits is descriptive
// text (no executable op shape) — the library cannot evolve the graph on its
// own (charter Non-Goal). Propositions never touch the graph: propose/accept/
// reject leave dumpGraph(store) identical and the graph audit trail empty.
//
// Licensed under the Apache License, Version 2.0

export type EvolutionStatus = "open" | "accepted" | "rejected";

export interface EvolutionEvidenceRef {
  /** Semantic label only — existence is NOT verified (evidence may cite out-of-graph refs). */
  kind: "node" | "edge" | "subgraph" | "other";
  /** e.g. "node:task-1", "edge:t1:t2:depends-on", or any free text. */
  ref: string;
}

export interface EvolutionAssessment {
  expectedBenefit?: string;
  risk?: string;
  impact?: string;
}

export type EvolutionHistoryAction = "proposed" | "accepted" | "rejected";

export interface EvolutionHistoryEntry {
  action: EvolutionHistoryAction;
  principal: string; // explicit write identity — never inferred
  time: string; // ISO 8601
  note?: string; // rejection reason etc.
}

export interface EvolutionProposal {
  id: string; // "prop:<seq>", store-assigned
  title: string;
  summary: string;
  evidence?: EvolutionEvidenceRef[];
  assessment?: EvolutionAssessment;
  /** Descriptive intent of the desired graph changes — NEVER executed by this library. */
  proposedEdits?: string[];
  status: EvolutionStatus;
  /** Full accountability chain; history[0] is the propose record. */
  history: EvolutionHistoryEntry[];
}

export interface EvolutionProposalInput {
  title: string;
  summary: string;
  evidence?: EvolutionEvidenceRef[];
  assessment?: EvolutionAssessment;
  proposedEdits?: string[];
}

export interface EvolutionFilter {
  status?: EvolutionStatus;
  /** Proposer identity (history[0].principal). */
  principal?: string;
  /** ISO time range (inclusive) over the propose time. */
  from?: string;
  to?: string;
  /** Default 1000 — guards unbounded tables. */
  limit?: number;
}

export interface EvolutionStore {
  /** Record a new open proposition (history[0] = proposed). Never writes the graph. */
  propose(input: EvolutionProposalInput, ctx: { principal: string }): EvolutionProposal;
  get(id: string): EvolutionProposal | undefined;
  /** Filtered list, seq order (proposal order). */
  list(filter?: EvolutionFilter): EvolutionProposal[];
  /** open → accepted (terminal; further transitions throw). */
  accept(id: string, ctx: { principal: string }, note?: string): EvolutionProposal;
  /** open → rejected (terminal; further transitions throw). */
  reject(id: string, ctx: { principal: string }, reason?: string): EvolutionProposal;
}

function requirePrincipal(principal: unknown): string {
  if (typeof principal !== "string" || principal.length === 0) {
    throw new Error("evolution write requires an explicit non-empty principal (accountability chain)");
  }
  return principal;
}

function nowIso(): string {
  return new Date().toISOString();
}

export function matchesEvolution(prop: EvolutionProposal, filter?: EvolutionFilter): boolean {
  if (!filter) return true;
  if (filter.status !== undefined && prop.status !== filter.status) return false;
  if (filter.principal !== undefined && prop.history[0].principal !== filter.principal) return false;
  if (filter.from !== undefined && prop.history[0].time < filter.from) return false;
  if (filter.to !== undefined && prop.history[0].time > filter.to) return false;
  return true;
}

export function parseEvolutionId(id: string): number {
  if (!/^prop:\d+$/.test(id)) throw new Error(`invalid evolution id "${id}" (expected prop:<seq>)`);
  return Number(id.slice(5));
}

// ── In-memory store ──────────────────────────────────────────────────────

export class InMemoryEvolutionStore implements EvolutionStore {
  private proposals: EvolutionProposal[] = [];
  private counter = 0;

  propose(input: EvolutionProposalInput, ctx: { principal: string }): EvolutionProposal {
    if (typeof input.title !== "string" || input.title.length === 0) {
      throw new Error("proposal title must be a non-empty string");
    }
    if (typeof input.summary !== "string" || input.summary.length === 0) {
      throw new Error("proposal summary must be a non-empty string");
    }
    const principal = requirePrincipal(ctx.principal);
    const entry: EvolutionHistoryEntry = { action: "proposed", principal, time: nowIso() };
    const prop: EvolutionProposal = {
      id: `prop:${++this.counter}`,
      title: input.title,
      summary: input.summary,
      ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
      ...(input.assessment !== undefined ? { assessment: input.assessment } : {}),
      ...(input.proposedEdits !== undefined ? { proposedEdits: input.proposedEdits } : {}),
      status: "open",
      history: [entry],
    };
    this.proposals.push(prop);
    return prop;
  }

  get(id: string): EvolutionProposal | undefined {
    return this.proposals.find((p) => p.id === id);
  }

  list(filter?: EvolutionFilter): EvolutionProposal[] {
    const limit = filter?.limit ?? 1000;
    return this.proposals.filter((p) => matchesEvolution(p, filter)).slice(0, limit);
  }

  accept(id: string, ctx: { principal: string }, note?: string): EvolutionProposal {
    return this.transition(id, ctx, "accepted", note);
  }

  reject(id: string, ctx: { principal: string }, reason?: string): EvolutionProposal {
    return this.transition(id, ctx, "rejected", reason);
  }

  private transition(
    id: string,
    ctx: { principal: string },
    to: Exclude<EvolutionHistoryAction, "proposed">,
    note?: string
  ): EvolutionProposal {
    const prop = this.get(id);
    if (!prop) throw new Error(`no evolution proposal "${id}"`);
    if (prop.status !== "open") {
      throw new Error(`evolution proposal "${id}" is ${prop.status} (terminal) — cannot ${to}`);
    }
    const principal = requirePrincipal(ctx.principal);
    prop.status = to;
    prop.history.push({ action: to, principal, time: nowIso(), ...(note !== undefined ? { note } : {}) });
    return prop;
  }
}

// ── Sqlite store (durable twin; shares the graph db handle) ──────────────

/**
 * Durable EvolutionStore sharing the sqlite Database handle of a
 * SqliteGraphStore. Whole-record JSON column (proposals are small, queried by
 * list); CREATE TABLE IF NOT EXISTS does NOT bump user_version — an existing
 * v0.4 db upgrades in place with no migration (audit_log precedent).
 */
export class SqliteEvolutionStore implements EvolutionStore {
  private readonly db: import("better-sqlite3").Database;

  constructor(db: import("better-sqlite3").Database) {
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS propositions (
        seq  INTEGER PRIMARY KEY AUTOINCREMENT,
        body TEXT NOT NULL
      )
    `);
  }

  propose(input: EvolutionProposalInput, ctx: { principal: string }): EvolutionProposal {
    const mem = new InMemoryEvolutionStore();
    const prop = mem.propose(input, ctx);
    const stripped = { ...prop };
    delete (stripped as { id?: string }).id; // seq is the source of the id
    const info = this.db
      .prepare("INSERT INTO propositions (body) VALUES (?)")
      .run(JSON.stringify(stripped));
    return { ...prop, id: `prop:${Number(info.lastInsertRowid)}` };
  }

  get(id: string): EvolutionProposal | undefined {
    const seq = parseEvolutionId(id);
    const row = this.db.prepare("SELECT body FROM propositions WHERE seq = ?").get(seq) as
      | { body: string }
      | undefined;
    return row ? { ...(JSON.parse(row.body) as EvolutionProposal), id } : undefined;
  }

  list(filter?: EvolutionFilter): EvolutionProposal[] {
    const rows = this.db
      .prepare("SELECT seq, body FROM propositions ORDER BY seq ASC")
      .all() as Array<{ seq: number; body: string }>;
    const proposals = rows.map((r) => ({ ...(JSON.parse(r.body) as EvolutionProposal), id: `prop:${r.seq}` }));
    const limit = filter?.limit ?? 1000;
    return proposals.filter((p) => matchesEvolution(p, filter)).slice(0, limit);
  }

  accept(id: string, ctx: { principal: string }, note?: string): EvolutionProposal {
    return this.transition(id, ctx, "accepted", note);
  }

  reject(id: string, ctx: { principal: string }, reason?: string): EvolutionProposal {
    return this.transition(id, ctx, "rejected", reason);
  }

  private transition(
    id: string,
    ctx: { principal: string },
    to: Exclude<EvolutionHistoryAction, "proposed">,
    note?: string
  ): EvolutionProposal {
    const seq = parseEvolutionId(id);
    const row = this.db.prepare("SELECT body FROM propositions WHERE seq = ?").get(seq) as
      | { body: string }
      | undefined;
    if (!row) throw new Error(`no evolution proposal "${id}"`);
    const prop = { ...(JSON.parse(row.body) as EvolutionProposal), id };
    if (prop.status !== "open") {
      throw new Error(`evolution proposal "${id}" is ${prop.status} (terminal) — cannot ${to}`);
    }
    const principal = requirePrincipal(ctx.principal);
    const updated: EvolutionProposal = {
      ...prop,
      status: to,
      history: [
        ...prop.history,
        { action: to, principal, time: nowIso(), ...(note !== undefined ? { note } : {}) },
      ],
    };
    this.db
      .prepare("UPDATE propositions SET body = ? WHERE seq = ?")
      .run(JSON.stringify(updated), seq);
    return updated;
  }
}
