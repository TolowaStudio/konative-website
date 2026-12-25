import { beforeEach, describe, expect, it, vi } from "vitest";
import { collectText } from "@/lib/db/__tests__/collectText";

const mocks = vi.hoisted(() => ({
  queryTbcpAwardsList: vi.fn(),
  queryTbcpAwardBySlug: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  queryTbcpAwardsList: mocks.queryTbcpAwardsList,
  queryTbcpAwardBySlug: mocks.queryTbcpAwardBySlug,
}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("next/link", () => ({ default: "a" }));

const award = {
  id: "a1",
  slug: "example-nation",
  grantee_name: "Example Nation",
  award_amount_usd: 2_500_000,
  nofo_round: "1",
  project_type: "I",
  lat: 47,
  lng: -120,
  raw_properties: null,
};

describe("tribal pages serve from @/lib/db", () => {
  beforeEach(() => {
    mocks.queryTbcpAwardsList.mockReset().mockResolvedValue([award]);
    mocks.queryTbcpAwardBySlug.mockReset().mockResolvedValue(award);
  });

  it("/tribal/index lists awards from queryTbcpAwardsList", async () => {
    const { default: Page } = await import("../index/page");
    const text = collectText(await Page()).join(" ");
    expect(mocks.queryTbcpAwardsList).toHaveBeenCalledWith(1000);
    expect(text).toContain("Example Nation");
  });

  it("/tribal/index propagates a database failure", async () => {
    mocks.queryTbcpAwardsList.mockRejectedValue(new Error("db down"));
    const { default: Page } = await import("../index/page");
    await expect(Page()).rejects.toThrow("db down");
  });

  it("/tribal/awards passes queryTbcpAwardsList rows to the client table", async () => {
    const { default: Page } = await import("../awards/page");
    const text = collectText(await Page()).join(" ");
    expect(mocks.queryTbcpAwardsList).toHaveBeenCalledWith(500);
    expect(text).toContain("Example Nation");
  });

  it("/tribal/awards propagates a database failure", async () => {
    mocks.queryTbcpAwardsList.mockRejectedValue(new Error("db down"));
    const { default: Page } = await import("../awards/page");
    await expect(Page()).rejects.toThrow("db down");
  });

  it("/tribal/awards/[slug] renders the award from queryTbcpAwardBySlug", async () => {
    const { default: Page } = await import("../awards/[slug]/page");
    const text = collectText(await Page({ params: Promise.resolve({ slug: "example-nation" }) })).join(" ");
    expect(mocks.queryTbcpAwardBySlug).toHaveBeenCalledWith("example-nation");
    expect(text).toContain("Example Nation");
  });

  it("/tribal/awards/[slug] renders string lat/lng from Postgres NUMERIC without TypeError", async () => {
    mocks.queryTbcpAwardBySlug.mockResolvedValue({
      ...award,
      lat: "21.3069" as unknown as number,
      lng: "-157.8583" as unknown as number,
    });
    const { default: Page } = await import("../awards/[slug]/page");
    const text = collectText(await Page({ params: Promise.resolve({ slug: "example-nation" }) })).join(" ");
    expect(text).toContain("21.3069, -157.8583");
  });

  it("/tribal/awards/[slug] 404s on a missing slug and propagates database failures", async () => {
    mocks.queryTbcpAwardBySlug.mockResolvedValue(null);
    const { default: Page } = await import("../awards/[slug]/page");
    await expect(Page({ params: Promise.resolve({ slug: "nope" }) })).rejects.toThrow("NEXT_NOT_FOUND");

    mocks.queryTbcpAwardBySlug.mockRejectedValue(new Error("db down"));
    await expect(Page({ params: Promise.resolve({ slug: "x" }) })).rejects.toThrow("db down");
  });
});
