// @vitest-environment happy-dom
import { createElement } from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyIntelDb, type SqliteTestDb } from "@/lib/db/__tests__/sqliteD1";

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/client")>()),
  getD1: async () => holder.db,
}));
vi.mock("@sanity/client", () => ({
  createClient: () => ({ fetch: async () => ({ articleCount: 0, feedCount: 0, dealCount: 0 }) }),
}));

import DashboardPage from "../page";
import { GET as healthGET } from "../../api/v1/health/route";
import { GET as intelGET } from "../../api/v1/dashboard/intel/route";

let db: SqliteTestDb;

/** The page talks to the REAL route handlers over the single seeded database. */
function routeFetch(overrides: Record<string, () => Response | Promise<Response>> = {}) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (overrides[url]) return overrides[url]();
    if (url === "/api/v1/health") return healthGET();
    if (url === "/api/v1/dashboard/intel") return intelGET();
    throw new Error(`unexpected fetch ${url}`);
  });
}

function seed() {
  db.insert("dc_facilities", [{ id: "f1", name: "F1" }, { id: "f2", name: "F2" }]);
  db.insert("generation_pipeline", [{ id: "g1", plant_id: "p1" }]);
  db.insert("network_facilities", [{ id: "n1", pdb_id: 1 }]);
  db.insert("feed_sources", [
    { id: "fs1", name: "Wire Feed", url: "https://example.test/f", lane: "rss", is_active: 1 },
    { id: "fs2", name: "Dormant Feed", url: "https://example.test/g", lane: "rss", is_active: 0 },
  ]);
  db.insert("market_intel_articles", [
    { id: "a1", title: "Grid Expansion Announced", source_name: "Grid Wire", category: "power_grid", published_at: "2026-03-01T00:00:00", url: "https://example.test/a1", is_published: 1 },
    { id: "a2", title: "Fiber Merger Closes", source_name: "Deal Wire", category: "investment_ma", published_at: "2026-02-01T00:00:00", url: "https://example.test/a2", is_published: 1 },
    { id: "a3", title: "Second Grid Story", source_name: "Grid Wire", category: "power_grid", published_at: "2026-01-01T00:00:00", url: "https://example.test/a3", is_published: 1 },
  ]);
  db.insert(
    "investment_deals",
    Array.from({ length: 120 }, (_, i) => ({
      id: `d${i}`, title: `Entity ${i}`, deal_type: "ma", amount_usd: 1_000_000 * (i + 1), status: "active",
      raw_data: i === 119 ? JSON.stringify({ power_capacity_mw: 300 }) : null,
    })),
  );
}

beforeEach(() => {
  db = createEmptyIntelDb();
  holder.db = db;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  db.close();
});

describe("DashboardPage", () => {
  it("renders every dataset from the real API responses, with no editorial-CMS articles needed", async () => {
    seed();
    routeFetch();
    render(createElement(DashboardPage));

    expect(await screen.findByText("Platform Health")).toBeTruthy();
    // Recent articles from the database
    expect(screen.getByText("Grid Expansion Announced")).toBeTruthy();
    expect(screen.getByText("Fiber Merger Closes")).toBeTruthy();
    // Category counts (power_grid has 2 of 3)
    const chartRows = [...document.querySelectorAll(".dashboard__chart-row")].map((r) => r.textContent);
    expect(chartRows).toEqual(["Power / Grid2", "Investment / M&A1"]);
    // Feeds
    expect(screen.getByText("Wire Feed")).toBeTruthy();
    expect(screen.getByText("Dormant Feed")).toBeTruthy();
    // Platform stat cards: health counts + intel-derived totals
    const card = (label: string) => screen.getByText(label).parentElement!.textContent;
    expect(card("Facilities Scored")).toContain("2");
    expect(card("Generators Tracked")).toContain("1");
    expect(card("Network Nodes")).toContain("1");
    expect(card("Published Articles")).toContain("3");
    expect(card("Active Feeds")).toContain("1");
    expect(card("Deals Tracked")).toContain("120");
    // All 120 deals rendered, not 100 (highest value first: $120M, with its MW)
    const dealRows = document.querySelectorAll(".dashboard__table tbody tr");
    expect(dealRows.length).toBe(2 /* feeds */ + 120);
    expect(screen.getByText("Entity 119")).toBeTruthy();
    expect(screen.getByText("300 MW")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows an error, not empty data, when the intel endpoint returns 503", async () => {
    seed();
    routeFetch({
      "/api/v1/dashboard/intel": () => Response.json({ error: "Dashboard data unavailable" }, { status: 503 }),
    });
    render(createElement(DashboardPage));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Intelligence data failed with HTTP 503");
    expect(alert.textContent).toContain("Dashboard data unavailable");
    // Nothing is presented as "zero articles / zero deals".
    expect(screen.queryByText("Published Articles")).toBeNull();
    expect(screen.queryByText("Deals Tracked")).toBeNull();
    // The health half that did load is still shown.
    expect(screen.getByText("Facilities Scored")).toBeTruthy();
  });

  it("shows an error naming the empty tables when health fails closed (503)", async () => {
    // Intel tables are empty: the real health route answers 503.
    routeFetch();
    render(createElement(DashboardPage));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Platform health failed with HTTP 503");
    expect(alert.textContent).toContain("intel tables empty");
    expect(alert.textContent).toContain("dc_facilities");
    expect(screen.queryByText("Facilities Scored")).toBeNull();
  });

  it("shows an error when the request itself fails (network down)", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("network down");
    });
    render(createElement(DashboardPage));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("network down"));
  });

  it("does not crash on a successful health response (flat counts, no nested objects)", async () => {
    seed();
    routeFetch();
    expect(() => render(createElement(DashboardPage))).not.toThrow();
    expect(await screen.findByText("Water Sites Indexed")).toBeTruthy();
  });
});
