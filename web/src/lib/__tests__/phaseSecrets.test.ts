import { describe, expect, it } from "vitest";
import * as phase from "../../../docker/phase-secrets.mjs";

const { keyCandidates, phaseAuth, pickValue, RUNTIME_SECRETS } = phase;
// The .mjs has no type declarations beyond inference; tests pass partial options.
const loadPhaseSecrets = phase.loadPhaseSecrets as unknown as (o: Record<string, unknown>) => Promise<{
  loaded: string[]; missing: { name: string; reason: string }[]; skipped: string[];
}>;

/** Fake Phase REST API: apps list + secrets by (app_id, env, path, key). Records requested URLs. */
function fakePhase(secrets: Record<string, string>, apps = [{ id: "app-1", name: "konative" }]) {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(url);
    const u = new URL(url);
    if (u.pathname === "/v1/apps/") return new Response(JSON.stringify(apps), { status: 200 });
    const key = u.searchParams.get("key")!;
    const hit = Object.entries(secrets).find(([k]) => k.toUpperCase() === key.toUpperCase());
    const body = hit ? [{ key: hit[0], value: hit[1], path: u.searchParams.get("path") }] : [];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, urls };
}

const TOKEN = "pss_service:v2:abc123:extra";

describe("phase boot loader (KON-58)", () => {
  it("builds the REST auth header from a CLI service token", () => {
    expect(phaseAuth(TOKEN)).toBe("Bearer ServiceAccount abc123");
  });

  it("resolves the app by name and loads exact and hyphenated keys", async () => {
    const { fetchImpl } = fakePhase({ SANITY_API_TOKEN: "s1", "BREVO-API-KEY": "b1" });
    const env: Record<string, string> = {};
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "Konative", names: ["SANITY_API_TOKEN", "BREVO_API_KEY", "CRON_SECRET"], env, fetchImpl });
    expect(env.SANITY_API_TOKEN).toBe("s1");
    expect(env.BREVO_API_KEY).toBe("b1");
    expect(env.CRON_SECRET).toBeUndefined();
    expect(r.loaded).toEqual(["BREVO_API_KEY", "SANITY_API_TOKEN"]);
    expect(r.missing).toEqual([{ name: "CRON_SECRET", reason: "not found in Phase" }]);
  });

  it("never returns or logs values: results hold names only", async () => {
    const { fetchImpl } = fakePhase({ SANITY_API_TOKEN: "super-secret-value" });
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["SANITY_API_TOKEN"], env: {}, fetchImpl });
    expect(JSON.stringify(r)).not.toContain("super-secret-value");
  });

  it("does not override a value already in the environment, and does not fetch it", async () => {
    const { fetchImpl, urls } = fakePhase({ DATABASE_URI: "from-phase" });
    const env: Record<string, string> = { DATABASE_URI: "local" };
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["DATABASE_URI"], env, fetchImpl });
    expect(env.DATABASE_URI).toBe("local");
    expect(r.skipped).toEqual(["DATABASE_URI"]);
    expect(urls).toHaveLength(0);
  });

  it("reports every key as missing, without throwing, when the app is not visible to the token", async () => {
    const { fetchImpl } = fakePhase({}, [{ id: "x", name: "other" }]);
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["A_B", "C_D"], env: {}, fetchImpl });
    expect(r.loaded).toEqual([]);
    expect(r.missing.map((m: { name: string }) => m.name)).toEqual(["A_B", "C_D"]);
    expect(r.missing[0].reason).toMatch(/not visible/);
  });

  it("reports missing, without throwing, when Phase answers with an HTTP error", async () => {
    const fetchImpl = (async () => new Response("nope", { status: 403 })) as unknown as typeof fetch;
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", appId: "app-1", names: ["DATABASE_URI"], env: {}, fetchImpl });
    expect(r.missing).toEqual([{ name: "DATABASE_URI", reason: "HTTP 403" }]);
  });

  it("covers the runtime keys the site reads, with hyphen fallback names", () => {
    expect(RUNTIME_SECRETS).toContain("DATABASE_URI");
    expect(RUNTIME_SECRETS).toContain("SANITY_API_TOKEN");
    expect(keyCandidates("TWENTY_INTAKE_WEBHOOK_URL")).toEqual(["TWENTY_INTAKE_WEBHOOK_URL", "TWENTY-INTAKE-WEBHOOK-URL"]);
    expect(keyCandidates("X")).toEqual(["X"]);
  });

  it("rejects a secret without a readable value instead of guessing", () => {
    expect(() => pickValue([{ key: "A", path: "/" }], "A")).toThrow(/no readable value/);
  });
});

describe("phase boot inventory (KON-58)", () => {
  it("when nothing loads, reports key names and paths per environment, never values", async () => {
    const fetchImpl = (async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/v1/apps/") return new Response(JSON.stringify([{ id: "app-1", name: "konative" }]), { status: 200 });
      if (u.searchParams.get("key")) return new Response("[]", { status: 200 });
      const env = u.searchParams.get("env");
      const body = env === "Staging" ? [{ key: "db-url", path: "/gcp", value: "hunter2-secret" }] : [];
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const r = (await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["DATABASE_URI"], env: {}, fetchImpl })) as unknown as {
      inventory: Record<string, { count: number; names: string[] }>;
    };
    expect(r.inventory.Production.count).toBe(0);
    expect(r.inventory.Staging.names).toEqual(["/gcp:db-url"]);
    expect(JSON.stringify(r)).not.toContain("hunter2-secret");
  });

  it("omits the inventory when at least one key loaded", async () => {
    const { fetchImpl } = fakePhase({ DATABASE_URI: "x" });
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["DATABASE_URI", "CRON_SECRET"], env: {}, fetchImpl });
    expect(r).not.toHaveProperty("inventory");
  });
});
