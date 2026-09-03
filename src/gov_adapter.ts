// claw-graph v0.7.0 — gov adapter: pluggable structural adapter over a claw-gov-style permission matrix
//
// D1 decision: core stays dependency-free — GovMatrixLike is duck-typed (zero
// claw-gov import; grep-guarded in tests/gov-guard.test.ts) and the matrix is
// injected by the host at composition time. The adapter only translates the
// gate's (principal, GraphAction, subject) call into the matrix's
// (role, resource, action) space and passes {allowed, reason} back through.
//
// Mapping semantics:
// - roleFor (default): strip a "role:" prefix — role:ArchitectAgent → ArchitectAgent,
//   which lands in the claw-gov AgentRole namespace (E9 same-namespace evidence).
//   Unknown principals (e.g. role:AgentUser → AgentUser, not an AgentRole) simply
//   exact-match nothing → matrix default-deny (safe failure).
// - resourceFor (default): claw-gov matrix has NO glob (only exact + resource "*");
//   graph subjects reduce to type-level resources: node:* → "graph:node",
//   edge:* → "graph:edge". Gov matrix acts as the type-level gate; fine-grained
//   stays with DefaultPermissionChecker (gate takes a single checker — no chaining).
// - action passes through verbatim (GraphAction 4 values).
//
// Matrix config (addRule / loadFromConfig with PermissionConfig JSON) lives on the
// host side. Rule example: {id:"gov-add-node", role:"ArchitectAgent",
// resource:"graph:node", action:"add-node", allowed:true}.
//
// Licensed under the Apache License, Version 2.0

import type { GraphAction, PermissionChecker } from "./gate";

/** Duck-typed claw-gov PermissionMatrix surface (same checkPermission shape — no import). */
export interface GovMatrixLike {
  checkPermission(role: string, resource: string, action: string): { allowed: boolean; reason?: string };
}

export interface GovCheckerOptions {
  /** principal → gov role. Default strips a "role:" prefix. */
  roleFor?: (principal: string) => string;
  /** (action, subject) → gov resource. Default reduces node:* / edge:* to graph:node / graph:edge. */
  resourceFor?: (action: GraphAction, subject: string) => string;
}

function stripRolePrefix(principal: string): string {
  return principal.startsWith("role:") ? principal.slice("role:".length) : principal;
}

function reduceToTypeResource(_action: GraphAction, subject: string): string {
  if (subject.startsWith("node:")) return "graph:node";
  if (subject.startsWith("edge:")) return "graph:edge";
  return subject; // unknown subject shape: pass through, matrix exact-match default-deny guards it
}

export function govPermissionChecker(matrix: GovMatrixLike, opts?: GovCheckerOptions): PermissionChecker {
  const roleFor = opts?.roleFor ?? stripRolePrefix;
  const resourceFor = opts?.resourceFor ?? reduceToTypeResource;
  return {
    check(principal: string, action: GraphAction, subject: string): { allowed: boolean; reason?: string } {
      return matrix.checkPermission(roleFor(principal), resourceFor(action, subject), action);
    },
  };
}
