import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * KON-6 regression: nothing under web/src may reference the retired third-party
 * database, and the dual-source fallback layer must stay deleted.
 *
 * This file is scanned like every other file, so every forbidden literal is
 * assembled from fragments at runtime. The whole-tree `grep -rni` for the retired
 * vendor name over web/src therefore returns nothing, this file included.
 */
const join2 = (...parts: string[]) => parts.join("");

const RETIRED_VENDOR = join2("supa", "base");
const FALLBACK_IDENTIFIERS = [
  join2("isD1", "TbcpReady"),
  join2("isD1", "QueueReady"),
  join2("isD1", "SponsorshipReady"),
  join2("count", "WithFallback"),
  join2("read", "With", "Supa", "baseFallback"),
  join2("note", "Supa", "baseFallback"),
];

const webRoot = join(import.meta.dirname, "../../../..");
const srcRoot = join(webRoot, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|json|css|md|sql)$/.test(name)) out.push(full);
  }
  return out;
}

describe("KON-6: web/src is free of the retired external database", () => {
  const files = walk(srcRoot);

  it("scans a non-trivial number of files, including this one", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.map((f) => relative(webRoot, f))).toContain(
      join("src", "lib", "db", "__tests__", "singleDatastoreGuard.test.ts"),
    );
  });

  it("no file under web/src mentions the retired vendor (case-insensitive)", () => {
    const offenders = files
      .filter((f) => readFileSync(f, "utf8").toLowerCase().includes(RETIRED_VENDOR))
      .map((f) => relative(webRoot, f));
    expect(offenders).toEqual([]);
  });

  it("the dual-source fallback layer is gone", () => {
    const offenders = files
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return FALLBACK_IDENTIFIERS.some((id) => text.includes(id));
      })
      .map((f) => relative(webRoot, f));
    expect(offenders).toEqual([]);
  });
});
