// claw-graph v0.11.0 — evidence package renderers (T5): two-layer markdown
// (executive summary + full appendix) and canonical JSON serialization.
//
// Design D4: the renderer consumes the assembled bundle ONLY — it never
// touches the store or the static registry snapshot (bundle.events already
// carry substage → stage → role in registry definition order). Output is
// deterministic line order, byte-lockable (golden tests). Human/LLM face is
// markdown under a maxTokens budget (chars/4 per line, earlier lines kept,
// `truncated` flags the cutoff — same convention as serializeEvidenceText);
// the machine face (JSON) is full, no budget. A mismatch renders as
// `!!! MISMATCH !!!` wherever a cross.state is shown, plus one summary line
// naming the mismatch events so the first screen never hides it.
//
// Licensed under the Apache License, Version 2.0

import type { EvidenceBundle, EvidenceRole, EventEvidence } from "./evidence_bundle";

/** Fixed executive-summary row order (the five questions of the v0.11 package). */
const ROLE_ORDER: readonly EvidenceRole[] = ["design", "implement", "accept", "approve", "release"];

/** Human face: the mismatch marker is the one loud token in the text. */
function crossText(state: string): string {
  return state === "mismatch" ? "!!! MISMATCH !!!" : state;
}

/** Registry-closing candidate: the LAST event carrying the role (bundle.events are in registry order). */
function closingEvent(b: EvidenceBundle, role: EvidenceRole): EventEvidence | undefined {
  let last: EventEvidence | undefined;
  for (const e of b.events) {
    if (e.role === role) last = e;
  }
  return last;
}

function renderMarkdownLines(b: EvidenceBundle, push: (line: string) => void): void {
  push(`# Audit Evidence Package — ${b.target.pipelineId}`);
  push(`generatedAt: ${b.generatedAt}`);
  push(`contentHash: ${b.contentHash.alg} ${b.contentHash.value}`);
  if (b.repo !== undefined) push(`repo: ${b.repo.owner}/${b.repo.name}`);
  if (b.release !== undefined) {
    const tag = b.releaseTag ?? "?";
    if (b.release.tagRef.state === "ok") {
      push(`tag deref: ${tag} → ${b.release.commitSha ?? "?"} (measured at call time — presented, never judged)`);
    } else if (b.release.tagRef.state === "absent") {
      push(`tag deref: ${tag} → NOT FOUND (404 — determined absence)`);
    } else {
      push(`tag deref: ${tag} → not checked (github unavailable)`);
    }
    if (b.release.githubRelease !== undefined) {
      const r = b.release.githubRelease;
      push(
        `release: #${r.releaseId} ${r.name !== undefined ? `"${r.name}" ` : ""}by ${r.authorLogin}, published ${r.publishedAt} — ${r.htmlUrl}`
      );
    }
  }
  push(
    b.github.state === "ok"
      ? "github: ok"
      : `github: UNAVAILABLE — ${b.github.note ?? "no detail"}`
  );

  push("## Executive Summary");
  push("| role | substage | executor | completed at | cross |");
  push("| --- | --- | --- | --- | --- |");
  for (const role of ROLE_ORDER) {
    const row = b.summary[role];
    if (row !== undefined) {
      const event = b.events.find((e) => e.substage === row.substage);
      push(
        `| ${role} | ${row.substage} | ${row.executor} (${row.persona}) | ${event?.completedAt ?? "—"} | ${crossText(event?.cross.state ?? "missing")} |`
      );
    } else {
      const closing = closingEvent(b, role);
      const substage = closing?.substage ?? "—";
      const executorNote = closing !== undefined ? "(no executor recorded)" : "(no events in graph)";
      push(`| ${role} | ${substage} | ${executorNote} | — | missing |`);
    }
  }
  const tally = (state: string) => b.events.filter((e) => e.cross.state === state).length;
  push(`cross tally: ${tally("ok")} ok, ${tally("mismatch")} mismatch, ${tally("missing")} missing`);
  const mismatched = b.events.filter((e) => e.cross.state === "mismatch").map((e) => e.substage);
  if (mismatched.length > 0) {
    push(`!!! MISMATCH !!! ${mismatched.length} event${mismatched.length === 1 ? "" : "s"} in mismatch: ${mismatched.join(", ")} — details in the appendix`);
  }

  push("## Full Evidence Appendix");
  b.events.forEach((e, i) => {
    const fields: string[] = [];
    if (e.status !== undefined) fields.push(`status=${e.status}`);
    if (e.executor !== undefined && e.persona !== undefined) fields.push(`executor=${e.executor} (${e.persona})`);
    fields.push(`cross=${crossText(e.cross.state)}`);
    push(`${i + 1} ${e.substage} (${e.stage}) ${fields.join(" ")}`);
    if (e.completedAt !== undefined) push(`   completedAt: ${e.completedAt}`);
    if (e.anchors !== undefined) push(`   anchors: release ${e.anchors.releaseTag} → ${e.anchors.releaseUrl}`);
    const g = e.graph;
    push(`   graph: node=${g.nodeId} importedAt=${g.importedAt}${g.auditSeq !== undefined ? ` auditSeq=${g.auditSeq}` : ""}`);
    if (e.cross.note !== undefined) push(`   note: ${e.cross.note}`);
  });
}

/**
 * Two-layer markdown: five-question executive summary (one row per role,
 * registry-closing event), then the full per-event appendix (anchors, graph
 * facts, cross notes). maxTokens budget = chars/4 per line, earlier lines
 * kept; `truncated` reports a cutoff. Same bundle + same inputs → identical
 * text (deterministic).
 */
export function serializeEvidenceMarkdown(
  b: EvidenceBundle,
  opts?: { maxTokens?: number }
): { text: string; truncated: boolean } {
  const lines: string[] = [];
  let chars = 0;
  let truncated = false;

  const push = (line: string): void => {
    const projected = Math.ceil((chars + line.length + 1) / 4);
    if (opts?.maxTokens !== undefined && projected > opts.maxTokens) {
      truncated = true;
      return;
    }
    lines.push(line);
    chars += line.length + 1;
  };

  renderMarkdownLines(b, push);
  return { text: lines.join("\n"), truncated };
}

/**
 * Machine face: canonical JSON. Key order = bundle construction order
 * (schema, schemaVersion, generatedAt, target, …, summary, events in
 * registry order, release, github); contentHash self-excludes (its value
 * hashes the payload minus the field itself — T4). No budget.
 */
export function serializeEvidenceJson(b: EvidenceBundle): string {
  return JSON.stringify(b);
}
