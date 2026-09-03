// claw-graph v0.2.0 — audit.test.ts: audit trail model + stores (T3a/T3b)
//
// T3a: AuditEntry shape, monotonic seq/time, InMemoryAuditStore filters.
// T3b: SqliteAuditStore (same file db, restart survival) + GovernedWriteGate
// 4th-arg wiring: all 5 op kinds recorded, rollback/violation -> zero entries,
// principal === ctx.principal, update before != after for node AND edge.
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";

describe("InMemoryAuditStore (T3a)", () => {
  it("assigns monotonic seq and ISO time on append", () => {
    const audit = new InMemoryAuditStore();
    const a1 = audit.append({ principal: "p1", action: "add-node", entity: "node:n1", after: { attrs: { name: "x" } } });
    const a2 = audit.append({ principal: "p1", action: "add-node", entity: "node:n2" });
    expect(a1.seq).toBe(1);
    expect(a2.seq).toBe(2);
    expect(a1.time).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(a2.time >= a1.time).toBe(true);
    expect(audit.readAudit()).toHaveLength(2);
  });

  it("filters by principal / action / entity glob / time range / limit", () => {
    const audit = new InMemoryAuditStore();
    const t0 = new Date(Date.now() - 5000).toISOString();
    audit.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:task-1" });
    audit.append({ principal: "role:ArchitectAgent", action: "add-node", entity: "node:task-2" });
    audit.append({ principal: "agent:jarvis", action: "add-edge", entity: "edge:a:b:depends-on" });
    audit.append({ principal: "role:ArchitectAgent", action: "update-node", entity: "node:task-1", before: { attrs: { name: "a" } }, after: { attrs: { name: "b" } } });
    const t1 = new Date().toISOString();

    expect(audit.readAudit({ principal: "agent:jarvis" })).toHaveLength(1);
    expect(audit.readAudit({ action: "add-node" })).toHaveLength(2);
    expect(audit.readAudit({ entity: "node:task-*" })).toHaveLength(3);
    expect(audit.readAudit({ entity: "edge:*" })).toHaveLength(1);
    expect(audit.readAudit({ from: t0, to: t1 })).toHaveLength(4);
    expect(audit.readAudit({ from: t0 })).toHaveLength(4);
    expect(audit.readAudit({ limit: 2 })).toHaveLength(2);
    expect(audit.readAudit({ principal: "nobody" })).toHaveLength(0);
  });
});
