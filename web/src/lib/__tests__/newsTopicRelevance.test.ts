import { describe, expect, it } from "vitest";

import { isKonativeNewsOnTopic } from "../newsTopicRelevance";

describe("isKonativeNewsOnTopic (KON-15)", () => {
  it("rejects known off-topic Commercial Observer noise", () => {
    expect(
      isKonativeNewsOnTopic({
        title: "Pickleball operator signs Westchester lease",
        summary: "Commercial Observer reports a new club location.",
      }),
    ).toBe(false);

    expect(
      isKonativeNewsOnTopic({
        title: "Taco restaurant takes Fifth Avenue lease",
        summary: "Retail lease comps in Manhattan.",
      }),
    ).toBe(false);

    expect(
      isKonativeNewsOnTopic({
        title: "Manhattan office survey shows vacancy dip",
        summary: "Class A office availability in Q3.",
      }),
    ).toBe(false);

    expect(
      isKonativeNewsOnTopic({
        title: "Permian shale oil output rises",
        summary: "West Texas production beats forecasts.",
      }),
    ).toBe(false);
  });

  it("rejects generic CRE and fintech funding without infra context", () => {
    expect(
      isKonativeNewsOnTopic({
        title: "Developer lands $85M funding for Bronx apartment tower",
        summary: "Equity raise for multifamily development.",
      }),
    ).toBe(false);

    expect(
      isKonativeNewsOnTopic({
        title: "Brooklyn rezoning clears way for 40-story office tower",
        summary: "City council vote on mixed-use district.",
      }),
    ).toBe(false);

    expect(
      isKonativeNewsOnTopic({
        title: "Fintech startup closes Series B funding",
        summary: "Payments platform expansion.",
      }),
    ).toBe(false);

    expect(
      isKonativeNewsOnTopic({
        title: "City approves zoning for new downtown block",
        summary: "Permit process complete for mixed retail.",
      }),
    ).toBe(false);
  });

  it("accepts data-center, connectivity, tribal, and infra-tied funding headlines", () => {
    expect(
      isKonativeNewsOnTopic({
        title: "Hyperscaler adds 200 MW data center campus in Alberta",
        summary: "AESO queue filing and fiber build-out noted.",
      }),
    ).toBe(true);

    expect(
      isKonativeNewsOnTopic({
        title: "Tribal nation wins TBCP grant for middle-mile fiber",
        summary: "NTIA announced broadband funding for last-mile backhaul.",
      }),
    ).toBe(true);

    expect(
      isKonativeNewsOnTopic({
        title: "Utility commission approves substation for AI data center",
        summary: "Interconnect and transmission upgrades required.",
      }),
    ).toBe(true);

    expect(
      isKonativeNewsOnTopic({
        title: "Gas-fired plant to power Permian data center campus",
        summary: "Developer cites data center load in West Texas.",
      }),
    ).toBe(true);

    expect(
      isKonativeNewsOnTopic({
        title: "Commercial Observer: Hyperscale signs lease for New Jersey data center shell",
        summary: "Fiber-rich campus near major interconnect hub.",
      }),
    ).toBe(true);
  });
});