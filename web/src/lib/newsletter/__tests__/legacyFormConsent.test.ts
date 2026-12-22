import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";

const ROOT = join(import.meta.dirname, "../../..");

const KIT_NEWSLETTER_SURFACES = [
  "app/(frontend)/_sections/MarketIntel.tsx",
  "app/(frontend)/market-intel/page.tsx",
  "app/(frontend)/power-markets/page.tsx",
  "components/PremiumGate.tsx",
] as const;

describe("newsletter signup surfaces use Kit (KON-55)", () => {
  it("do not post to the retired /api/newsletter/subscribe route", () => {
    for (const rel of KIT_NEWSLETTER_SURFACES) {
      const src = readFileSync(join(ROOT, rel), "utf8");
      expect(src, rel).not.toMatch(/\/api\/newsletter\/subscribe/);
      expect(src, rel).toContain("KitBriefingSignup");
    }
  });
});