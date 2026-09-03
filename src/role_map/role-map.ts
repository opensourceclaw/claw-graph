// claw-graph v0.7.0 — role-map adapter: devclaw canonical role contract snapshot → governed graph writes
//
// Snapshot contract (D2): pure TS types hand-mirroring devclaw role.ts
// (PERSONA_TO_ROLE ↔ personas, STAGE_TO_ROLE ↔ stageRoles) — no devclaw import,
// drift defended by the fixture + smoke key assertions in tests/role-map.test.ts.
// Write path (D4): generator output is submitted through the existing
// GovernedWriteGate under ROLE_MAP_PRINCIPAL; re-import over the same graph is
// rejected (DuplicateWriteError → conflict stage), NOT upserted.
//
// Licensed under the Apache License, Version 2.0

import type { Edge, Node, Provenance } from "../model";
import type { PermissionRule } from "../gate";

// ── Snapshot contract (D2) ──────────────────────────────────────────────

/** One persona — hand-mirror of a PERSONA_TO_ROLE entry (key + canonical roles). */
export interface RoleMapEntry {
  id: string; // persona key, e.g. "friday"
  name: string; // display name (graph schema attrs.name is required; devclaw source has no display name)
  roles: string[]; // canonical roles; devclaw 现行全单元素 (E5), future multi-role = schema limitation, README notes
}

/** One stage→canonical-role mapping — hand-mirror of an STAGE_TO_ROLE entry. */
export interface StageRoleEntry {
  stage: string; // stage label, e.g. "PLAN"
  role: string; // canonical role, e.g. "Architect"
}

/** Contractual role-map snapshot. `version` is the devclaw source reference, written into provenance.source. */
export interface RoleMapSnapshot {
  version: string;
  personas: RoleMapEntry[];
  stageRoles: StageRoleEntry[];
}

// ── Import principal + permission (D4: default-deny; never taken from params/snapshot) ──

/** Trusted writer identity for role-map imports. Module constant — never read from params or snapshot fields. */
export const ROLE_MAP_PRINCIPAL = "role:graph-gov-adapter";

/** Single allow-list rule: role-map import only. Every other principal is default-deny (no rule matches). */
export function roleMapPermissionRules(): PermissionRule[] {
  return [{ id: "role-map-import", principal: ROLE_MAP_PRINCIPAL, subject: "*", action: "add-*", allowed: true }];
}

// ── Write generator (D3: C2 anchor nodes, zero NODE_TYPES change) ────────

/**
 * Pure generator: snapshot → C2 anchor graph. No store/gate dependency.
 * - persona → agent node `persona:friday`, attrs {name, role} (roles[0]; fixture asserts single-element)
 * - role anchor → agent node `role:Architect`, attrs {name} (position placeholder, not a persona)
 * - stage anchor → artifact node `stage:PLAN`, attrs {name, kind:"stage"}
 * - edges: persona has-capability role (PERSONA_TO_ROLE), role has-capability stage (STAGE_TO_ROLE)
 * Deterministic: nodes sorted by id, edges by (from, to, predicate).
 * `opts.time` is injectable for deterministic replay/tests; defaults to now (ISO-8601).
 */
export function generateRoleMapWrites(snapshot: RoleMapSnapshot, opts?: { time?: string }): { nodes: Node[]; edges: Edge[] } {
  const provenance: Provenance = {
    actor: ROLE_MAP_PRINCIPAL,
    action: "import",
    time: opts?.time ?? new Date().toISOString(),
    source: snapshot.version,
  };

  const nodes: Node[] = [];
  const edges: Edge[] = [];

  const roleIds = new Set<string>();

  for (const persona of snapshot.personas) {
    const role = persona.roles[0];
    if (role === undefined) {
      throw new Error(`persona "${persona.id}" has no canonical role; role-map import requires exactly one (devclaw 现行全单元素)`);
    }
    roleIds.add(role);
    nodes.push({
      id: `persona:${persona.id}`,
      type: "agent",
      attrs: { name: persona.name, role },
      provenance,
    });
  }

  for (const { role } of snapshot.stageRoles) roleIds.add(role);
  for (const role of [...roleIds].sort()) {
    nodes.push({ id: `role:${role}`, type: "agent", attrs: { name: role }, provenance });
  }

  for (const { stage } of snapshot.stageRoles) {
    nodes.push({ id: `stage:${stage}`, type: "artifact", attrs: { name: stage, kind: "stage" }, provenance });
  }

  for (const persona of snapshot.personas) {
    edges.push({
      from: `persona:${persona.id}`,
      to: `role:${persona.roles[0]}`,
      predicate: "has-capability",
      status: "active",
      provenance,
    });
  }
  for (const { stage, role } of snapshot.stageRoles) {
    edges.push({
      from: `role:${role}`,
      to: `stage:${stage}`,
      predicate: "has-capability",
      status: "active",
      provenance,
    });
  }

  nodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  edges.sort((a, b) => `${a.from}\u0001${a.to}\u0001${a.predicate}` < `${b.from}\u0001${b.to}\u0001${b.predicate}` ? -1 : 1);
  return { nodes, edges };
}
