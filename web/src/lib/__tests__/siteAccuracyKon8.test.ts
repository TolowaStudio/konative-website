import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stillOpenTbcpNegpCopy } from "@/lib/qa/campaignPublicCopy";

/**
 * KON-8: site accuracy guards. TBCP Round 3 and NEGP closed November 17, 2026,
 * so public pages must not invite visitors to apply, and buyer-facing copy must
 * not carry internal jargon or internal notes (Notion, named intro paths).
 */
const webRoot = process.cwd();
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

function publicSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "api" || entry === "admin") continue;
      publicSourceFiles(full, out);
    } else if (/\.(tsx|ts)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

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

  describe("acceptance items fixed by earlier PRs stay fixed", () => {
    it("footer names the legal entity Tolowa Pacific LLC, never Total Pacific", () => {
      const footer = read("src/components/Footer.tsx");
      expect(footer).toMatch(/a trade name of Tolowa Pacific LLC/);
      for (const file of publicSourceFiles(resolve(webRoot, "src"))) {
        expect(readFileSync(file, "utf8"), file).not.toMatch(/Total Pacific/i);
      }
    });

    it("homepage shows no internal pipeline metrics (164 proposed / 17 award-matched / 60 gaming)", () => {
      const home = read("src/app/(frontend)/HomePage.tsx");
      expect(home).not.toMatch(/\b164\b|award-matched|GTM engine|\b60 gaming/i);
    });

    it("/contact shows no internal 'Mesh ledger slot' label", () => {
      expect(read("src/app/(frontend)/contact/page.tsx")).not.toMatch(/Mesh ledger/i);
      expect(read("src/components/forms/ContactHoneypot.tsx")).not.toMatch(/Mesh ledger/i);
    });

    it("news desk is labelled live, not a paused archive (KON-15 supersedes paused copy)", () => {
      const news = read("src/app/(frontend)/news/page.tsx");
      expect(news).not.toMatch(/feed is paused/i);
      expect(news).not.toMatch(/Feed Paused/);
      expect(news).toMatch(/refreshed daily/i);
      expect(read("src/components/Footer.tsx")).toMatch(/\["News Archive", "\/news"\]/);
    });

    it("footer has no broken #team anchor", () => {
      expect(read("src/components/Footer.tsx")).not.toMatch(/#team\b/);
    });

    it("llms files and the funding navigator say TBCP 3 / NEGP closed Nov 17, 2026", () => {
      for (const rel of [
        "public/llms.txt",
        "public/llms-full.txt",
        "src/app/(frontend)/tribal/funding-navigator/page.tsx",
      ]) {
        const contents = read(rel);
        expect(contents, rel).toMatch(/closed (?:Nov(?:ember|\.)? 17|November 17)/i);
        expect(contents, rel).not.toMatch(stillOpenTbcpNegpCopy);
      }
    });

    it("no public page describes TBCP 3 / NEGP as still open", () => {
      for (const file of publicSourceFiles(resolve(webRoot, "src/app/(frontend)"))) {
        expect(readFileSync(file, "utf8"), file).not.toMatch(stillOpenTbcpNegpCopy);
      }
    });

    it("connectivity page defaults describe TBCP 3 / NEGP as closed, not open for applications", () => {
      const homeConnectivity = read("src/content/homeConnectivity.ts");
      expect(homeConnectivity).toMatch(/closed Nov 17, 2026/i);
      expect(homeConnectivity).not.toMatch(/applications are due/i);
    });
  });
});
