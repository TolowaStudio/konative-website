import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * KON-8: site accuracy guards. TBCP Round 3 and NEGP closed November 17, 2026,
 * so public pages must not invite visitors to apply, and buyer-facing copy must
 * not carry internal jargon or internal notes (Notion, named intro paths).
 */
const webRoot = process.cwd();
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

const PUBLIC_PAGES = [
  "src/app/(frontend)/HomePage.tsx",
  "src/app/(frontend)/tribal/page.tsx",
  "src/app/(frontend)/tribal/sovereignty/page.tsx",
  "src/app/(frontend)/answers/page.tsx",
  "src/app/(frontend)/ntia/page.tsx",
] as const;

describe("site accuracy (KON-8)", () => {
  it("does not invite visitors to apply for TBCP Round 3 after the Nov 17, 2026 close", () => {
    for (const rel of PUBLIC_PAGES) {
      expect(read(rel), rel).not.toMatch(/\bapplying for\b[^.?]*\bTBCP\b/i);
      expect(read(rel), rel).not.toMatch(/window\s+creates a new planning lane/i);
    }
  });

  it("keeps internal go-to-market jargon off buyer-facing pages", () => {
    for (const rel of PUBLIC_PAGES) {
      const contents = read(rel);
      expect(contents, rel).not.toMatch(/go-to-market lanes/i);
      expect(contents, rel).not.toMatch(/sourcing surface/i);
      expect(contents, rel).not.toMatch(/Konative'?s lane is/i);
    }
  });

  it("keeps internal notes out of the public tribal project seed", () => {
    // Strip the header comment, which names the research source for maintainers.
    const body = read("scripts/seed-tribal-projects.ts").replace(/^\/\*\*[\s\S]*?\*\//, "");
    expect(body).not.toMatch(/\bNotion\b/i);
    expect(body).not.toMatch(/Konative path to/i);
  });
});
