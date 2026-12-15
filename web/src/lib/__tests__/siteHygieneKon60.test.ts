import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Metadata } from "next";
import { describe, expect, it } from "vitest";
import { metadata as homeMetadata } from "@/app/(frontend)/page";
import { metadata as contactMetadata } from "@/app/(frontend)/contact/layout";
import { metadata as newsMetadata } from "@/app/(frontend)/news/page";
import { metadata as dispatchMetadata } from "@/app/(frontend)/dispatch/page";
import { metadata as privacyMetadata } from "@/app/(frontend)/privacy/page";
import { metadata as intelligenceMetadata } from "@/app/(frontend)/intelligence/page";
import {
  assertNotFallbackLastMod,
  lastModifiedForSitemapPage,
  SITEMAP_PAGE_LAST_MODIFIED_ISO,
} from "@/lib/seo/sitemapPageLastModified";

const webRoot = process.cwd();
const read = (rel: string) => readFileSync(resolve(webRoot, rel), "utf8");

const FALLBACK_2024 = new Date("2024-01-01T00:00:00.000Z").getTime();

function metadataDescription(meta: Metadata): string | undefined {
  if (typeof meta.description === "string") return meta.description;
  return undefined;
}

function sitemapPageFilesFromSource(): string[] {
  const src = read("src/app/sitemap.ts");
  return [...src.matchAll(/pageFile: '([^']+)'/g)].map((m) => m[1]);
}

describe("KON-60 site hygiene batch", () => {
  it("sitemap lists /ntia and /tribal/funding-calendar with committed lastmod (not request-time now)", () => {
    const src = read("src/app/sitemap.ts");
    expect(src).toContain("${BASE}/ntia");
    expect(src).toContain("${BASE}/tribal/funding-calendar");
    expect(src).toContain("lastModifiedForSitemapPage");
    expect(src).not.toMatch(/lastModified:\s*now\b/);
  });

  it("maps every static sitemap pageFile to a committed ISO lastmod (no silent fallback)", () => {
    const files = sitemapPageFilesFromSource();
    expect(files.length).toBeGreaterThan(20);
    for (const pageFile of files) {
      expect(SITEMAP_PAGE_LAST_MODIFIED_ISO[pageFile], pageFile).toBeTruthy();
      const date = lastModifiedForSitemapPage(pageFile);
      expect(date.getTime(), pageFile).not.toBe(FALLBACK_2024);
      assertNotFallbackLastMod(date, pageFile);
    }
  });

  it("sitemap() emits /ntia and /tribal/funding-calendar with non-fallback lastModified", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://test.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "test-anon-key";
    process.env.NEXT_PUBLIC_SANITY_PROJECT_ID ??= "test-project";
    process.env.NEXT_PUBLIC_SANITY_DATASET ??= "production";
    const { default: sitemap } = await import("@/app/sitemap");
    const entries = await sitemap();
    const ntia = entries.find((e) => e.url === "https://konative.com/ntia");
    const calendar = entries.find((e) => e.url === "https://konative.com/tribal/funding-calendar");
    expect(ntia?.lastModified).toBeInstanceOf(Date);
    expect(calendar?.lastModified).toBeInstanceOf(Date);
    expect(ntia!.lastModified!.getTime()).not.toBe(FALLBACK_2024);
    expect(calendar!.lastModified!.getTime()).not.toBe(FALLBACK_2024);
    expect(ntia!.lastModified!.toISOString()).toBe(
      lastModifiedForSitemapPage("src/app/(frontend)/ntia/page.tsx").toISOString(),
    );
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

  it("named public pages export meta descriptions via Next metadata", () => {
    const cases: { label: string; meta: Metadata }[] = [
      { label: "home", meta: homeMetadata },
      { label: "contact", meta: contactMetadata },
      { label: "news", meta: newsMetadata },
      { label: "dispatch", meta: dispatchMetadata },
      { label: "privacy", meta: privacyMetadata },
      { label: "intelligence", meta: intelligenceMetadata },
    ];
    for (const { label, meta } of cases) {
      const desc = metadataDescription(meta);
      expect(desc, label).toBeTruthy();
      expect(desc!.length, label).toBeGreaterThanOrEqual(50);
    }
  });
});