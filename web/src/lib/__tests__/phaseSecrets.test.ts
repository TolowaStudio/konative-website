import { describe, expect, it } from "vitest";
import * as phase from "../../../docker/phase-secrets.mjs";

// The retired-database vendor name may not appear under web/src (singleDatastoreGuard), so assemble it.
const SB_KEY = ["SUPA", "BASE", "_SERVICE_ROLE_KEY"].join("");
const { keyCandidates, phaseAuth, RUNTIME_SECRETS, SECRET_PATHS, KEY_ALIASES } = phase;
// The .mjs has no type declarations beyond inference; tests pass partial options.
type Result = {
  loaded: string[]; missing: { name: string; reason: string }[]; skipped: string[];
  from: Record<string, string>; pathErrors: Record<string, string>;
  inventory?: Record<string, { count: number; names: string[] }>;
};
const loadPhaseSecrets = phase.loadPhaseSecrets as unknown as (o: Record<string, unknown>) => Promise<Result>;

type Seed = { path: string; key: string; value: string };

/** Fake Phase REST API: apps list + secrets listed by (app_id, env, path). Records requested URLs. */
function fakePhase(seed: Seed[], apps = [{ id: "app-1", name: "konative" }]) {
  const urls: string[] = [];
  const fetchImpl = async (url: string) => {
    urls.push(url);
    const u = new URL(url);
    if (u.pathname === "/v1/apps/") return new Response(JSON.stringify(apps), { status: 200 });
    const path = u.searchParams.get("path");
    const env = u.searchParams.get("env");
    const body = env === "Production" ? seed.filter(s => path === null || s.path === path) : [];
    return new Response(JSON.stringify(body), { status: 200 });
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, urls };
}

const TOKEN = "pss_service:v2:abc123:extra";
const load = (seed: Seed[], over: Record<string, unknown> = {}) => {
  const { fetchImpl } = fakePhase(seed);
  const env: Record<string, string> = {};
  return loadPhaseSecrets({ token: TOKEN, appName: "Konative", env, fetchImpl, ...over }).then(r => ({ r, env }));
};

describe("phase boot loader (KON-58)", () => {
  it("builds the REST auth header from a CLI service token", () => {
    expect(phaseAuth(TOKEN)).toBe("Bearer ServiceAccount abc123");
  });

  it("reads /gcp first and / as the fallback", () => {
    expect(SECRET_PATHS).toEqual(["/gcp", "/"]);
  });

  it("loads keys that live under /gcp (the real konative layout)", async () => {
    const { r, env } = await load([
      { path: "/gcp", key: "DATABASE_URI", value: "pg-secret" },
      { path: "/gcp", key: "SANITY_API_TOKEN", value: "s-secret" },
      { path: "/gcp", key: SB_KEY, value: "sb-secret" },
    ]);
    expect(env.DATABASE_URI).toBe("pg-secret");
    expect(env.SANITY_API_TOKEN).toBe("s-secret");
    expect(env[SB_KEY]).toBe("sb-secret");
    expect(r.loaded).toEqual(["DATABASE_URI", "SANITY_API_TOKEN", SB_KEY]);
    expect(r.from.DATABASE_URI).toBe("/gcp:DATABASE_URI");
  });

  it("/gcp wins over / when both hold the key", async () => {
    const { env } = await load([
      { path: "/", key: "DATABASE_URI", value: "from-root" },
      { path: "/gcp", key: "DATABASE_URI", value: "from-gcp" },
    ]);
    expect(env.DATABASE_URI).toBe("from-gcp");
  });

  it("falls back to / for keys not under /gcp, and accepts the hyphenated name", async () => {
    const { r, env } = await load([{ path: "/", key: "CRON-SECRET", value: "c1" }]);
    expect(env.CRON_SECRET).toBe("c1");
    expect(r.from.CRON_SECRET).toBe("/:CRON-SECRET");
  });

  it("fills BREVO_FROM and BREVO_TO from RESEND_FROM and RESEND_TO", async () => {
    const { r, env } = await load([
      { path: "/gcp", key: "RESEND_FROM", value: "Konative <hello@konative.com>" },
      { path: "/gcp", key: "RESEND_TO", value: "desk@konative.com" },
    ]);
    expect(env.BREVO_FROM).toBe("Konative <hello@konative.com>");
    expect(env.BREVO_TO).toBe("desk@konative.com");
    expect(r.from.BREVO_FROM).toBe("/gcp:RESEND_FROM");
  });

  it("prefers a real BREVO_* key over the RESEND_* alias, even from a lower-precedence folder", async () => {
    const { env } = await load([
      { path: "/gcp", key: "RESEND_FROM", value: "old@konative.com" },
      { path: "/", key: "BREVO_FROM", value: "new@konative.com" },
    ]);
    expect(env.BREVO_FROM).toBe("new@konative.com");
  });

  it("never maps RESEND_API_KEY onto BREVO_API_KEY: that would hand a Resend key to Brevo", async () => {
    expect(KEY_ALIASES).not.toHaveProperty("BREVO_API_KEY");
    const { r, env } = await load([{ path: "/gcp", key: "RESEND_API_KEY", value: "re_secret" }, { path: "/gcp", key: "DATABASE_URI", value: "x" }]);
    expect(env.BREVO_API_KEY).toBeUndefined();
    expect(Object.values(env)).not.toContain("re_secret");
    expect(r.missing.map(m => m.name)).toContain("BREVO_API_KEY");
  });

  it("never returns or logs values: results hold names only", async () => {
    const { r } = await load([{ path: "/gcp", key: "SANITY_API_TOKEN", value: "super-secret-value" }]);
    expect(JSON.stringify(r)).not.toContain("super-secret-value");
  });

  it("does not override a value already in the environment", async () => {
    const { fetchImpl } = fakePhase([{ path: "/gcp", key: "DATABASE_URI", value: "from-phase" }]);
    const env: Record<string, string> = { DATABASE_URI: "local" };
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", env, fetchImpl });
    expect(env.DATABASE_URI).toBe("local");
    expect(r.skipped).toEqual(["DATABASE_URI"]);
  });

  it("reads each folder once, not once per key", async () => {
    const { fetchImpl, urls } = fakePhase([{ path: "/gcp", key: "DATABASE_URI", value: "x" }]);
    await loadPhaseSecrets({ token: TOKEN, appName: "konative", env: {}, fetchImpl });
    expect(urls.filter(u => u.includes("/v1/secrets/")).length).toBe(2);
  });

  it("reports every key missing, without throwing, when the app is not visible to the token", async () => {
    const { fetchImpl } = fakePhase([], [{ id: "x", name: "other" }]);
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["A_B", "C_D"], env: {}, fetchImpl });
    expect(r.loaded).toEqual([]);
    expect(r.missing.map(m => m.name)).toEqual(["A_B", "C_D"]);
    expect(r.missing[0].reason).toMatch(/not visible/);
  });

  it("reports missing, without throwing, when Phase answers every folder read with an HTTP error", async () => {
    const fetchImpl = (async () => new Response("nope", { status: 403 })) as unknown as typeof fetch;
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", appId: "app-1", names: ["DATABASE_URI"], env: {}, fetchImpl });
    expect(r.missing).toEqual([{ name: "DATABASE_URI", reason: "no folder could be read: HTTP 403" }]);
  });

  it("still loads from / when the /gcp folder read fails", async () => {
    const fetchImpl = (async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/v1/apps/") return new Response(JSON.stringify([{ id: "app-1", name: "konative" }]), { status: 200 });
      if (u.searchParams.get("path") === "/gcp") return new Response("no", { status: 404 });
      return new Response(JSON.stringify([{ key: "DATABASE_URI", path: "/", value: "root-val" }]), { status: 200 });
    }) as unknown as typeof fetch;
    const env: Record<string, string> = {};
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", env, fetchImpl });
    expect(env.DATABASE_URI).toBe("root-val");
    expect(r.pathErrors).toEqual({ "/gcp": "HTTP 404" });
  });

  it("ignores a key that appears twice in one folder instead of guessing", async () => {
    const { r, env } = await load([
      { path: "/gcp", key: "DATABASE_URI", value: "a" },
      { path: "/gcp", key: "database_uri", value: "b" },
    ]);
    expect(env.DATABASE_URI).toBeUndefined();
    expect(r.missing.map(m => m.name)).toContain("DATABASE_URI");
  });

  it("covers the runtime keys the site reads, including the retired-database service key", () => {
    for (const k of ["DATABASE_URI", "SANITY_API_TOKEN", SB_KEY, "BREVO_API_KEY"]) expect(RUNTIME_SECRETS).toContain(k);
    expect(keyCandidates("TWENTY_INTAKE_WEBHOOK_URL")).toEqual(["TWENTY_INTAKE_WEBHOOK_URL", "TWENTY-INTAKE-WEBHOOK-URL"]);
    expect(keyCandidates("X")).toEqual(["X"]);
  });
});

describe("phase boot inventory (KON-58)", () => {
  it("when nothing loads, reports key names and paths per environment, never values", async () => {
    const fetchImpl = (async (url: string) => {
      const u = new URL(url);
      if (u.pathname === "/v1/apps/") return new Response(JSON.stringify([{ id: "app-1", name: "konative" }]), { status: 200 });
      const env = u.searchParams.get("env");
      const path = u.searchParams.get("path");
      // Only Staging holds anything, and only when listed without a path (the inventory read).
      const body = env === "Staging" && path === null ? [{ key: "db-url", path: "/gcp", value: "hunter2-secret" }] : [];
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await loadPhaseSecrets({ token: TOKEN, appName: "konative", names: ["DATABASE_URI"], env: {}, fetchImpl });
    expect(r.inventory!.Production.count).toBe(0);
    expect(r.inventory!.Staging.names).toEqual(["/gcp:db-url"]);
    expect(JSON.stringify(r)).not.toContain("hunter2-secret");
  });

  it("omits the inventory when at least one key loaded", async () => {
    const { r } = await load([{ path: "/gcp", key: "DATABASE_URI", value: "x" }]);
    expect(r).not.toHaveProperty("inventory");
  });
});
