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

  it("accepts data-center, connectivity, tribal, and funding headlines", () => {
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
  });
});