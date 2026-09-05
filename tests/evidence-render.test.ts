// claw-graph v0.11 — evidence package renderers T5: two-layer markdown +
// canonical JSON. F1+F2 ok chain renders byte-identical to the reviewed
// golden fixture tests/fixtures/golden-okchain.md (five questions answer on
// REAL anchors: design=detailed-design jarvis, release row closes on
// npm-publish; appendix rides registry order; contentHash printed whole).
// F3 mismatch renders the loud `!!! MISMATCH !!!` marker + R1 note;
// pending+404 stays clean (no marker). maxTokens truncation keeps earlier
// lines and flags truncated. JSON is canonical key order (construction
// order — schema first, events registry-ordered, contentHash field last).
//
// Licensed under the Apache License, Version 2.0

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { InMemoryAuditStore } from "../src/audit";
import type { AuditStore } from "../src/audit";
import type { EvidenceBundle } from "../src/evidence_bundle";
import { collectPipelineEvidence } from "../src/evidence_bundle";
import { DEFAULT_INVARIANTS, DefaultPermissionChecker, GovernedWriteGate } from "../src/gate";
import type { GithubAnchors } from "../src/github_anchors";
import { GithubUnavailableError, githubHttpAnchors } from "../src/github_anchors";
import { serializeEvidenceJson, serializeEvidenceMarkdown } from "../src/evidence_render";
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
import { devclawReleaseV980, devclawTagRefV980 } from "./github-responses-980";

const FIXED_TIME = "2026-09-05T02:00:00.000Z";
const OK_NOW = "2026-09-05T03:00:00.000Z";

const GOLDEN_PATH = "tests/fixtures/golden-okchain.md";

/** URL-suffix routes → verbatim copies; anything else is a 404 (same pattern as T3/T4). */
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

/** Deterministic fake: absent → getTagRef 404s; down → GithubUnavailableError. */
function stubGithub(conf: { absent?: boolean; down?: boolean }): GithubAnchors {
  return {
    async getTagRef() {
      if (conf.down === true) throw new GithubUnavailableError("github api 503 for git/ref/tags/v9.8.0");
      return conf.absent === true ? undefined : { commitSha: "90b0b38c638aba61baed9691e62f0657f10c298d", objectType: "commit" };
    },
    async getRelease() {
      return undefined;
    },
    async getWorkflowRun() {
      return undefined;
    },
  };
}

interface RunHarness {
  store: GraphStore;
  audit: AuditStore;
}

function harness(): RunHarness {
  const audit = new InMemoryAuditStore();
  const store = new InMemoryGraphStore();
  new GovernedWriteGate(store, new DefaultPermissionChecker(runImportPermissionRules()), DEFAULT_INVARIANTS, audit);
  return { store, audit };
}

function importRun(h: RunHarness, raw: Record<string, unknown>, source: string): string {
  const parsed = parseDevclawRun(raw);
  expect(parsed.ok).toBe(true);
  const { nodes, edges } = generateRunWrites(parsed, { time: FIXED_TIME, source });
  const guard = new GovernedWriteGate(
    h.store,
    new DefaultPermissionChecker(runImportPermissionRules()),
    DEFAULT_INVARIANTS,
    h.audit
  ).guarded({ principal: RUN_IMPORT_PRINCIPAL });
  for (const n of nodes) guard.addNode(n);
  for (const e of edges) guard.addEdge(e);
  guard.commit();
  return `pipeline:${parsed.pipelineId}`;
}

/** ok-chain bundle: F1 graph + raw mirror + F2 REAL responses, fixed now. */
async function okChainBundle(h: RunHarness): Promise<EvidenceBundle> {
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

describe("serializeEvidenceMarkdown — F1+F2 ok chain byte-locks the golden (T5)", () => {
  it("renders byte-identical to the reviewed golden fixture", async () => {
    const b = await okChainBundle(harness());
    const { text, truncated } = serializeEvidenceMarkdown(b);
    expect(truncated).toBe(false);
    expect(text).toBe(readFileSync(GOLDEN_PATH, "utf8"));
  });

  it("golden covers the five questions on real anchors + appendix registry order", async () => {
    const golden = readFileSync(GOLDEN_PATH, "utf8");
    expect(golden.startsWith("# Audit Evidence Package — devclawRun980")).toBe(true);
    // design row answers on detailed-design/jarvis (reviewed: matches the F1 run + 14ee8059 epoch)
    expect(golden).toContain("| design | detailed-design | jarvis (Jarvis) | 2026-09-04T13:15:49.000Z | ok |");
    // accept closes on acceptance (registry order), release closes on npm-publish
    expect(golden).toContain("| accept | acceptance | test (Edith) | 2026-09-04T15:20:00.000Z | ok |");
    expect(golden).toContain("| release | npm-publish | karen (Karen) | 2026-09-04T17:04:40.000Z | ok |");
    // F2 real anchors: full tag deref sha + release #382891668 (petercheng)
    expect(golden).toContain("tag deref: v9.8.0 → 90b0b38c638aba61baed9691e62f0657f10c298d (measured at call time — presented, never judged)");
    expect(golden).toContain('release: #382891668 "DevClaw v9.8.0" by petercheng, published 2026-09-04T17:04:17Z — https://github.com/opensourceclaw/devclaw/releases/tag/v9.8.0');
    // appendix: 19 events in registry order, anchors only on github-release + npm-publish
    expect(golden).toContain("1 requirements (PLAN) status=completed executor=friday (Friday) cross=ok");
    expect(golden).toContain("18 github-release (RELEASE) status=completed executor=karen (Karen) cross=ok");
    expect(golden).toContain("   anchors: release v9.8.0 → https://github.com/opensourceclaw/devclaw/releases/tag/v9.8.0");
    expect(golden).toContain("cross tally: 19 ok, 0 mismatch, 0 missing");
    expect(golden).not.toContain("!!! MISMATCH !!!");
  });

  it("deterministic: the same bundle renders identically on a second pass", async () => {
    const b = await okChainBundle(harness());
    expect(serializeEvidenceMarkdown(b).text).toBe(serializeEvidenceMarkdown(b).text);
  });
});

describe("F3 mismatch rendering (T5)", () => {
  async function f3Bundle(status: "completed" | "pending", absent: boolean): Promise<EvidenceBundle> {
    const h = harness();
    const raw = JSON.parse(JSON.stringify(DEVCLAW_RUN_FIXTURES.devclawRun980)) as Record<string, unknown>;
    const buckets = raw.subStages as Record<string, Record<string, { status?: string }>>;
    const entry = Object.values(buckets).find((bucket) => bucket["github-release"] !== undefined);
    entry!["github-release"].status = status;
    importRun(h, raw, `fixture:f3-${status}`);
    return collectPipelineEvidence(h.store, {
      pipelineId: "devclawRun980",
      audit: h.audit,
      now: OK_NOW,
      releaseTag: "v9.8.0",
      github: stubGithub({ absent }),
      raw,
    });
  }

  it("positive: completed + 404 → loud mismatch marker in summary AND appendix, R1 note verbatim", async () => {
    const { text } = serializeEvidenceMarkdown(await f3Bundle("completed", true));
    expect(text).toContain("!!! MISMATCH !!! 1 event in mismatch: github-release — details in the appendix");
    expect(text).toContain("cross tally: 18 ok, 1 mismatch, 0 missing");
    expect(text).toContain("18 github-release (RELEASE) status=completed executor=karen (Karen) cross=!!! MISMATCH !!!");
    expect(text).toContain("   note: R1: graph github-release status=completed but GitHub tag absent (404)");
    // the absent tag reads loudly in the meta too; no fabricated release row
    expect(text).toContain("tag deref: v9.8.0 → NOT FOUND (404 — determined absence)");
    expect(text).not.toContain("release: #");
    expect(text).not.toContain("anchors: release");
    // summary row for the release role stays honest: closing event npm-publish is ok,
    // the mismatch itself is named right above the tally
    expect(text).toContain("| release | npm-publish | karen (Karen) | 2026-09-04T17:04:40.000Z | ok |");
  });

  it("negative: pending + 404 → no mismatch marker anywhere", async () => {
    const { text } = serializeEvidenceMarkdown(await f3Bundle("pending", true));
    expect(text).not.toContain("!!! MISMATCH !!!");
    expect(text).toContain("cross tally: 19 ok, 0 mismatch, 0 missing");
    expect(text).toContain("18 github-release (RELEASE) status=pending executor=karen (Karen) cross=ok");
  });
});

describe("missing-answer rendering (T5)", () => {
  it("degraded run (no executors): every summary question reads (no executor recorded)", async () => {
    const h = harness();
    importRun(h, DEVCLAW_RUN_FIXTURES.executorLedgerDegraded, "fixture:degraded");
    const b = await collectPipelineEvidence(h.store, {
      pipelineId: "pipeline-clawgraph-v0100-degraded",
      now: OK_NOW,
      raw: DEVCLAW_RUN_FIXTURES.executorLedgerDegraded,
    });
    const { text } = serializeEvidenceMarkdown(b);
    // degraded run covers PLAN + CODE only (no TEST/RELEASE events in the fixture)
    expect(text).toContain("| design | detailed-design | (no executor recorded) | — | missing |");
    expect(text).toContain("| implement | implementation | (no executor recorded) | — | missing |");
    expect(text).toContain("| accept | — | (no events in graph) | — | missing |");
    expect(text).toContain("| approve | — | (no events in graph) | — | missing |");
    expect(text).toContain("| release | — | (no events in graph) | — | missing |");
    expect(text).toContain("1 requirements (PLAN) status=completed cross=missing");
    expect(text).toContain("   note: R2: graph has no assigned-to executor");
  });

  it("empty graph: no events → every question reads (no events in graph)", async () => {
    const b = await collectPipelineEvidence(harness().store, { pipelineId: "devclawRun980", now: OK_NOW });
    const { text } = serializeEvidenceMarkdown(b);
    expect(text).toContain("| design | — | (no events in graph) | — | missing |");
    expect(text).toContain("cross tally: 0 ok, 0 mismatch, 0 missing");
    expect(text).toContain("github: UNAVAILABLE — no releaseTag requested; no GitHub anchors read");
  });
});

describe("maxTokens budget (T5)", () => {
  it("generous budget keeps the full golden text", async () => {
    const b = await okChainBundle(harness());
    const { text, truncated } = serializeEvidenceMarkdown(b, { maxTokens: 4000 });
    expect(truncated).toBe(false);
    expect(text).toBe(readFileSync(GOLDEN_PATH, "utf8"));
  });

  it("tight budget truncates from the tail, keeps earlier lines, flags truncated", async () => {
    const b = await okChainBundle(harness());
    const { text, truncated } = serializeEvidenceMarkdown(b, { maxTokens: 900 });
    expect(truncated).toBe(true);
    expect(text).toContain("# Audit Evidence Package — devclawRun980");
    expect(text).toContain("## Executive Summary");
    expect(text).toContain("1 requirements"); // earlier appendix lines kept
    expect(text).not.toContain("19 npm-publish"); // tail dropped at the budget
    expect(text.length).toBeLessThan(readFileSync(GOLDEN_PATH, "utf8").length);
  });
});

describe("serializeEvidenceJson (T5)", () => {
  it("canonical key order (construction order), round-trips to the same bundle", async () => {
    const b = await okChainBundle(harness());
    const json = serializeEvidenceJson(b);
    expect(JSON.parse(json)).toEqual(b);
    const order = (key: string) => json.indexOf(`"${key}"`);
    // head of the canonical order — schema first, contentHash field last, never self-hashed
    expect(order("schema")).toBe(1);
    expect(order("schemaVersion")).toBeLessThan(order("generatedAt"));
    expect(order("generatedAt")).toBeLessThan(order("target"));
    expect(order("target")).toBeLessThan(order("summary"));
    expect(order("summary")).toBeLessThan(order("events"));
    expect(order("events")).toBeLessThan(order("github"));
    expect(order("contentHash")).toBeGreaterThan(order("github"));
    // events stay in registry definition order inside the JSON
    const parsed = JSON.parse(json) as EvidenceBundle;
    const subs = parsed.events.map((e) => e.substage);
    expect(subs[0]).toBe("requirements");
    expect(subs[subs.length - 1]).toBe("npm-publish");
    // the hash value appears exactly once — its own field
    expect(json.split(parsed.contentHash.value).length - 1).toBe(1);
  });
});
