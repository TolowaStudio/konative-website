import { describe, expect, it } from "vitest";

import { stalledStatFreshness } from "../governorDeskStats";
import {
  PUBLIC_CONTENT_MAX_AGE_DAYS,
  formatAsOfLabel,
  isOlderThanMaxAge,
} from "../publicContentFreshness";

describe("publicContentFreshness (KON-15)", () => {
  const now = new Date("2026-12-06T12:00:00.000Z");

  it("treats missing dates as too old to show without an as-of label", () => {
    expect(isOlderThanMaxAge(null, now)).toBe(true);
    expect(isOlderThanMaxAge(undefined, now)).toBe(true);
    expect(formatAsOfLabel(null)).toBeNull();
  });

  it(`hides stats older than ${PUBLIC_CONTENT_MAX_AGE_DAYS} days`, () => {
    const stale = new Date(now);
    stale.setUTCDate(stale.getUTCDate() - (PUBLIC_CONTENT_MAX_AGE_DAYS + 1));
    expect(isOlderThanMaxAge(stale.toISOString(), now)).toBe(true);

    const fresh = new Date(now);
    fresh.setUTCDate(fresh.getUTCDate() - (PUBLIC_CONTENT_MAX_AGE_DAYS - 1));
    expect(isOlderThanMaxAge(fresh.toISOString(), now)).toBe(false);
  });

  it("formats as-of labels for fresh snapshots", () => {
    expect(formatAsOfLabel("2026-11-15T00:00:00.000Z")).toBe("Data as of Nov 15, 2026 (UTC)");
  });

  it("still shows stalled counts when newest stalledAt is unknown", () => {
    expect(stalledStatFreshness(undefined, now)).toEqual({
      hideStalledStat: false,
      asOfLabel: null,
    });
  });

  it("hides governor stalled stat when newest stalledAt is beyond max age", () => {
    const stale = new Date(now);
    stale.setUTCDate(stale.getUTCDate() - 45);
    const staleIso = stale.toISOString();

    expect(stalledStatFreshness(staleIso, now)).toEqual({
      hideStalledStat: true,
      asOfLabel: formatAsOfLabel(staleIso),
    });

    const fresh = new Date(now);
    fresh.setUTCDate(fresh.getUTCDate() - 5);
    const freshIso = fresh.toISOString();

    expect(stalledStatFreshness(freshIso, now)).toEqual({
      hideStalledStat: false,
      asOfLabel: formatAsOfLabel(freshIso),
    });
  });
});