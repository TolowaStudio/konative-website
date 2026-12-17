import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { isGovernorsDeskPublicReady, stalledStatFreshness } from "../governorDeskStats";
import { marketHasIndexedProjects } from "../marketPageIndex";
import { stateValueMatchesMarket } from "../marketStateMatch";
import { publicNewsEmptyBody, publicNewsEmptyTitle } from "../publicNewsCopy";

const webRoot = resolve(import.meta.dirname, "../../..");

describe("KON-59 market state matching", () => {
  const nunavut = { abbr: "NU", name: "Nunavut", country: "CA" };
  const michigan = { abbr: "MI", name: "Michigan", country: "US" };

  it("does not match Nuevo León when filtering for Nunavut (NU substring bug)", () => {
    expect(stateValueMatchesMarket("Nuevo León", nunavut)).toBe(false);
    expect(stateValueMatchesMarket("Monterrey", nunavut)).toBe(false);
  });

  it("does not match Mississippi when filtering for Michigan (MI substring bug)", () => {
    expect(stateValueMatchesMarket("Mississippi", michigan)).toBe(false);
    expect(stateValueMatchesMarket("MI", michigan)).toBe(true);
    expect(stateValueMatchesMarket("Michigan", michigan)).toBe(true);
  });

  it("noindexes zero-project market pages", () => {
    expect(marketHasIndexedProjects(0)).toBe(false);
    expect(marketHasIndexedProjects(3)).toBe(true);
  });
});

describe("KON-59 governors desk", () => {
  const now = new Date("2026-12-06T12:00:00.000Z");

  it("shows stalled counts when stalledAt is missing on records", () => {
    expect(stalledStatFreshness(undefined, now).hideStalledStat).toBe(false);
  });

  it("treats governor focus count as the public-ready gate", () => {
    expect(isGovernorsDeskPublicReady(null)).toBe(false);
    expect(
      isGovernorsDeskPublicReady({
        stalledCount: 2,
        governorFocusCount: 0,
        asOfLabel: null,
        hideStalledStat: false,
      }),
    ).toBe(false);
    expect(
      isGovernorsDeskPublicReady({
        stalledCount: 2,
        governorFocusCount: 8,
        asOfLabel: "Data as of Nov 15, 2026 (UTC)",
        hideStalledStat: false,
      }),
    ).toBe(true);
  });
});

describe("KON-59 public news copy", () => {
  it("never tells visitors to run ingestion", () => {
    expect(publicNewsEmptyBody(false)).not.toMatch(/ingest/i);
    expect(publicNewsEmptyTitle(false)).not.toMatch(/ingest/i);

    const newsPage = readFileSync(
      resolve(webRoot, "src/app/(frontend)/news/page.tsx"),
      "utf8",
    );
    expect(newsPage).not.toMatch(/run ingestion/i);
  });
});