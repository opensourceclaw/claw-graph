// claw-graph v0.11.0 — GitHub anchor adapter (T3): release / tag-ref /
// workflow-run lookups against api.github.com over the global fetch
// (node 18+ — zero new runtime deps).
//
// Design D1 seam: GithubAnchors is injected (tests fake it, zero network);
// the default githubHttpAnchors({owner, repo, token, fetcher}) speaks REST.
// Failure semantics (E5, task T3):
//   - 404 → undefined: a DETERMINED absence ("this tag does not exist") —
//     the input crossCheck needs to distinguish it from "we could not ask"
//   - network error / 5xx → GithubUnavailableError: NOT a finding, the
//     caller downgrades to adapter state "unavailable" and the affected
//     anchors honestly read missing
// Tag deref is measured at call time (git/ref/tags/<tag>); nothing here
// assumes a tag equals any known commit (E5: claw-graph v0.10.0 derefs to
// fb3d041 while its release bump commit is d36eace — presented, never judged).
// Author semantics (E12): release author = GitHub account (petercheng), not
// a business role — kept as authorLogin, never compared against executors.
//
// Licensed under the Apache License, Version 2.0

// ── Anchor shapes (fields chosen against real responses, captured 2026-09-05) ─

export interface GithubReleaseAnchor {
  tagName: string;
  releaseId: number;
  /** Release display name (e.g. "DevClaw v9.8.0"). */
  name?: string;
  htmlUrl: string;
  /** ISO-8601, e.g. "2026-09-04T17:04:17Z". */
  publishedAt: string;
  targetCommitish: string;
  /** GitHub account login (E12 — not a business role). */
  authorLogin: string;
  body?: string;
}

export interface GithubTagAnchor {
  /** git/ref/tags/<tag> object.sha — the deref measurement (commit for lightweight tags). */
  commitSha: string;
  /** object.type ("commit" | "tag" | ...) — annotated tags surface honestly, never silently peeled. */
  objectType: string;
}

export interface GithubWorkflowRunAnchor {
  runId: number;
  name?: string;
  /** "completed" | "in_progress" | ... */
  status: string;
  /** "success" | "failure" | ... — absent while the run is not completed. */
  conclusion?: string;
  htmlUrl: string;
  headSha: string;
  createdAt: string;
}

/** 404 = determined absence; network error / 5xx = cannot know. */
export class GithubUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GithubUnavailableError";
  }
}

export interface GithubAnchors {
  /** Release for a tag; 404 → undefined (determined). Throws GithubUnavailableError on network/5xx. */
  getRelease(tag: string): Promise<GithubReleaseAnchor | undefined>;
  /** Tag deref to its commit sha; 404 → undefined (determined). Throws GithubUnavailableError on network/5xx. */
  getTagRef(tag: string): Promise<GithubTagAnchor | undefined>;
  /** Workflow run by id; 404 → undefined (determined). Throws GithubUnavailableError on network/5xx. */
  getWorkflowRun(id: number): Promise<GithubWorkflowRunAnchor | undefined>;
}

export interface GithubHttpConfig {
  owner: string;
  repo: string;
  /** GITHUB_TOKEN — optional for public repos; sent as Authorization when present. */
  token?: string;
  /** Injectable for zero-network tests; defaults to the global fetch. */
  fetcher?: typeof fetch;
}

const BASE = "https://api.github.com";
const ACCEPT = "application/vnd.github+json";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Default REST adapter. Response handling is per-method but shares one rule:
 * 404 → undefined; 2xx → parse; anything else (5xx, rate-limit 403, network
 * failure, unparseable body) → GithubUnavailableError — the caller degrades,
 * it never fabricates a finding from a failed read.
 */
export function githubHttpAnchors(conf: GithubHttpConfig): GithubAnchors {
  const fetcher = conf.fetcher ?? fetch;
  const urlFor = (path: string): string => `${BASE}/repos/${encodeURIComponent(conf.owner)}/${encodeURIComponent(conf.repo)}/${path}`;

  async function getJson(path: string): Promise<unknown> {
    const headers: Record<string, string> = {
      Accept: ACCEPT,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(conf.token !== undefined ? { Authorization: `Bearer ${conf.token}` } : {}),
    };
    let res: Response;
    try {
      res = await fetcher(urlFor(path), { headers });
    } catch (err) {
      throw new GithubUnavailableError(`github fetch failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (res.status === 404) return undefined;
    if (!res.ok) throw new GithubUnavailableError(`github api ${res.status} for ${path}`);
    try {
      return await res.json();
    } catch {
      throw new GithubUnavailableError(`github api unparseable body for ${path}`);
    }
  }

  return {
    async getRelease(tag: string) {
      const json = await getJson(`releases/tags/${encodeURIComponent(tag)}`);
      if (json === undefined) return undefined;
      if (!isRecord(json) || typeof json.tag_name !== "string") {
        throw new GithubUnavailableError(`github release for ${tag} has no tag_name`);
      }
      const anchor: GithubReleaseAnchor = {
        tagName: json.tag_name,
        releaseId: typeof json.id === "number" ? json.id : NaN,
        ...(typeof json.name === "string" ? { name: json.name } : {}),
        htmlUrl: typeof json.html_url === "string" ? json.html_url : "",
        publishedAt: typeof json.published_at === "string" ? json.published_at : "",
        targetCommitish: typeof json.target_commitish === "string" ? json.target_commitish : "",
        authorLogin:
          isRecord(json.author) && typeof json.author.login === "string" ? json.author.login : "",
        ...(typeof json.body === "string" ? { body: json.body } : {}),
      };
      return anchor;
    },

    async getTagRef(tag: string) {
      const json = await getJson(`git/ref/tags/${encodeURIComponent(tag)}`);
      if (json === undefined) return undefined;
      if (!isRecord(json) || !isRecord(json.object) || typeof json.object.sha !== "string") {
        throw new GithubUnavailableError(`github tag ref ${tag} has no object.sha`);
      }
      return { commitSha: json.object.sha, objectType: typeof json.object.type === "string" ? json.object.type : "unknown" };
    },

    async getWorkflowRun(id: number) {
      const json = await getJson(`actions/runs/${id}`);
      if (json === undefined) return undefined;
      if (!isRecord(json) || typeof json.id !== "number") {
        throw new GithubUnavailableError(`github workflow run ${id} has no id`);
      }
      const anchor: GithubWorkflowRunAnchor = {
        runId: json.id,
        ...(typeof json.name === "string" ? { name: json.name } : {}),
        status: typeof json.status === "string" ? json.status : "",
        ...(typeof json.conclusion === "string" ? { conclusion: json.conclusion } : {}),
        htmlUrl: typeof json.html_url === "string" ? json.html_url : "",
        headSha: typeof json.head_sha === "string" ? json.head_sha : "",
        createdAt: typeof json.created_at === "string" ? json.created_at : "",
      };
      return anchor;
    },
  };
}
