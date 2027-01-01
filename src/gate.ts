// claw-graph v0.1.0 — Governed write gate: schema → permission → invariant → conflict, with rollback
//
// Contract note (design-review 2026-09-03, 2 fixes applied):
//  - PermissionRule uses `allowed: boolean`, matching the claw-gov v7.7.2
//    PermissionConfig field shape (a 0.4 ClawGovAdapter = name mapping only)
//  - Lightweight coupling: claw-graph owns the 5-line PermissionChecker interface;
//    no npm dependency on claw-gov (charter risk 3 → contract alignment, not code dep)
//
// Licensed under the Apache License, Version 2.0

import { validateEdge, validateNode } from "./model";
import type { Edge, EdgePredicate, Node, NodeId } from "./model";
import type { EdgePatch, GraphReader, GraphTransaction, NodePatch } from "./store";
import { DuplicateWriteError } from "./store";
import type { AuditEntry, AuditStore, AuditSnapshot } from "./audit";
import { TX_STAGED_AUDIT } from "./audit-features";

// ── Violation types ──────────────────────────────────────────────────────

export type GateStage = "schema" | "permission" | "invariant" | "conflict";

export interface Violation {
  stage: GateStage;
  message: string;
}

export class GraphWriteError extends Error {
  readonly violations: Violation[];
  constructor(violations: Violation[]) {
    super(`governed write rejected: ${violations.map((v) => `[${v.stage}] ${v.message}`).join("; ")}`);
    this.name = "GraphWriteError";
    this.violations = violations;
  }
}

// ── Permission (lightweight coupling; contract aligned with claw-gov) ───

export type GraphAction = "add-node" | "add-edge" | "update-node" | "update-edge";

export interface PermissionChecker {
  /** Default-deny when no rule matches. */
  check(principal: string, action: GraphAction, subject: string): { allowed: boolean; reason?: string };
}

/**
 * Rule JSON shape mirrors claw-gov v7.7.2 PermissionConfig rules
 * ({ id, role, resource, action, allowed } — claw-gov uses `allowed: boolean`).
 * principal/subject/action support `*` wildcards.
 */
export interface PermissionRule {
  id: string;
  principal: string; // principal or "*"
  subject: string; // graph resource glob: "graph:*" / "node:task-*" / "edge:*"
  action: string; // GraphAction or glob: "add-*" / "*"
  allowed: boolean;
}

export function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`);
}

export class DefaultPermissionChecker implements PermissionChecker {
  constructor(private readonly rules: PermissionRule[]) {}

  check(principal: string, action: GraphAction, subject: string): { allowed: boolean; reason?: string } {
    for (const rule of this.rules) {
      if (rule.principal !== principal && rule.principal !== "*") continue;
      if (!globToRegExp(rule.action).test(action)) continue;
      if (!globToRegExp(rule.subject).test(subject)) continue;
      return rule.allowed ? { allowed: true } : { allowed: false, reason: `denied by rule "${rule.id}"` };
    }
    return { allowed: false, reason: `no permission rule for ${principal} ${action} ${subject}` };
  }
}

// ── Invariants ───────────────────────────────────────────────────────────

export type WriteOp =
  | { kind: "add-node"; node: Node }
  | { kind: "add-edge"; edge: Edge }
  | { kind: "update-node"; id: NodeId; patch: NodePatch }
  | { kind: "update-edge"; key: { from: NodeId; to: NodeId; predicate: EdgePredicate }; patch: EdgePatch };

/** A graph invariant: violation message, or null when the graph stays consistent. */
export type GraphInvariant = (graph: GraphReader, op: WriteOp) => string | null;

export function subjectOf(op: WriteOp): string {
  switch (op.kind) {
    case "add-node":
      return `node:${op.node.id}`;
    case "add-edge":
      return `edge:${op.edge.from}:${op.edge.to}:${op.edge.predicate}`;
    case "update-node":
      return `node:${op.id}`;
    case "update-edge":
      return `edge:${op.key.from}:${op.key.to}:${op.key.predicate}`;
  }
}

function edgeEndpointsOf(op: WriteOp): { from?: string; to?: string; predicate?: EdgePredicate } {
  if (op.kind === "add-edge") return { from: op.edge.from, to: op.edge.to, predicate: op.edge.predicate };
  if (op.kind === "update-edge") return { from: op.key.from, to: op.key.to, predicate: op.key.predicate };
  return {};
}

/** Default invariant set: no self-loops. Uniqueness is enforced as the conflict check. */
export const DEFAULT_INVARIANTS: GraphInvariant[] = [
  (graph, op) => {
    const { from, to, predicate } = edgeEndpointsOf(op);
    if (from !== undefined && from === to) {
      return `self-loop edge ${from} -${predicate}-> ${from} violates no-self-loop invariant`;
    }
    return null;
  },
];

// ── Governed write gate ──────────────────────────────────────────────────

export interface WriteContext {
  principal: string; // aligned with provenance.actor semantics
}

/** Guarded handle over one transaction; any violation rolls the whole tx back. */
export interface GuardedWrite {
  addNode(node: Node): GuardedWrite;
  addEdge(edge: Edge): GuardedWrite;
  updateNode(id: NodeId, patch: NodePatch): GuardedWrite;
  updateEdge(from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch): GuardedWrite;
  commit(): void;
}

export class GovernedWriteGate {
  constructor(
    private readonly store: GraphReader & { beginTx(): GraphTransaction },
    private readonly permission: PermissionChecker,
    private readonly invariants: GraphInvariant[] = DEFAULT_INVARIANTS,
    private readonly audit?: AuditStore
  ) {}

  guarded(ctx: WriteContext): GuardedWrite {
    const tx = this.store.beginTx();
    const principal = ctx.principal;
    const resolver = (id: NodeId) => this.store.getNode(id)?.type;
    // Audit trail (T3b): successful ops are staged here and flushed on
    // commit; violations never reach the trail (the write did not happen).
    const pendingAudit: Omit<AuditEntry, "seq" | "time">[] = [];
    /**
     * NOTE: audit routing branches on `TX_STAGED_AUDIT` (src/audit-features.ts).
     * Stores carrying that flag (LogAuditStore) record entries inside the open tx —
     * they ride the commit record and are atomic with graph ops.
     * Stores without it keep the legacy collect-then-flush semantics.
     * Do not assume all AuditStore implementations support tx-staged semantics.
     */
    const auditAfter = (entry: Omit<AuditEntry, "seq" | "time">): void => {
      if (!this.audit) return;
      // v0.18 (log backend): tx-staged audit stores record within the open tx —
      // entries ride the tx's commit record (atomic with graph ops) and are
      // discarded with the tx on rollback. Legacy stores keep collect-then-flush.
      // (double cast via unknown: AuditStore has no index signature — the
      // design sketch's single cast does not typecheck; semantics unchanged)
      if ((this.audit as unknown as Record<string, unknown>)[TX_STAGED_AUDIT]) this.audit.append(entry);
      else pendingAudit.push(entry);
    };
    const snapshotNode = (n: Node): AuditSnapshot => ({ attrs: n.attrs });
    const snapshotEdge = (e: Edge): AuditSnapshot => ({
      status: e.status,
      ...(e.confidence !== undefined ? { confidence: e.confidence } : {}),
    });

    const reject = (stage: GateStage, message: string): never => {
      tx.rollback();
      throw new GraphWriteError([{ stage, message }]);
    };
    const apply = (write: () => void): void => {
      try {
        write();
      } catch (e) {
        if (e instanceof DuplicateWriteError) reject("conflict", e.message);
        throw e;
      }
    };

    // schema → permission → invariant; conflict is detected by the store write.
    const guard = (op: WriteOp): void => {
      switch (op.kind) {
        case "add-node": {
          const v = validateNode(op.node);
          if (!v.valid) reject("schema", v.errors.join("; "));
          break;
        }
        case "add-edge": {
          const v = validateEdge(op.edge, { resolveNodeType: resolver });
          if (!v.valid) reject("schema", v.errors.join("; "));
          break;
        }
        case "update-node": {
          const cur = this.store.getNode(op.id);
          if (!cur) {
            reject("invariant", `cannot update node "${op.id}": node does not exist`);
          } else {
            const v = validateNode({ ...cur, attrs: op.patch.attrs });
            if (!v.valid) reject("schema", v.errors.join("; "));
          }
          break;
        }
        case "update-edge": {
          const cur = this.store.getEdge(op.key.from, op.key.to, op.key.predicate);
          if (!cur) {
            reject("invariant", `cannot update edge ${op.key.from} -${op.key.predicate}-> ${op.key.to}: edge does not exist`);
          } else {
            const v = validateEdge({ ...cur, ...op.patch }, { resolveNodeType: resolver });
            if (!v.valid) reject("schema", v.errors.join("; "));
          }
          break;
        }
      }
      const action: GraphAction =
        op.kind === "add-node" ? "add-node" : op.kind === "add-edge" ? "add-edge" : op.kind === "update-node" ? "update-node" : "update-edge";
      const p = this.permission.check(principal, action, subjectOf(op));
      if (!p.allowed) reject("permission", p.reason ?? "permission denied");
      for (const inv of this.invariants) {
        const msg = inv(this.store, op);
        if (msg) reject("invariant", msg);
      }
    };

    const handle: GuardedWrite = {
      addNode: (node: Node) => {
        guard({ kind: "add-node", node });
        apply(() => tx.addNode(node));
        auditAfter({ principal, action: "add-node", entity: `node:${node.id}`, after: snapshotNode(node) });
        return handle;
      },
      addEdge: (edge: Edge) => {
        guard({ kind: "add-edge", edge });
        apply(() => tx.addEdge(edge));
        auditAfter({ principal, action: "add-edge", entity: `edge:${edge.from}:${edge.to}:${edge.predicate}`, after: snapshotEdge(edge) });
        return handle;
      },
      updateNode: (id: NodeId, patch: NodePatch) => {
        guard({ kind: "update-node", id, patch });
        const prev = this.store.getNode(id);
        apply(() => tx.updateNode(id, patch));
        auditAfter({
          principal,
          action: "update-node",
          entity: `node:${id}`,
          // guard guarantees existence (otherwise it rejected above)
          ...(prev ? { before: snapshotNode(prev), after: snapshotNode({ ...prev, attrs: patch.attrs } as Node) } : {}),
        });
        return handle;
      },
      updateEdge: (from: NodeId, to: NodeId, predicate: EdgePredicate, patch: EdgePatch) => {
        guard({ kind: "update-edge", key: { from, to, predicate }, patch });
        const prev = this.store.getEdge(from, to, predicate);
        apply(() => tx.updateEdge(from, to, predicate, patch));
        auditAfter({
          principal,
          action: "update-edge",
          entity: `edge:${from}:${to}:${predicate}`,
          ...(prev ? { before: snapshotEdge(prev), after: snapshotEdge({ ...prev, ...patch } as Edge) } : {}),
        });
        return handle;
      },
      commit: () => {
        tx.commit();
        for (const entry of pendingAudit) {
          this.audit?.append(entry);
        }
      },
    };
    return handle;
  }
}
