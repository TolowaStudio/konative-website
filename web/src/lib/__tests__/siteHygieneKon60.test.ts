import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { lastModifiedFromPage } from "@/lib/seo/sitemapLastModified";

const webRoot = process.cwd();
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

function metaDescriptionFromSource(rel: string): string | null {
  const src = read(rel);
  const match = src.match(/description:\s*\n?\s*"([^"]{40,})"/);
  return match?.[1] ?? null;
}

describe("KON-60 site hygiene batch", () => {
  it("sitemap lists /ntia and /tribal/funding-calendar with file-based lastmod (not request-time now)", () => {
    const src = read("src/app/sitemap.ts");
    expect(src).toContain("${BASE}/ntia");
    expect(src).toContain("${BASE}/tribal/funding-calendar");
    expect(src).toContain("lastModifiedFromPage");
    expect(src).not.toMatch(/lastModified:\s*now\b/);
  });

  it("uses stable lastmod helper tied to page files", () => {
    const ntia = lastModifiedFromPage("src/app/(frontend)/ntia/page.tsx");
    const calendar = lastModifiedFromPage("src/app/(frontend)/tribal/funding-calendar/page.tsx");
    expect(ntia.getTime()).toBeGreaterThan(0);
    expect(calendar.getTime()).toBeGreaterThan(0);
  });

  it("/tribal/sovereignty reflects Nov 17, 2026 close (not Sept 17)", () => {
    const sovereignty = read("src/app/(frontend)/tribal/sovereignty/page.tsx");
    expect(sovereignty).not.toMatch(/Sept\s+17/i);
    expect(sovereignty).toMatch(/Nov(?:ember)?\s+17,\s*2026/i);
  });

  it("/terms is not a placeholder", () => {
    const terms = read("src/app/(frontend)/terms/page.tsx");
    expect(terms).not.toMatch(/placeholder page/i);
    expect(terms).toMatch(/Limitation of liability|limitations of liability/i);
  });

  it("/privacy names the current email stack (no Railway or Ghost newsletter)", () => {
    const privacy = read("src/app/(frontend)/privacy/page.tsx");
    expect(privacy).not.toMatch(/Railway/i);
    expect(privacy).not.toMatch(/\bGhost\b/);
    expect(privacy).toMatch(/Brevo/i);
    expect(privacy).toMatch(/listmonk/i);
    expect(privacy).toMatch(/Kit/i);
  });

  it("named public pages expose meta descriptions in source", () => {
    const paths: { file: string; label: string }[] = [
      { file: "src/app/(frontend)/page.tsx", label: "home" },
      { file: "src/app/(frontend)/contact/layout.tsx", label: "contact" },
      { file: "src/app/(frontend)/news/page.tsx", label: "news" },
      { file: "src/app/(frontend)/dispatch/page.tsx", label: "dispatch" },
      { file: "src/app/(frontend)/privacy/page.tsx", label: "privacy" },
      { file: "src/app/(frontend)/intelligence/page.tsx", label: "intelligence" },
    ];
    for (const { file, label } of paths) {
      const desc = metaDescriptionFromSource(file);
      expect(desc, label).toBeTruthy();
      expect(desc!.length, label).toBeGreaterThanOrEqual(50);
    }
  });
});