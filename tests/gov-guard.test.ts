// claw-graph v0.7.0 — gov guard tests (T3, D1 零硬 dep 防回归)
//
// Grep-guard: src/** carries no "@opensourceclaw/claw-gov" import literal
// (matched on actual import/require statement shapes, not comments/strings),
// and package.json carries no claw-gov dependency — not even devDependencies
// (the fake-matrix shape test suite is the contract lock instead).
//
// Licensed under the Apache License, Version 2.0

import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC_ROOT = path.resolve(__dirname, "..", "src");
const PACKAGE_JSON = path.resolve(__dirname, "..", "package.json");
const CLAW_GOV = "@opensourceclaw/claw-gov";

/** Import-statement literal shapes only (never bare string mentions in comments). */
const IMPORT_LITERAL = new RegExp(
  `(?:^|;|\\n)\\s*(?:import(?:[\\s\\S]*?from)?|export\\s+[\\s\\S]*?from)\\s*["']${CLAW_GOV.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']|require\\s*\\(\\s*["']${CLAW_GOV.replace(/[.*+?^${}()[\]\\]/g, "\\$&")}["']\\s*\\)`,
  "g"
);

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith(".ts")) out.push(full);
  }
  return out;
}

describe("claw-gov grep guard (D1: core stays dependency-free)", () => {
  it("src/** contains no '@opensourceclaw/claw-gov' import statement literal", () => {
    const files = walkTsFiles(SRC_ROOT);
    expect(files.length).toBeGreaterThan(5); // guard is actually scanning the tree
    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      if (IMPORT_LITERAL.test(content)) offenders.push(path.relative(SRC_ROOT, file));
    }
    expect(offenders).toEqual([]);
  });

  it("package.json dependencies contain no claw-gov", () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8")) as { dependencies?: Record<string, string> };
    expect(pkg.dependencies?.[CLAW_GOV]).toBeUndefined();
  });

  it("package.json devDependencies contain no claw-gov either (fake-matrix shape tests only)", () => {
    const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON, "utf8")) as { devDependencies?: Record<string, string> };
    expect(pkg.devDependencies?.[CLAW_GOV]).toBeUndefined();
  });

  it("src/gov_adapter.ts itself defines the adapter without importing claw-gov", () => {
    const content = fs.readFileSync(path.join(SRC_ROOT, "gov_adapter.ts"), "utf8");
    expect(IMPORT_LITERAL.test(content)).toBe(false);
    expect(content).not.toMatch(/from\s+["']@opensourceclaw/);
  });
});
