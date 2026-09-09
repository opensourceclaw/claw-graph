// claw-graph v0.11 — evidence package T2 + T4: registry snapshot, graph-side
// aggregation (T2), then bundle assembly / crossCheck / contentHash (T4).
// F1 devclawRun980 (v9.8.0 five-role closed loop, 19 events) through the
// governed gate, then gatherRunEvidence / collectPipelineEvidence: registry
// definition order (never insertion order), persona→executor inversion
// (test→edith), importedAt = provenance.time, auditSeq = first add-node
// (absent without audit injection). E2/E3 honesty: completedAt comes ONLY
// from the raw mirror, never synthesized from the graph. T4: F2 REAL GitHub
// response copies (90b0b38c / release 382891668) fed through an injected
// http adapter — zero network; crossCheck R1/R2 rule table, contentHash
// determinism, summary = registry-closing event per role.
//
// Licensed under the Apache License, Version 2.0

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import type { AuditStore } from "../src/audit";
import type { EvidenceBundle } from "../src/evidence_bundle";
import { collectPipelineEvidence } from "../src/evidence_bundle";
import { SUBSTAGE_REGISTRY, gatherRunEvidence } from "../src/evidence_bundle";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { GithubAnchors } from "../src/github_anchors";
import { GithubUnavailableError, githubHttpAnchors } from "../src/github_anchors";
import type { GraphStore } from "../src/store";
import { InMemoryGraphStore } from "../src/store";
import {
  DEVCLAW_RUN_FIXTURES,
  RUN_IMPORT_PRINCIPAL,
  generateRunWrites,
  parseDevclawRun,
  runImportPermissionRules,
} from "../src/run_import";
import type { GithubResponseCopy } from "./github-responses-980";
import {
  devclawReleaseV980,
  devclawTagRefV980,
} from "./github-responses-980";

const FIXED_TIME = "2026-09-05T02:00:00.000Z";

interface RunHarness {
  store: GraphStore;
  audit: AuditStore;
  gate: GovernedWriteGate;
}

function harness(): RunHarness {
  const audit = new InMemoryAuditStore();
  const store = new InMemoryGraphStore();
  const gate = new GovernedWriteGate(
    store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
    audit
  );
  return { store, audit, gate };
}

/** Import a raw run at FIXED_TIME. Returns the run root node id. */
function importRun(h: RunHarness, raw: Record<string, unknown>, source: string): string {
  const parsed = parseDevclawRun(raw);
  expect(parsed.ok).toBe(true);
  const { nodes, edges } = generateRunWrites(parsed, { time: FIXED_TIME, source });
  const guard = h.gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
  for (const n of nodes) guard.addNode(n);
  for (const e of edges) guard.addEdge(e);
  guard.commit();
  return `pipeline:${parsed.pipelineId}`;
}

// Registry order expectations shared by several tests. F1 closes the run at
// RELEASE (registry prefix): PLAN 3+CODE 5+BUILD 3+TEST 4+RELEASE 4 = the
// first 19 registry entries in definition order.
const F1_REGISTRY_ORDER = SUBSTAGE_REGISTRY.slice(0, 19).map((s) => s.id);

describe("SUBSTAGE_REGISTRY snapshot (T2, erratum-ruled 27)", () => {
  it("holds all 27 devclaw v9.8.0 substages — e2e-scenarios included (TEST 4)", () => {
    expect(SUBSTAGE_REGISTRY).toHaveLength(27);
    const ids = SUBSTAGE_REGISTRY.map((s) => s.id);
    // first + last per machine parse of devclaw tag 90b0b38c
    expect(ids[0]).toBe("requirements");
    expect(ids[ids.length - 1]).toBe("rsi-trigger");
    expect(ids).toContain("e2e-scenarios");
    expect(ids).toContain("acceptance");
  });

  it("stage buckets: PLAN 3 / CODE 5 / BUILD 3 / TEST 4 / RELEASE 4 / DEPLOY 2 / OPERATE 2 / OBSERVE 2 / GOVERN 2", () => {
    const counts = new Map<string, number>();
    for (const s of SUBSTAGE_REGISTRY) counts.set(s.stage, (counts.get(s.stage) ?? 0) + 1);
    expect(Object.fromEntries(counts)).toEqual({
      PLAN: 3,
      CODE: 5,
      BUILD: 3,
      TEST: 4,
      RELEASE: 4,
      DEPLOY: 2,
      OPERATE: 2,
      OBSERVE: 2,
      GOVERN: 2,
    });
    const testIds = SUBSTAGE_REGISTRY.filter((s) => s.stage === "TEST").map((s) => s.id);
    expect(testIds).toEqual(["testing", "e2e-scenarios", "performance-test", "acceptance"]);
  });

  it("evidence-role coverage: exactly 7 of 27, one role per covered id", () => {
    const asked = SUBSTAGE_REGISTRY.filter((s) => s.role !== undefined);
    expect(asked).toHaveLength(7);
    expect(new Set(asked.map((s) => s.role))).toEqual(new Set(["design", "implement", "accept", "approve", "release"]));
    const byId = Object.fromEntries(asked.map((s) => [s.id, s.role]));
    expect(byId).toEqual({
      "detailed-design": "design",
      implementation: "implement",
      testing: "accept",
      acceptance: "accept",
      "release-approval": "approve",
      "github-release": "release",
      "npm-publish": "release",
    });
  });

  it("registry covers devclaw's full chain from requirements to rsi-trigger, no duplicate ids", () => {
    const ids = SUBSTAGE_REGISTRY.map((s) => s.id);
    expect(new Set(ids).size).toBe(27);
    // nextSubStage links the machine parse confirmed inside devclaw v9.8.0
    expect(ids).toContain("security-scan");
    expect(ids.indexOf("security-scan")).toBeLessThan(ids.indexOf("testing"));
    expect(ids.indexOf("testing")).toBeLessThan(ids.indexOf("e2e-scenarios"));
    expect(ids.indexOf("e2e-scenarios")).toBeLessThan(ids.indexOf("performance-test"));
    expect(ids.indexOf("acceptance")).toBeLessThan(ids.indexOf("git-commit"));
  });
});

describe("gatherRunEvidence on F1 devclawRun980 (T2)", () => {
  it("returns the full 19-event closed loop in registry definition order", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });

    expect(ev.events).toHaveLength(19);
    expect(ev.unknownSubstages).toEqual([]);
    // registry definition order — the whole event sequence is a registry prefix
    expect(ev.events.map((e) => e.substage)).toEqual(F1_REGISTRY_ORDER);
    // stage sequence: PLAN 3 + CODE 5 + BUILD 3 + TEST 4 + RELEASE 4
    expect(ev.events.map((e) => e.stage)).toEqual([
      ...Array(3).fill("PLAN"),
      ...Array(5).fill("CODE"),
      ...Array(3).fill("BUILD"),
      ...Array(4).fill("TEST"),
      ...Array(4).fill("RELEASE"),
    ]);
  });

  it("status comes from node attrs; completedAt is NEVER synthesized (E2/E3 honesty)", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    for (const e of ev.events) {
      expect(e.status).toBe("completed");
      expect(e).not.toHaveProperty("completedAt");
      expect(e.graph).not.toHaveProperty("completedAt");
    }
  });

  it("persona→executor inversion: all five roles resolve (test→edith bijection locked)", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    const bySub = Object.fromEntries(ev.events.map((e) => [e.substage, e]));
    // PLAN → friday, TEST → test via persona:edith, RELEASE → karen/peter
    expect(bySub.requirements).toMatchObject({ executor: "friday", persona: "friday" });
    expect(bySub["detailed-design"]).toMatchObject({ executor: "jarvis", persona: "jarvis" });
    expect(bySub["design-review"]).toMatchObject({ executor: "friday", persona: "friday" });
    expect(bySub.testing).toMatchObject({ executor: "test", persona: "edith" });
    expect(bySub.acceptance).toMatchObject({ executor: "test", persona: "edith" });
    expect(bySub["git-commit"]).toMatchObject({ executor: "friday", persona: "friday" });
    expect(bySub["release-approval"]).toMatchObject({ executor: "peter", persona: "peter" });
    expect(bySub["github-release"]).toMatchObject({ executor: "karen", persona: "karen" });
    expect(bySub["npm-publish"]).toMatchObject({ executor: "karen", persona: "karen" });
    // full set check: all 19 events carry an executor (ledger wrote them all)
    expect(ev.events.every((e) => e.executor !== undefined && e.persona !== undefined)).toBe(true);
  });

  it("importedAt = node provenance.time (FIXED_TIME batch); run root carries the same", () => {
    const h = harness();
    const rootId = importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.importedAt).toBe(FIXED_TIME);
    expect(h.store.getNode(rootId)?.provenance.time).toBe(FIXED_TIME);
    for (const e of ev.events) expect(e.graph.importedAt).toBe(FIXED_TIME);
  });

  it("auditSeq = seq of the entity's first add-node; degraded to absent when audit is not injected", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const withAudit = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    for (const e of withAudit.events) {
      const records = h.audit.readAudit({ entity: `node:${e.graph.nodeId}`, action: "add-node" });
      expect(records).toHaveLength(1);
      expect(e.graph.auditSeq).toBe(records[0].seq);
      expect(Number.isInteger(e.graph.auditSeq)).toBe(true);
    }
    const withoutAudit = gatherRunEvidence(h.store, "devclawRun980");
    for (const e of withoutAudit.events) expect(e.graph).not.toHaveProperty("auditSeq");
  });
});

describe("aggregation order + degradation (T2)", () => {
  it("order follows the registry, never insertion order (shuffled buckets + reversed entries)", () => {
    const h = harness();
    const raw = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.devclawRun980)) as Record<string, unknown>;
    // rebuild subStages with deliberately scrambled key order
    const buckets = Object.entries(raw.subStages as Record<string, Record<string, unknown>>);
    const reversed = buckets.reverse().map(([stage, entries]) => {
      const revEntries: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(entries).reverse()) {
        revEntries[name] = value;
      }
      return [stage, revEntries] as const;
    });
    raw.subStages = Object.fromEntries(reversed);
    importRun(h, raw, "fixture:devclawRun980-shuffled");

    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.events.map((e) => e.substage)).toEqual(F1_REGISTRY_ORDER);
    expect(ev.events.map((e) => e.stage)).toEqual([
      ...Array(3).fill("PLAN"),
      ...Array(5).fill("CODE"),
      ...Array(3).fill("BUILD"),
      ...Array(4).fill("TEST"),
      ...Array(4).fill("RELEASE"),
    ]);
  });

  it("a run imported with no coordination edges yields events with executor omitted (never guessed)", () => {
    const h = harness();
    // executorLedgerDegraded: same face, entries carry no executor
    importRun(h, DEVCLAW_RUN_FIXTURES.executorLedgerDegraded, "fixture:degraded");
    const ev = gatherRunEvidence(h.store, "pipeline-clawgraph-v0100-degraded", { audit: h.audit });
    expect(ev.events.length).toBeGreaterThan(0);
    for (const e of ev.events) {
      expect(e.executor).toBeUndefined();
      expect(e.persona).toBeUndefined();
    }
    // stage/order still answered from the registry (that is the graph-side authority)
    expect(ev.events[0]).toMatchObject({ substage: "requirements", stage: "PLAN" });
  });

  it("unregistered substage names: stage 'unknown', question absent, listed in unknownSubstages, trail the registry", () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    // a foreign node inside the run's namespace (not produced by run-import)
    const guard = h.gate.guarded({ principal: RUN_IMPORT_PRINCIPAL });
    guard.addNode({
      id: "pipeline:devclawRun980:custom-sub",
      type: "task",
      attrs: { name: "custom-sub", status: "in_progress" },
      provenance: { actor: RUN_IMPORT_PRINCIPAL, action: "add", time: FIXED_TIME, source: "fixture:extras" },
    });
    guard.commit();

    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.events).toHaveLength(20);
    expect(ev.unknownSubstages).toEqual(["custom-sub"]);
    const custom = ev.events[ev.events.length - 1]; // trails in store iteration order
    expect(custom).toMatchObject({ substage: "custom-sub", stage: "unknown", status: "in_progress" });
    expect(custom).not.toHaveProperty("role");
    expect(custom.graph.importedAt).toBe(FIXED_TIME);
  });

  it("absent run in the graph → empty evidence, not an error", () => {
    const h = harness();
    const ev = gatherRunEvidence(h.store, "devclawRun980", { audit: h.audit });
    expect(ev.events).toEqual([]);
    expect(ev.unknownSubstages).toEqual([]);
    expect(ev.importedAt).toBe("");
  });
});

// ── T4: bundle assembly helpers ─────────────────────────────────────────────

const OK_NOW = "2026-09-05T03:00:00.000Z";

/** URL-suffix routes → verbatim copies; anything else is a 404 (same pattern as T3). */
function fakeFetcher(routes: Record<string, GithubResponseCopy>): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    for (const [suffix, copy] of Object.entries(routes)) {
      if (url.endsWith(suffix)) return new Response(copy.body, { status: copy.status });
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
}

/** F2 REAL-response adapter for opensourceclaw/devclaw (zero network). */
function devclawGithub(): GithubAnchors {
  return githubHttpAnchors({
    owner: "opensourceclaw",
    repo: "devclaw",
    fetcher: fakeFetcher({
      "/git/ref/tags/v9.8.0": devclawTagRefV980,
      "/releases/tags/v9.8.0": devclawReleaseV980,
    }),
  });
}

interface PatchedEntry {
  status?: string;
  executor?: string;
  completedAt?: number;
}

/** Deep clone of devclawRun980 with one subStage entry patched (status/executor/completedAt). */
function patchedRun(
  substage: string,
  patch: { status?: string; executor?: string; dropCompletedAt?: boolean }
): Record<string, unknown> {
  const clone = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.devclawRun980)) as {
    subStages: Record<string, Record<string, PatchedEntry>>;
  };
  let entry: PatchedEntry | undefined;
  for (const bucket of Object.values(clone.subStages)) {
    if (bucket[substage] !== undefined) {
      entry = bucket[substage];
      break;
    }
  }
  expect(entry).toBeDefined();
  if (patch.status !== undefined) entry!.status = patch.status;
  if (patch.executor !== undefined) entry!.executor = patch.executor;
  if (patch.dropCompletedAt === true) delete entry!.completedAt;
  return clone as unknown as Record<string, unknown>;
}

const TAG_REF_V980 = { commitSha: "90b0b38c638aba61baed9691e62f0657f10c298d", objectType: "commit" };

/** Deterministic fake: absent → getTagRef 404s; down → GithubUnavailableError. */
function stubGithub(conf: { absent?: boolean; down?: boolean }): GithubAnchors {
  return {
    async getTagRef() {
      if (conf.down === true) throw new GithubUnavailableError("github api 503 for git/ref/tags/v9.8.0");
      return conf.absent === true ? undefined : TAG_REF_V980;
    },
    async getRelease() {
      return undefined;
    },
    async getWorkflowRun() {
      return undefined;
    },
  };
}

function eventOf(b: EvidenceBundle, substage: string) {
  const hit = b.events.find((e) => e.substage === substage);
  expect(hit).toBeDefined();
  return hit!;
}

describe("collectPipelineEvidence — ok chain (T4: F1 graph + raw mirror + F2 REAL responses)", () => {
  async function okBundle(h: RunHarness) {
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    return collectPipelineEvidence(h.store, {
      pipelineId: "devclawRun980",
      audit: h.audit,
      now: OK_NOW,
      repo: { owner: "opensourceclaw", name: "devclaw" },
      releaseTag: "v9.8.0",
      github: devclawGithub(),
      raw: DEVCLAW_RUN_FIXTURES.devclawRun980,
    });
  }

  it("head + 19 events in registry order, cross ok everywhere, github.state ok", async () => {
    const h = harness();
    const b = await okBundle(h);
    expect(b.schema).toBe("claw-graph.evidence-bundle");
    expect(b.schemaVersion).toBe(1);
    expect(b.generatedAt).toBe(OK_NOW);
    expect(b.target).toEqual({ kind: "run", pipelineId: "devclawRun980" });
    expect(b.repo).toEqual({ owner: "opensourceclaw", name: "devclaw" });
    expect(b.releaseTag).toBe("v9.8.0");
    expect(b.github).toEqual({ state: "ok" });
    expect(b.events.map((e) => e.substage)).toEqual(F1_REGISTRY_ORDER);
    expect(b.events).toHaveLength(19);
    for (const e of b.events) expect(e.cross.state).toBe("ok");
    expect(b.events.some((e) => e.cross.note !== undefined)).toBe(false);
  });

  it("anchors ride only github-release + npm-publish (release face), from the F2 release anchor", async () => {
    const h = harness();
    const b = await okBundle(h);
    const anchor = { releaseTag: "v9.8.0", releaseUrl: "https://github.com/opensourceclaw/devclaw/releases/tag/v9.8.0" };
    for (const e of b.events) {
      if (e.substage === "github-release" || e.substage === "npm-publish") {
        expect(e.anchors).toEqual(anchor);
      } else {
        expect(e).not.toHaveProperty("anchors");
      }
    }
    // R3 presentation: tag deref = F2 measured value (E5 fact, never judged here)
    expect(b.release).toMatchObject({
      tagRef: { state: "ok" },
      commitSha: "90b0b38c638aba61baed9691e62f0657f10c298d",
      githubRelease: {
        releaseId: 382891668,
        htmlUrl: "https://github.com/opensourceclaw/devclaw/releases/tag/v9.8.0",
        publishedAt: "2026-09-04T17:04:17Z",
        authorLogin: "petercheng", // E12: GitHub account — never compared to executors
        name: "DevClaw v9.8.0",
      },
    });
  });

  it("completedAt comes ONLY from the raw mirror (E2) — exact ISO per event, never on graph", async () => {
    const h = harness();
    const b = await okBundle(h);
    const bySub = Object.fromEntries(b.events.map((e) => [e.substage, e]));
    expect(bySub.requirements.completedAt).toBe(new Date(1788523800000).toISOString());
    expect(bySub["github-release"].completedAt).toBe(new Date(1788541457000).toISOString());
    expect(bySub["npm-publish"].completedAt).toBe(new Date(1788541480000).toISOString());
    for (const e of b.events) {
      expect(e.completedAt).toBeDefined();
      expect(e.graph).not.toHaveProperty("completedAt");
    }
  });

  it("persona = persona-node display name; executor = role alias; summary closes per role on registry order", async () => {
    const h = harness();
    const b = await okBundle(h);
    const bySub = Object.fromEntries(b.events.map((e) => [e.substage, e]));
    expect(bySub.requirements).toMatchObject({ executor: "friday", persona: "Friday" });
    expect(bySub.testing).toMatchObject({ executor: "test", persona: "Edith" });
    expect(bySub["npm-publish"]).toMatchObject({ executor: "karen", persona: "Karen" });
    // Five-question answer key: registry-closing substage per role (accept → acceptance)
    expect(b.summary).toEqual({
      design: { substage: "detailed-design", executor: "jarvis", persona: "Jarvis" },
      implement: { substage: "implementation", executor: "jarvis", persona: "Jarvis" },
      accept: { substage: "acceptance", executor: "test", persona: "Edith" },
      approve: { substage: "release-approval", executor: "peter", persona: "Peter" },
      release: { substage: "npm-publish", executor: "karen", persona: "Karen" },
    });
  });

  it("graph facts ride into the bundle: auditSeq present with audit injection, absent without", async () => {
    const h = harness();
    const b = await okBundle(h);
    for (const e of b.events) {
      expect(e.graph.nodeId).toBe(`pipeline:devclawRun980:${e.substage}`);
      expect(e.graph.importedAt).toBe(FIXED_TIME);
      expect(Number.isInteger(e.graph.auditSeq)).toBe(true);
    }
    const h2 = harness();
    importRun(h2, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const noAudit = await collectPipelineEvidence(h2.store, {
      pipelineId: "devclawRun980",
      now: OK_NOW,
      releaseTag: "v9.8.0",
      github: devclawGithub(),
    });
    for (const e of noAudit.events) expect(e.graph).not.toHaveProperty("auditSeq");
  });
});

describe("crossCheck rules (T4, design D3 — R1 matrix + F3 + R2)", () => {
  const RELEASE_EVENT = "github-release";

  async function bundleFor(status: string, github: GithubAnchors, raw?: Record<string, unknown> | null) {
    const h = harness();
    importRun(h, patchedRun(RELEASE_EVENT, { status, dropCompletedAt: true }), `fixture:r1-${status}`);
    const base = { pipelineId: "devclawRun980", now: OK_NOW, releaseTag: "v9.8.0", github };
    // raw: omitted → same-status full mirror; null → deliberately no raw face
    const opts =
      raw === undefined
        ? { ...base, raw: patchedRun(RELEASE_EVENT, { status }) }
        : raw === null
          ? base
          : { ...base, raw };
    return { h, bundle: await collectPipelineEvidence(h.store, opts) };
  }

  it.each([
    { status: "completed", absent: false, expected: "ok" },
    { status: "completed", absent: true, expected: "mismatch" }, // F3 positive
    { status: "pending", absent: true, expected: "ok" }, // F3 negative
    { status: "pending", absent: false, expected: "mismatch" },
  ] as const)(
    "R1 matrix: status=$status × tag $absent → $expected",
    async ({ status, absent, expected }) => {
      const { bundle } = await bundleFor(status, stubGithub({ absent }));
      expect(eventOf(bundle, RELEASE_EVENT).cross.state).toBe(expected);
    }
  );

  it("F3 positive: completed + 404 → whole-bundle mismatch with the R1 note verbatim", async () => {
    const { bundle } = await bundleFor("completed", stubGithub({ absent: true }));
    const e = eventOf(bundle, RELEASE_EVENT);
    expect(e.cross).toEqual({
      state: "mismatch",
      note: "R1: graph github-release status=completed but GitHub tag absent (404)",
    });
    expect(bundle.release).toMatchObject({
      tagRef: { state: "absent", note: "tag v9.8.0 not found on GitHub (404 — determined absence)" },
    });
    expect(bundle.release).not.toHaveProperty("commitSha");
    expect(bundle.release).not.toHaveProperty("githubRelease");
  });

  it("F3 negative: pending + 404 → ok (nothing done yet, absence explained)", async () => {
    const { bundle } = await bundleFor("pending", stubGithub({ absent: true }));
    const e = eventOf(bundle, RELEASE_EVENT);
    expect(e.cross.state).toBe("ok");
    expect(e.cross.note).toBeUndefined();
  });

  it("adapter unavailable (5xx) → github.state unavailable, R1 missing (cannot know ≠ absent), no anchors", async () => {
    const { bundle } = await bundleFor("completed", stubGithub({ down: true }));
    expect(bundle.github).toMatchObject({ state: "unavailable" });
    expect(bundle.github.note).toContain("503");
    expect(bundle).not.toHaveProperty("release");
    const e = eventOf(bundle, RELEASE_EVENT);
    expect(e.cross).toEqual({
      state: "missing",
      note: "R1: GitHub adapter unavailable — release existence not checked",
    });
    expect(e).not.toHaveProperty("anchors");
  });

  it("R2 mismatch: raw mirror executor disagrees with the graph (mismatch beats R1 ok)", async () => {
    const { bundle } = await bundleFor("completed", stubGithub({}), patchedRun(RELEASE_EVENT, { executor: "peter" }));
    const e = eventOf(bundle, RELEASE_EVENT);
    expect(e.cross).toEqual({
      state: "mismatch",
      note: "R2: graph executor=karen (persona) vs raw mirror executor=peter",
    });
  });

  it("no raw mirror → non-release events missing with the raw note; release event ok on R1 alone", async () => {
    const { bundle } = await bundleFor("completed", stubGithub({}), null);
    const e = eventOf(bundle, RELEASE_EVENT);
    expect(e.cross.state).toBe("ok"); // R1 ok carries the release event without raw corroboration
    for (const other of bundle.events.filter((x) => x.substage !== RELEASE_EVENT)) {
      expect(other.cross).toEqual({
        state: "missing",
        note: "R2: raw mirror absent — executor corroboration not checked",
      });
    }
  });

  it("no releaseTag → github.state unavailable with the explanation note; no anchors anywhere", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const b = await collectPipelineEvidence(h.store, {
      pipelineId: "devclawRun980",
      now: OK_NOW,
      raw: DEVCLAW_RUN_FIXTURES.devclawRun980,
    });
    expect(b.github).toEqual({
      state: "unavailable",
      note: "no releaseTag requested; no GitHub anchors read",
    });
    for (const e of b.events) expect(e).not.toHaveProperty("anchors");
  });

  it("degraded run (no coordination edges): no executor/persona, summary empty, R2 missing names the graph side", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.executorLedgerDegraded, "fixture:degraded");
    const b = await collectPipelineEvidence(h.store, {
      pipelineId: "pipeline-clawgraph-v0100-degraded",
      now: OK_NOW,
      raw: DEVCLAW_RUN_FIXTURES.executorLedgerDegraded,
    });
    expect(b.events.length).toBeGreaterThan(0);
    for (const e of b.events) {
      expect(e.executor).toBeUndefined();
      expect(e.persona).toBeUndefined();
      expect(e.cross.state).toBe("missing");
    }
    expect(b.summary).toEqual({});
    const req = eventOf(b, "requirements");
    // completedAt still rides in from the raw mirror (E2: mirrored, never synthesized)
    expect(req.completedAt).toBe(new Date(1787018826482).toISOString());
    expect(req.cross.note).toBe("R2: graph has no assigned-to executor");
  });

  it("a raw that does not parse behaves like no raw — nothing fabricated", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const b = await collectPipelineEvidence(h.store, {
      pipelineId: "devclawRun980",
      now: OK_NOW,
      releaseTag: "v9.8.0",
      github: stubGithub({}),
      raw: { hello: "not-a-run" },
    });
    for (const e of b.events) expect(e).not.toHaveProperty("completedAt");
    for (const e of b.events.filter((x) => x.substage !== RELEASE_EVENT)) {
      expect(e.cross.state).toBe("missing");
    }
    expect(eventOf(b, RELEASE_EVENT).cross.state).toBe("ok");
  });
});

describe("contentHash + determinism (T4)", () => {
  it("same store + same now → byte-identical bundles and hashes (deterministic)", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const opts = {
      pipelineId: "devclawRun980",
      audit: h.audit,
      now: OK_NOW,
      releaseTag: "v9.8.0",
      github: devclawGithub(),
      raw: DEVCLAW_RUN_FIXTURES.devclawRun980,
    };
    const a = await collectPipelineEvidence(h.store, opts);
    const b2 = await collectPipelineEvidence(h.store, opts);
    expect(b2).toEqual(a);
    expect(b2.contentHash.value).toBe(a.contentHash.value);
  });

  it("hash is sha256 over the canonical JSON minus the hash field itself", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const b = await collectPipelineEvidence(h.store, {
      pipelineId: "devclawRun980",
      now: OK_NOW,
      releaseTag: "v9.8.0",
      github: devclawGithub(),
      raw: DEVCLAW_RUN_FIXTURES.devclawRun980,
    });
    expect(b.contentHash.alg).toBe("sha256");
    expect(b.contentHash.value).toMatch(/^[0-9a-f]{64}$/);
    const { contentHash, ...canonical } = b;
    const expected = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
    expect(contentHash.value).toBe(expected);
    // the hash value appears exactly once — its own field, never inside the payload it hashes
    const serialized = JSON.stringify(b);
    expect(serialized.split(contentHash.value).length - 1).toBe(1);
  });

  it("generatedAt participates: different now → different hash; events differ → different hash", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const mk = (now: string) =>
      collectPipelineEvidence(h.store, {
        pipelineId: "devclawRun980",
        now,
        releaseTag: "v9.8.0",
        github: devclawGithub(),
        raw: DEVCLAW_RUN_FIXTURES.devclawRun980,
      });
    const a = await mk(OK_NOW);
    const b2 = await mk("2026-09-05T04:00:00.000Z");
    expect(b2.generatedAt).not.toBe(a.generatedAt);
    expect(b2.contentHash.value).not.toBe(a.contentHash.value);
  });
});

// ── v0.12: regression evidence section (optional additive, schemaVersion 1) ──

import { traceRegressionPropagation } from "../src/regression";
import { serializeEvidenceJson, serializeEvidenceMarkdown } from "../src/evidence_render";

describe("v0.12 regression section — optional additive (design §5)", () => {
  it("carries the caller's query result; absent when not passed (zero-break)", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const baseOpts = {
      pipelineId: "devclawRun980",
      audit: h.audit,
      now: OK_NOW,
    } as const;
    const bare = await collectPipelineEvidence(h.store, baseOpts);
    expect(bare.regression).toBeUndefined();
    expect(Object.keys(bare)).not.toContain("regression"); // absent, not null

    const chain = traceRegressionPropagation(h.store, {
      failedNodeId: "pipeline:devclawRun980:git-commit",
    });
    const withR = await collectPipelineEvidence(h.store, { ...baseOpts, regression: chain });
    expect(withR.regression).toBeDefined();
    expect(withR.regression!.mode).toBe("cluster-fallback");
    expect(withR.regression!.root).toBe("pipeline:devclawRun980:git-commit");
    expect(withR.regression!.chain.every((l) => typeof l.suspicionScore === "number")).toBe(true);
    expect(withR.regression!.chain.every((l) => l.bases.every((b) => typeof b === "string"))).toBe(true);
  });

  it("projects a DivergenceReport (mode + divergence) and renders without breaking", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const chain = traceRegressionPropagation(h.store, {
      failedNodeId: "pipeline:devclawRun980:git-commit",
    });
    // caller-shaped first-divergence report (bundle stores it verbatim-shaped)
    const report = {
      mode: "first-divergence" as const,
      root: chain.root,
      divergence: {
        failedNodeId: chain.root,
        kind: "status-differ" as const,
        detail: "substage 'git-commit' status: completed (failed) vs pending (reference)",
      },
      alignedPrefix: [],
      chain,
    };
    const b = await collectPipelineEvidence(h.store, {
      pipelineId: "devclawRun980",
      now: OK_NOW,
      regression: report,
    });
    expect(b.regression!.mode).toBe("first-divergence");
    expect(b.regression!.divergence?.kind).toBe("status-differ");
    const rendered = serializeEvidenceJson(b);
    expect(rendered).toContain("regression");
    const md = serializeEvidenceMarkdown(b);
    expect(md.text.length).toBeGreaterThan(0);
  });

  it("keeps contentHash deterministic and self-consistent with/without regression", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const baseOpts = { pipelineId: "devclawRun980", audit: h.audit, now: OK_NOW } as const;
    const a1 = await collectPipelineEvidence(h.store, baseOpts);
    const a2 = await collectPipelineEvidence(h.store, baseOpts);
    expect(a1.contentHash).toEqual(a2.contentHash); // deterministic

    const chain = traceRegressionPropagation(h.store, {
      failedNodeId: "pipeline:devclawRun980:git-commit",
    });
    const withR = await collectPipelineEvidence(h.store, { ...baseOpts, regression: chain });
    // hashes differ (payload differs) but both verify against their own payload
    const { contentHash: hashBare, ...payloadBare } = a1;
    const { contentHash: hashWith, ...payloadWith } = withR;
    const { createHash } = await import("node:crypto");
    expect(createHash("sha256").update(JSON.stringify(payloadBare)).digest("hex")).toBe(hashBare.value);
    expect(createHash("sha256").update(JSON.stringify(payloadWith)).digest("hex")).toBe(hashWith.value);
    expect(hashBare.value).not.toBe(hashWith.value);
  });

  it("v0.11 bundle shape unchanged when regression is absent (schemaVersion stays 1)", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.devclawRun980, "fixture:devclawRun980");
    const b = await collectPipelineEvidence(h.store, { pipelineId: "devclawRun980", now: OK_NOW });
    expect(b.schemaVersion).toBe(1);
    // construction-order keys (contentHash spreads last); v0.11 set unchanged
    expect(Object.keys(b)).toEqual([
      "schema", "schemaVersion", "generatedAt", "target", "summary", "events", "github", "contentHash",
    ]);
  });
});
