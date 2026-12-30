import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HomePage from "@/app/(frontend)/HomePage";
import { metadata } from "@/app/(frontend)/page";
import PitchLayout from "@/components/marketing/PitchLayout";

/** Markup with tags removed and nothing put in their place, as text extractors read a heading. */
const textOf = (html: string) => html.replace(/<[^>]*>/g, "");

describe("homepage leads with data centers (KON-88)", () => {
  const html = renderToStaticMarkup(createElement(HomePage));

  // Each check reads only its own section: the second hero button repeats the
  // data-center label and href above both the signal row and the doors.
  /** The part of the page matched by `pattern`'s first group; empty if the section is gone. */
  const part = (pattern: RegExp) => html.match(pattern)?.[1] ?? "";

  it("puts data centers before tribal in the hero copy", () => {
    const copy = part(/<p class="home-hero-copy"[^>]*>(.*?)<\/p>/);
    expect(copy).toMatch(/data-center teams.*tribal and rural enterprises/);
  });

  it("puts data centers before tribal in the signal row", () => {
    const row = part(/<div class="home-signal-grid"[^>]*>((?:<div[^>]*>[^<]*<\/div>)*)<\/div>/);
    const cells = [...row.matchAll(/>([^<]+)</g)].map((m) => m[1]);
    expect(cells.slice(0, 2)).toEqual(["Data-center connectivity", "Tribal + rural"]);
  });

  it("puts the data-center door before the tribal door", () => {
    const section = part(/Two kinds of projects\.(.*?)<\/section>/);
    const hrefs = [...section.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual(["/data-center-connectivity", "/tribal/funding-navigator"]);
  });

  it("names data centers first in the page description", () => {
    expect(metadata.description).toContain("for data centers, tribal enterprises");
  });
});

describe("pitch page headings (KON-88)", () => {
  it("keeps a space between H1 lines", () => {
    const html = renderToStaticMarkup(
      createElement(PitchLayout, {
        eyebrow: "e",
        titleLines: [
          { text: "NOT", tone: "white" },
          { text: "DELIVERABLE", tone: "white" },
          { text: "FIBER", tone: "white" },
        ],
        subhead: "s",
        ctaHeadlineTop: "t",
        ctaHeadlineBottom: "b",
        ctaSub: "c",
      }),
    );
    const h1 = html.match(/<h1[^>]*>.*?<\/h1>/)?.[0] ?? "";
    expect(textOf(h1).trim()).toBe("NOT DELIVERABLE FIBER");
  });
});
