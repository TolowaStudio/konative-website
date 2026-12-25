// @vitest-environment happy-dom
/** KON-58: the canonical awards pages render funded totals, never $NaN. */
import { createElement, type ComponentProps } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryTbcpAwardsList: vi.fn(),
  queryTbcpAwardBySlug: vi.fn(),
}));

vi.mock("@/lib/db", () => mocks);
vi.mock("next/link", () => ({ default: "a" }));

import AwardsPage from "../page";
import AwardsClient from "../AwardsClient";
import AwardDetailPage, { generateMetadata } from "../[slug]/page";

/** Amounts as a database driver can hand them over: strings, with or without commas or "$". */
function row(id: string, grantee_name: string, amount: string | null) {
  return {
    id,
    slug: id,
    grantee_name,
    award_amount_usd: amount,
    nofo_round: "1",
    project_type: "I",
    lat: null,
    lng: null,
    raw_properties: {},
  };
}

const rows = [
  row("alpha", "Alpha Nation", "1,200,000"),
  row("beta", "Beta Tribe", "$800,000"),
  row("gamma", "Gamma Pueblo", "2000000"),
  row("delta", "Delta Band", null),
];

/** The hero stat value sits immediately above its label. */
const stat = (label: string) =>
  screen.getByText(label, { exact: true }).previousElementSibling?.textContent;

function search(value: string) {
  fireEvent.change(screen.getByPlaceholderText("Search grantee..."), {
    target: { value },
  });
}

function expectFundedTotals() {
  expect(stat("Total Funded")).toBe("$4.0M");
  expect(stat("Filtered Total")).toBe("$4.0M");
  for (const amount of ["$1.2M", "$800,000", "$2.0M"]) {
    expect(screen.getByText(amount)).toBeTruthy();
  }

  search("beta");
  expect(stat("Total Funded")).toBe("$4.0M");
  expect(stat("Filtered Total")).toBe("$800K");
  expect(document.body.textContent).not.toContain("NaN");
}

beforeEach(() => {
  mocks.queryTbcpAwardsList.mockReset().mockResolvedValue(rows);
  mocks.queryTbcpAwardBySlug.mockReset().mockResolvedValue(rows[0]);
});
afterEach(cleanup);

describe("/tribal/awards rendered totals", () => {
  it("renders summed totals for string and comma amounts", async () => {
    render(await AwardsPage());
    expectFundedTotals();
  });

  it("sums in the client table even when it is handed unparsed strings", () => {
    const awards = rows as unknown as ComponentProps<typeof AwardsClient>["awards"];
    render(createElement(AwardsClient, { awards }));
    expectFundedTotals();
  });

  it("renders a comma amount on the award detail page", async () => {
    const params = Promise.resolve({ slug: "alpha" });
    render(await AwardDetailPage({ params }));
    expect(screen.getAllByText("$1.20M")).toHaveLength(2);
    expect(document.body.textContent).not.toContain("NaN");
    await expect(generateMetadata({ params })).resolves.toMatchObject({
      title: "Alpha Nation — $1.2M TBCP Award",
    });
  });
});
