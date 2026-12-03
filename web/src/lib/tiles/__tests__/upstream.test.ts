import { afterEach, describe, expect, it } from "vitest";
import { rewriteTileUrlForBrowser, tilesUpstreamBase } from "../upstream";

describe("tiles upstream", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("requires TILES_UPSTREAM_BASE when resolving server base", () => {
    delete process.env.TILES_UPSTREAM_BASE;
    expect(tilesUpstreamBase()).toBeUndefined();
    process.env.TILES_UPSTREAM_BASE = "https://tiles.example.com/";
    expect(tilesUpstreamBase()).toBe("https://tiles.example.com");
  });

  it("rewrites manifest URLs matching NEXT_PUBLIC_TILES_PUBLIC_BASE_URL to the proxy", () => {
    process.env.NEXT_PUBLIC_TILES_PUBLIC_BASE_URL = "https://cdn.example.com/tiles";
    expect(
      rewriteTileUrlForBrowser(
        "https://cdn.example.com/tiles/v1/foo.pmtiles",
        "https://konative.com",
      ),
    ).toBe("pmtiles://https://konative.com/api/v1/tiles/v1/foo.pmtiles");
  });

  it("passes through relative tile paths on the app origin", () => {
    delete process.env.NEXT_PUBLIC_TILES_PUBLIC_BASE_URL;
    expect(rewriteTileUrlForBrowser("/api/v1/tiles/tiles/v1/foo.pmtiles", "https://konative.com")).toBe(
      "pmtiles://https://konative.com/api/v1/tiles/tiles/v1/foo.pmtiles",
    );
  });
});