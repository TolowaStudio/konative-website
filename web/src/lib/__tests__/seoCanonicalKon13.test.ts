import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = process.cwd();
const METADATA_BASE = "https://konative.com";

const KON13_CANONICAL_ROUTES: Array<{ path: string; canonical: string }> = [
  { path: "src/app/(frontend)/page.tsx", canonical: "/" },
  { path: "src/app/(frontend)/markets/page.tsx", canonical: "/markets" },
];

function absoluteCanonical(relative: string): string {
  return new URL(relative, METADATA_BASE).href;
}

describe("SEO canonicals and metadataBase (KON-13)", () => {
  it("sets metadataBase to apex https://konative.com in the frontend layout", () => {
    const layout = readFileSync(
      resolve(webRoot, "src/app/(frontend)/layout.tsx"),
      "utf8",
    );
    expect(layout).toMatch(/metadataBase:\s*new URL\("https:\/\/konative\.com"\)/);
  });

  it("sets alternates.canonical on homepage and markets index", () => {
    for (const { path, canonical } of KON13_CANONICAL_ROUTES) {
      const contents = readFileSync(resolve(webRoot, path), "utf8");
      expect(contents, path).toMatch(
        new RegExp(
          `alternates:\\s*\\{\\s*canonical:\\s*["']${canonical.replace("/", "\\/")}["']`,
        ),
      );
    }
  });

  it("resolves homepage and markets canonicals to absolute apex URLs", () => {
    expect(absoluteCanonical("/")).toBe("https://konative.com/");
    expect(absoluteCanonical("/markets")).toBe("https://konative.com/markets");
    expect(absoluteCanonical("/markets/virginia")).toBe(
      "https://konative.com/markets/virginia",
    );
  });

  it("sets per-state markets canonical in generateMetadata", () => {
    const contents = readFileSync(
      resolve(webRoot, "src/app/(frontend)/markets/[state]/page.tsx"),
      "utf8",
    );
    expect(contents).toMatch(
      /alternates:\s*\{\s*canonical:\s*`\/markets\/\$\{state\}`/,
    );
  });
});