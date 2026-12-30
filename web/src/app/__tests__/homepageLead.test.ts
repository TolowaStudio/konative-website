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

  it.each([
    ["hero copy", "data-center teams", "tribal and rural enterprises"],
    ["signal row", ">Data-center connectivity<", ">Tribal + rural<"],
    ["doors", 'href="/data-center-connectivity"', "TBCP 3 awardees &amp; Tribal enterprise"],
  ])("puts data centers before tribal in the %s", (_where, first, second) => {
    expect(html).toContain(first);
    expect(html).toContain(second);
    expect(html.indexOf(first)).toBeLessThan(html.indexOf(second));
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
