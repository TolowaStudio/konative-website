import { existsSync, readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import KitFundingCalendarSignup from "@/components/kit/KitFundingCalendarSignup";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EXPECTED_FUNDING_CALENDAR_PROGRAM_COUNT,
  FUNDING_CALENDAR_PAGE_PATH,
  KIT_FUNDING_CALENDAR_FORM_ACTION,
  KIT_FUNDING_CALENDAR_FORM_ID,
  TRIBAL_FUNDING_CALENDAR_2027,
} from "@/content/tribalFundingCalendar2027";

const webRoot = process.cwd();

describe("tribal funding calendar page (KON-54)", () => {
  it("ships the /tribal/funding-calendar app route", () => {
    const pagePath = resolve(
      webRoot,
      "src/app/(frontend)/tribal/funding-calendar/page.tsx",
    );
    expect(existsSync(pagePath)).toBe(true);
    const contents = readFileSync(pagePath, "utf8");
    expect(contents).toMatch(/alternates:\s*\{\s*canonical:\s*FUNDING_CALENDAR_PAGE_PATH\s*\}/);
    expect(contents).toContain("TRIBAL_FUNDING_CALENDAR_2027");
    expect(contents).toContain("KitFundingCalendarSignup");
  });

  it("lists exactly eight federal programs from the approved calendar", () => {
    expect(TRIBAL_FUNDING_CALENDAR_2027).toHaveLength(
      EXPECTED_FUNDING_CALENDAR_PROGRAM_COUNT,
    );
    const ids = TRIBAL_FUNDING_CALENDAR_2027.map((p) => p.id);
    expect(new Set(ids).size).toBe(EXPECTED_FUNDING_CALENDAR_PROGRAM_COUNT);
    expect(ids).toEqual(
      expect.arrayContaining([
        "tbcp-round-3",
        "negp",
        "digital-equity",
        "e-rate-fy2027",
        "bead-tribal-consent",
        "doe-indian-energy",
        "usda-reconnect",
        "community-connect",
      ]),
    );
  });

  it("includes Kit form 10232167 subscription endpoint constants", () => {
    expect(KIT_FUNDING_CALENDAR_FORM_ID).toBe("10232167");
    expect(KIT_FUNDING_CALENDAR_FORM_ACTION).toBe(
      "https://app.convertkit.com/forms/10232167/subscriptions",
    );
    const signup = renderToStaticMarkup(createElement(KitFundingCalendarSignup));
    expect(signup).toContain('name="email_address"');
    expect(signup).toContain(`action="${KIT_FUNDING_CALENDAR_FORM_ACTION}"`);
    expect(signup).toContain(`data-sv-form="${KIT_FUNDING_CALENDAR_FORM_ID}"`);
    expect(signup).toContain('id="funding-calendar-email"');
  });

  it("includes the funding calendar in sitemap static routes", () => {
    const sitemap = readFileSync(resolve(webRoot, "src/app/sitemap.ts"), "utf8");
    expect(sitemap).toContain("/tribal/funding-calendar");
  });
});