// claw-graph v0.7.0 — devclaw role.ts hand-mirror fixture (D2 drift guard)
//
// Hand-mirror of devclaw/src/permissions/role.ts (DevClaw v9.0.0-rc.25, ADR-008):
//   PERSONA_TO_ROLE (5 personas, single-element roles)  ↔  personas
//   STAGE_TO_ROLE (9 stages)                             ↔  stageRoles
// Family schema double-copy drift pattern: this fixture is the claw-graph copy;
// devclaw role.ts is the source. When devclaw role.ts changes → refresh this
// fixture + run tests/role-map.test.ts smoke (README §role-map adapter refresh path).
// ROLE_PERMISSIONS_V2 substage bits are NOT mirrored (out of scope this version —
// referenced only in the detailed design, substage granularity stays out of graph).
//
// Licensed under the Apache License, Version 2.0

import type { RoleMapSnapshot } from "./role-map";

export const DEVCLAW_ROLE_MAP_SNAPSHOT: RoleMapSnapshot = {
  version: "v9.0.0-rc.25",
  personas: [
    { id: "friday", name: "Friday", roles: ["Architect"] },
    { id: "jarvis", name: "Jarvis", roles: ["Coder"] },
    { id: "edith", name: "Edith", roles: ["Tester"] },
    { id: "karen", name: "Karen", roles: ["Releaser"] },
    { id: "peter", name: "Peter", roles: ["Owner"] },
  ],
  stageRoles: [
    // order mirrors STAGE_TO_ROLE in devclaw role.ts (source order kept verbatim)
    { stage: "PLAN", role: "Architect" },
    { stage: "CODE", role: "Coder" },
    { stage: "BUILD", role: "Coder" },
    { stage: "TEST", role: "Tester" },
    { stage: "RELEASE", role: "Releaser" },
    { stage: "DEPLOY", role: "Releaser" },
    { stage: "OPERATE", role: "Releaser" },
    { stage: "OBSERVE", role: "Architect" },
    { stage: "GOVERN", role: "Architect" },
  ],
};
