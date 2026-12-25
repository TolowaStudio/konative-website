/**
 * Fail-closed proof for /api/v1/health with nothing mocked in the database layer: the
 * real route, count queries, pool and `pg` driver, pointed at a server that is not there.
 */
import { createServer, type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closePostgresPool } from "@/lib/db/postgres";

vi.mock("@sanity/client", () => ({
  createClient: () => ({
    fetch: async () => ({ articleCount: 4, feedCount: 2, dealCount: 1 }),
  }),
}));

import { GET } from "../route";

/** A local port that was free a moment ago, so connecting to it is refused. */
async function closedPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(async () => {
  await closePostgresPool();
  vi.unstubAllEnvs();
  errorSpy.mockRestore();
});

describe("GET /api/v1/health without a usable database", () => {
  it("returns 503 when the database refuses connections", async () => {
    vi.stubEnv("DATABASE_URI", `postgres://127.0.0.1:${await closedPort()}/intel`);
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({
      error: "postgres dependency unavailable",
      dependency: "postgres",
    });
    expect(JSON.stringify(errorSpy.mock.calls)).toContain("ECONNREFUSED");
  });

  it("returns 503 when DATABASE_URI is not set", async () => {
    vi.stubEnv("DATABASE_URI", "");
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).dependency).toBe("postgres");
  });
});
