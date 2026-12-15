import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * KON-6 regression: nothing under web/src may reference the retired third-party
 * database, and the dual-source fallback layer must stay deleted. The needle is
 * assembled at runtime so this file does not itself match `grep -rni supabase web/src`.
 */
const NEEDLE = ["supa", "base"].join("");
const webRoot = join(import.meta.dirname, "../../../..");
const srcRoot = join(webRoot, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|json|css|md)$/.test(name)) out.push(full);
  }
  return out;
}

describe("KON-6: web/src is free of the retired external database", () => {
  const files = walk(srcRoot).filter(
    (f) => !f.endsWith(`${sep}noSupabaseInLivePaths.test.ts`),
  );

  it("scans a non-trivial number of files", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("no file under web/src mentions it (case-insensitive)", () => {
    const offenders = files
      .filter((f) => readFileSync(f, "utf8").toLowerCase().includes(NEEDLE))
      .map((f) => relative(webRoot, f));
    expect(offenders).toEqual([]);
  });

  it("the dual-source fallback layer is gone", () => {
    const fallbackNeedles = [
      "isD1TbcpReady",
      "isD1QueueReady",
      "countWithFallback",
      "readWithSupabaseFallback",
    ].map((n) => n.replace("Supabase", ["Supa", "base"].join("")));
    const offenders = files
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return fallbackNeedles.some((n) => text.includes(n));
      })
      .map((f) => relative(webRoot, f));
    expect(offenders).toEqual([]);
  });
});
