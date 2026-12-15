import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
// @ts-ignore -- @types/react-dom is not installed in this repo
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  KIT_FUNDING_CALENDAR_FORM_ACTION,
  TRIBAL_FUNDING_CALENDAR_2027,
} from "@/content/tribalFundingCalendar2027";
import { submitKitFundingCalendarSignup } from "@/lib/kit/fundingCalendarSubscribe";
import TribalFundingCalendarPage from "@/app/(frontend)/tribal/funding-calendar/page";

const decode = (s: string) =>
  s.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

describe("funding calendar page render (KON-54)", () => {
  const html = decode(renderToStaticMarkup(createElement(TribalFundingCalendarPage)));

  it("renders all 8 programs with name, status and key dates", () => {
    expect(TRIBAL_FUNDING_CALENDAR_2027).toHaveLength(8);
    for (const p of TRIBAL_FUNDING_CALENDAR_2027) {
      expect(html).toContain(p.name);
      expect(html).toContain(p.statusLabel);
      for (const d of p.keyDates) expect(html).toContain(d);
    }
  });

  it("shows the DOE Indian Energy ~February 3, 2027 award date", () => {
    expect(html).toContain("~February 3, 2027");
  });

  it("carries honest 'not yet announced' notes", () => {
    expect(html.toLowerCase()).toContain("not yet announced");
  });

  it("embeds the Kit form 10232167 with an email_address field", () => {
    expect(html).toContain(KIT_FUNDING_CALENDAR_FORM_ACTION);
    expect(html).toContain('data-sv-form="10232167"');
    expect(html).toContain('name="email_address"');
  });
});

describe("submitKitFundingCalendarSignup (KON-54)", () => {
  it("posts email_address to the Kit form 10232167 endpoint and reports success", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true });
    const r = await submitKitFundingCalendarSignup(" a@b.org ", f as unknown as typeof fetch);
    expect(r).toBe("success");
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://app.convertkit.com/forms/10232167/subscriptions");
    expect(init.method).toBe("POST");
    expect((init.body as URLSearchParams).get("email_address")).toBe("a@b.org");
  });

  it("reports error on network failure", async () => {
    const f = vi.fn().mockRejectedValue(new Error("net"));
    expect(await submitKitFundingCalendarSignup("a@b.org", f as unknown as typeof fetch)).toBe("error");
  });

  it("reports error on a readable non-2xx response", async () => {
    const f = vi.fn().mockResolvedValue({ type: "basic", ok: false, status: 422 });
    expect(await submitKitFundingCalendarSignup("a@b.org", f as unknown as typeof fetch)).toBe("error");
  });
});

describe("calendar constant matches the in-repo approved content (KON-54)", () => {
  const md = readFileSync(resolve(process.cwd(), "content/funding-calendar-2027.md"), "utf8");
  const strip = (s: string) => s.replace(/[*_`]/g, "");
  const mdText = strip(md);

  it("every program name appears in web/content/funding-calendar-2027.md", () => {
    for (const p of TRIBAL_FUNDING_CALENDAR_2027) {
      expect(mdText.toLowerCase()).toContain(p.name.toLowerCase());
    }
  });

  it("every dated key line shares its date text with the markdown", () => {
    const dateRe = /(?:~)?(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, 20\d\d/g;
    for (const p of TRIBAL_FUNDING_CALENDAR_2027) {
      for (const line of p.keyDates) {
        for (const d of line.match(dateRe) ?? []) {
          expect(mdText).toContain(d.replace("~", ""));
        }
      }
    }
  });
});

describe("required programs and sitemap (KON-54)", () => {
  const REQUIRED = [
    "TBCP Round 3",
    "NEGP",
    "Digital Equity",
    "E-Rate FY2027",
    "BEAD",
    "Indian Energy",
    "ReConnect",
    "Community Connect",
  ];

  it("lists each of the 8 required programs by name", () => {
    const names = TRIBAL_FUNDING_CALENDAR_2027.map((p) => p.name);
    for (const req of REQUIRED) {
      expect(names.some((n) => n.includes(req)), `missing ${req}`).toBe(true);
    }
  });

  it("emits /tribal/funding-calendar in the sitemap", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-test-key");
    vi.stubEnv("NEXT_PUBLIC_SANITY_PROJECT_ID", "testproj");
    vi.stubEnv("NEXT_PUBLIC_SANITY_DATASET", "production");
    const { default: sitemap } = await import("@/app/sitemap");
    const urls = (await sitemap()).map((e) => e.url);
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    expect(urls).toContain("https://konative.com/tribal/funding-calendar");
  });
});
