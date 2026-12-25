/** Migrated tribal + projects pages rendering rows that came out of real SQL, not mocked helpers. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { collectText } from "@/lib/db/__tests__/collectText";
import { createEmptyIntelDb, type SqliteTestDb } from "@/lib/db/__tests__/sqliteD1";

const holder = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("@/lib/db/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/db/client")>()),
  getD1: async () => holder.db,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/link", () => ({ default: "a" }));

let db: SqliteTestDb;

beforeEach(() => {
  db = createEmptyIntelDb();
  holder.db = db;
  db.insert("tbcp_awards", [
    { id: "a1", slug: "alpha-nation", grantee_name: "Alpha Nation", award_amount_usd: 2_500_000, nofo_round: "1", project_type: "I", lat: 47, lng: -120 },
    { id: "a2", slug: "beta-tribe", grantee_name: "Beta Tribe", award_amount_usd: 9_000_000, nofo_round: "2", project_type: "I", lat: 35, lng: -97 },
  ]);
  db.insert("dc_facilities", [{ id: "f1", name: "Ashburn One", state: "VA", status: "operational" }]);
  db.insert("dc_availability_scores", [
    { id: "f1", availability_score: 71, power_score: 30, water_score: 12, fiber_score: 9, land_score: 7, permitting_score: 5, momentum_score: 4, lat: 39, lng: -77 },
  ]);
});
afterEach(() => db.close());

describe("pages backed by a real database", () => {
  it("/tribal/index lists the seeded awards", async () => {
    const { default: Page } = await import("../index/page");
    const text = collectText(await Page()).join(" ");
    expect(text).toContain("Alpha Nation");
    expect(text).toContain("Beta Tribe");
  });

  it("/tribal/awards lists the seeded awards", async () => {
    const { default: Page } = await import("../awards/page");
    const text = collectText(await Page()).join(" ");
    expect(text).toContain("Alpha Nation");
    expect(text).toContain("Beta Tribe");
  });

  it("/tribal/awards/[slug] renders the matching award and 404s an unknown slug", async () => {
    const { default: Page } = await import("../awards/[slug]/page");
    const text = collectText(await Page({ params: Promise.resolve({ slug: "beta-tribe" }) })).join(" ");
    expect(text).toContain("Beta Tribe");
    expect(text).not.toContain("Alpha Nation");
    await expect(Page({ params: Promise.resolve({ slug: "nope" }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("a broken database fails the page instead of rendering an empty award list", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    db.raw.exec("DROP TABLE tbcp_awards");
    const { default: Page } = await import("../index/page");
    await expect(Page()).rejects.toThrow(/tbcp_awards/);
    errorSpy.mockRestore();
  });

  it("/projects and /projects/[id] render scored facilities from the joined tables", async () => {
    const { default: ProjectsPage } = await import("../../projects/page");
    expect(collectText(await ProjectsPage()).join(" ")).toContain("Ashburn One");

    const { default: DetailPage } = await import("../../projects/[id]/page");
    const text = collectText(await DetailPage({ params: Promise.resolve({ id: "f1" }) })).join(" ");
    expect(text).toContain("Ashburn One");
    expect(text).toContain("71");
  });
});
