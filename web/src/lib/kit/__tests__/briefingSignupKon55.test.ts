import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  KIT_BRIEFING_FORM_ACTION,
  KIT_BRIEFING_FORM_ID,
} from "@/lib/kit/briefingForm";

const srcRoot = join(import.meta.dirname, "../../..");

const KIT_SIGNUP_SURFACES = [
  "app/(frontend)/dispatch/page.tsx",
  "app/(frontend)/dispatch/[slug]/page.tsx",
  "app/(frontend)/blog/page.tsx",
  "app/(frontend)/blog/[slug]/page.tsx",
  "app/(frontend)/_sections/MarketIntel.tsx",
  "app/(frontend)/market-intel/page.tsx",
  "app/(frontend)/power-markets/page.tsx",
  "components/PremiumGate.tsx",
] as const;

describe("Kit Briefing signup (KON-55)", () => {
  it("uses Kit form 10232167 public subscription endpoint", () => {
    expect(KIT_BRIEFING_FORM_ID).toBe("10232167");
    expect(KIT_BRIEFING_FORM_ACTION).toBe(
      "https://app.convertkit.com/forms/10232167/subscriptions",
    );
    const component = readFileSync(
      join(srcRoot, "components/kit/KitBriefingSignup.tsx"),
      "utf8",
    );
    expect(component).toContain("email_address");
    expect(component).toContain("KIT_BRIEFING_FORM_ACTION");
    expect(component).toContain('data-sv-form={KIT_BRIEFING_FORM_ID}');
  });

  it("embeds KitBriefingSignup on every public newsletter CTA surface", () => {
    for (const rel of KIT_SIGNUP_SURFACES) {
      const src = readFileSync(join(srcRoot, rel), "utf8");
      expect(src, rel).toContain("KitBriefingSignup");
      expect(src, rel).not.toContain("NewsletterSignup");
      expect(src, rel).not.toContain("/api/newsletter/subscribe");
    }
  });

  it("retires the Ghost newsletter API route", () => {
    const route = readFileSync(
      join(srcRoot, "app/(frontend)/api/newsletter/subscribe/route.ts"),
      "utf8",
    );
    expect(route).toContain("410");
    expect(route).not.toContain("send-magic-link");
    expect(route).not.toContain("KONATIVE_NEWSLETTER_NAME");
  });

  it("calendar wrapper reuses the same KitBriefingSignup component", () => {
    const calendar = readFileSync(
      join(srcRoot, "components/kit/KitFundingCalendarSignup.tsx"),
      "utf8",
    );
    expect(calendar).toContain("KitBriefingSignup");
    expect(calendar).not.toContain("app.convertkit.com/forms/");
  });
});