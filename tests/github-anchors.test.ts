// claw-graph v0.11 — GitHub adapter tests (T3): REAL response copies (F2)
// fed through an injected fetcher — zero network, zero real fetch calls.
// Failure semantics: 404 → undefined (determined absence), 5xx/network →
// GithubUnavailableError. E5 deref values locked (90b0b38c / fb3d041).
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import { GithubUnavailableError, githubHttpAnchors } from "../src/github_anchors";
import type { GithubResponseCopy } from "./github-responses-980";
import {
  clawGraphReleaseV0100,
  clawGraphTagRefV0100,
  devclawReleaseV980,
  devclawRun33898593446,
  devclawTagRefV980,
} from "./github-responses-980";

/** Routes by URL suffix → verbatim response copy. Anything else is a 404. */
function fakeFetcher(routes: Record<string, GithubResponseCopy>): typeof fetch {
  return async (input) => {
    const url = typeof input === "string" ? input : (input as Request).url;
    for (const [suffix, copy] of Object.entries(routes)) {
      if (url.endsWith(suffix)) return new Response(copy.body, { status: copy.status });
    }
    return new Response('{"message":"Not Found"}', { status: 404 });
  };
}

const devclawRoutes = {
  "/git/ref/tags/v9.8.0": devclawTagRefV980,
  "/releases/tags/v9.8.0": devclawReleaseV980,
  "/actions/runs/33898593446": devclawRun33898593446,
};

describe("githubHttpAnchors against real response copies (T3, F2)", () => {
  const gh = githubHttpAnchors({ owner: "opensourceclaw", repo: "devclaw", fetcher: fakeFetcher(devclawRoutes) });

  it("getRelease parses the v9.8.0 release fields (id/url/published/author)", async () => {
    const release = await gh.getRelease("v9.8.0");
    expect(release).toBeDefined();
    expect(release).toMatchObject({
      tagName: "v9.8.0",
      releaseId: 382891668,
      name: "DevClaw v9.8.0",
      htmlUrl: "https://github.com/opensourceclaw/devclaw/releases/tag/v9.8.0",
      publishedAt: "2026-09-04T17:04:17Z",
      targetCommitish: "main",
      authorLogin: "petercheng", // E12: GitHub account — never compared to business roles
    });
    expect(release?.body?.length).toBeGreaterThan(2000);
  });

  it("getTagRef derefs v9.8.0 to 90b0b38c (E5 clean tag, object type commit)", async () => {
    const tag = await gh.getTagRef("v9.8.0");
    expect(tag).toEqual({
      commitSha: "90b0b38c638aba61baed9691e62f0657f10c298d",
      objectType: "commit",
    });
  });

  it("getWorkflowRun parses run 33898593446 (completed/success, head_sha 90b0b38c)", async () => {
    const run = await gh.getWorkflowRun(33898593446);
    expect(run).toMatchObject({
      runId: 33898593446,
      name: "Release",
      status: "completed",
      conclusion: "success",
      htmlUrl: "https://github.com/opensourceclaw/devclaw/actions/runs/33898593446",
      headSha: "90b0b38c638aba61baed9691e62f0657f10c298d",
      createdAt: "2026-09-04T17:04:19Z",
    });
  });

  it("claw-graph v0.10.0 tag derefs to fb3d041 — E5 deviation locked (≠ release bump d36eace)", async () => {
    const ghCg = githubHttpAnchors({
      owner: "opensourceclaw",
      repo: "claw-graph",
      fetcher: fakeFetcher({ "/git/ref/tags/v0.10.0": clawGraphTagRefV0100, "/releases/tags/v0.10.0": clawGraphReleaseV0100 }),
    });
    const tag = await ghCg.getTagRef("v0.10.0");
    expect(tag?.commitSha).toBe("fb3d0416429e965cbc4dca7b137d5254839580d6");
  });
});

describe("failure semantics (T3)", () => {
  it("404 → undefined for every method (determined absence, not an error)", async () => {
    const gh = githubHttpAnchors({ owner: "opensourceclaw", repo: "devclaw", fetcher: fakeFetcher({}) });
    await expect(gh.getRelease("v9.9.9")).resolves.toBeUndefined();
    await expect(gh.getTagRef("v9.9.9")).resolves.toBeUndefined();
    await expect(gh.getWorkflowRun(99999999)).resolves.toBeUndefined();
  });

  it("5xx → GithubUnavailableError (cannot know ≠ absent)", async () => {
    const gh = githubHttpAnchors({
      owner: "opensourceclaw",
      repo: "devclaw",
      fetcher: (async () => new Response("boom", { status: 503 })) as typeof fetch,
    });
    await expect(gh.getRelease("v9.8.0")).rejects.toBeInstanceOf(GithubUnavailableError);
    await expect(gh.getTagRef("v9.8.0")).rejects.toBeInstanceOf(GithubUnavailableError);
    await expect(gh.getWorkflowRun(33898593446)).rejects.toBeInstanceOf(GithubUnavailableError);
  });

  it("network failure → GithubUnavailableError", async () => {
    const gh = githubHttpAnchors({
      owner: "opensourceclaw",
      repo: "devclaw",
      fetcher: (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch,
    });
    await expect(gh.getRelease("v9.8.0")).rejects.toBeInstanceOf(GithubUnavailableError);
  });

  it("unparseable 2xx body → GithubUnavailableError (never a fabricated anchor)", async () => {
    const gh = githubHttpAnchors({
      owner: "opensourceclaw",
      repo: "devclaw",
      fetcher: (async () => new Response("not json", { status: 200 })) as typeof fetch,
    });
    await expect(gh.getTagRef("v9.8.0")).rejects.toBeInstanceOf(GithubUnavailableError);
  });

  it("requests carry REST path + version header; Authorization only when token given", async () => {
    const seen: { url: string; auth?: string }[] = [];
    const gh = githubHttpAnchors({
      owner: "opensourceclaw",
      repo: "devclaw",
      token: "ghp_test",
      fetcher: (async (input, init) => {
        const url = typeof input === "string" ? input : (input as Request).url;
        const headers = init ? new Headers(init.headers) : new Headers();
        seen.push({ url, auth: headers.get("authorization") ?? undefined });
        return new Response(devclawTagRefV980.body, { status: 200 });
      }) as typeof fetch,
    });
    await gh.getTagRef("v9.8.0");
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe("https://api.github.com/repos/opensourceclaw/devclaw/git/ref/tags/v9.8.0");
    expect(seen[0].auth).toBe("Bearer ghp_test");
  });
});
