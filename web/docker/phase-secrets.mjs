// KON-58: load runtime secrets from Phase when the container starts, so values are never stored in the
// Cloud Run revision spec (anyone with run.services.get can read plain env vars) and Google Secret Manager
// is not used (deprecated fleet-wide). Same pattern as seasonally-living docker/phase-secrets.mjs (TS-5174).
// Plain Node, no dependencies: it runs before the Next server and is copied into the image beside server.js.
//
// The revision holds only PHASE_SERVICE_TOKEN (read-only, scoped to the `konative` Phase app), PHASE_APP and
// PHASE_ENV. This module never logs or returns a value: results hold names only.

export const PHASE_API = "https://api.phase.dev";

/** Phase CLI tokens look like pss_service:v2:<token>:<extra>; the REST API wants the token part. */
export function phaseAuth(token) {
  const t = String(token).trim();
  const parts = t.split(":");
  if (parts[0] === "pss_service" && parts.length >= 3) return `Bearer ServiceAccount ${parts[2]}`;
  if (parts[0] === "pss_user" && parts.length >= 3) return `Bearer User ${parts[2]}`;
  return `Bearer ServiceAccount ${t}`;
}

/** Env var names this site reads at runtime from Phase. A key missing from Phase only disables its feature. */
export const RUNTIME_SECRETS = [
  "SANITY_API_TOKEN",
  "ANTHROPIC_API_KEY",
  "CRON_SECRET",
  "NEWS_INGEST_TOKEN",
  "TWENTY_INTAKE_WEBHOOK_URL",
  "TWENTY_INTAKE_WEBHOOK_TOKEN",
  "GHOST_URL",
  "GHOST_ADMIN_API_KEY",
  "GHOST_CONTENT_API_KEY",
  "BREVO_API_KEY",
  "BREVO_FROM",
  "BREVO_TO",
  "DATABASE_URI",
  "SUPABASE_SERVICE_ROLE_KEY",
  // Optional: absent until the operator adds them. /api/cal/webhook stays fail-closed (503) without the
  // webhook secret; the admin lock is simply off without the access token.
  "ADMIN_ACCESS_TOKEN",
  "CAL_WEBHOOK_SECRET",
];

/**
 * Folders in the Phase app the keys are read from, in precedence order: the first folder that holds a key wins.
 * The konative app keeps its runtime keys under /gcp (copied from the old Secret Manager mirror); / is the fallback.
 */
export const SECRET_PATHS = ["/gcp", "/"];

/**
 * Other Phase key names an env var may be filled from when its own name is absent. Only provider-neutral values:
 * the sender and recipient addresses moved from the Resend naming to Brevo (KON-52). RESEND_API_KEY is deliberately
 * NOT aliased to BREVO_API_KEY: the app sends that key to api.brevo.com, so a Resend key would be handed to the wrong
 * vendor and fail. BREVO_API_KEY must exist in Phase under its own name.
 */
export const KEY_ALIASES = {
  BREVO_FROM: ["RESEND_FROM"],
  BREVO_TO: ["RESEND_TO"],
};

/** Phase keys for env var FOO_BAR: the exact name first, then the hyphenated form (FOO-BAR). Case-insensitive. */
export function keyCandidates(name) {
  const hyphen = name.replaceAll("_", "-");
  return hyphen === name ? [name] : [name, hyphen];
}

async function getJson(url, { auth, fetchImpl, timeoutMs }) {
  // A GET is safe to repeat, so a dropped or cut-off read gets one retry. An HTTP error does not.
  for (let attempt = 1; attempt <= 2; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, {
        headers: { Authorization: auth, Accept: "application/json", "User-Agent": "konative-boot/1.0" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      if (attempt < 2) continue;
      throw new Error(`request failed (${err && err.name ? err.name : "error"})`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    try { return await res.json(); } catch {
      if (attempt < 2) continue;
      throw new Error("response was not JSON");
    }
  }
  throw new Error("unreachable");
}

/** Look the app id up by name, from the apps this token can see. Returns null when it is not visible. */
export async function resolveAppId(appName, ctx, base = PHASE_API) {
  const body = await getJson(`${base}/v1/apps/`, ctx);
  const list = Array.isArray(body) ? body : body && Array.isArray(body.data) ? body.data : null;
  if (!list) throw new Error("unexpected apps response");
  const hit = list.find((a) => a && typeof a.name === "string" && a.name.toLowerCase() === appName.toLowerCase());
  return hit && typeof hit.id === "string" ? hit.id : null;
}

/**
 * Names-only inventory of what the app holds, for the boot log when keys are missing: for each environment, the
 * secret key names and folder paths (never values, never the response body). Lets the operator see whether the
 * keys sit in another environment or folder, or under another name, without reading Phase by hand.
 */
export async function inventoryApp({ id, envNames = ["Production", "Staging", "Development"], ctx, base = PHASE_API, cap = 150 }) {
  const out = {};
  await Promise.all(envNames.map(async (envName) => {
    try {
      const q = new URLSearchParams({ app_id: id, env: envName });
      const body = await getJson(`${base}/v1/secrets/?${q}`, ctx);
      const list = Array.isArray(body) ? body : body && Array.isArray(body.data) ? body.data : [];
      const names = list.filter((x) => x && typeof x.key === "string").map((x) => `${typeof x.path === "string" ? x.path : "/"}:${x.key}`);
      out[envName] = { count: names.length, names: names.sort().slice(0, cap) };
    } catch (err) {
      out[envName] = { error: err instanceof Error ? err.message : "error" };
    }
  }));
  return out;
}

/** Index one folder's secrets by upper-cased key. A key present twice in one folder is ambiguous, so it is dropped. */
function indexFolder(body, path) {
  const list = Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray(body.data) ? body.data : null;
  if (!list) throw new Error("unexpected response");
  const byKey = new Map();
  const dup = new Set();
  for (const x of list) {
    if (!x || typeof x !== "object" || typeof x.key !== "string") continue;
    if (typeof x.path === "string" && x.path !== path) continue;
    if (typeof x.value !== "string") continue;
    const k = x.key.toUpperCase();
    if (byKey.has(k)) dup.add(k);
    byKey.set(k, x.value);
  }
  for (const k of dup) byKey.delete(k);
  return byKey;
}

/**
 * Fill every missing env var from Phase. One read per folder (SECRET_PATHS), then each name is looked up in memory:
 * its own key (exact, then hyphenated) in each folder in precedence order, then its aliases the same way.
 * Never overrides a value already in `env`. Never logs or returns a value: results hold names only.
 * Returns { loaded, missing:[{name,reason}], skipped, from:{name:"/path:KEY"}, pathErrors }.
 */
export async function loadPhaseSecrets({
  token, appName, appId, envName = "Production", paths = SECRET_PATHS, names = RUNTIME_SECRETS, aliases = KEY_ALIASES, env,
  fetchImpl = globalThis.fetch, base = PHASE_API, timeoutMs = 10000,
}) {
  const ctx = { auth: phaseAuth(token), fetchImpl, timeoutMs };
  const loaded = [];
  const missing = [];
  const from = {};
  const pathErrors = {};
  const skipped = names.filter((n) => env[n]);
  const wanted = names.filter((n) => !env[n]);
  if (!wanted.length) return { loaded, missing, skipped, from, pathErrors };
  const failAll = (reason) => ({
    loaded, skipped, from, pathErrors,
    missing: wanted.map((name) => ({ name, reason })).sort((a, b) => a.name.localeCompare(b.name)),
  });

  let id = appId;
  if (!id) {
    try { id = await resolveAppId(appName, ctx, base); } catch (err) {
      return failAll(`app lookup failed: ${err instanceof Error ? err.message : "error"}`);
    }
    if (!id) return failAll(`Phase app "${appName}" is not visible to this token`);
  }

  const folders = new Map();
  await Promise.all(paths.map(async (path) => {
    try {
      const q = new URLSearchParams({ app_id: id, env: envName, path });
      folders.set(path, indexFolder(await getJson(`${base}/v1/secrets/?${q}`, ctx), path));
    } catch (err) {
      pathErrors[path] = err instanceof Error ? err.message : "error";
    }
  }));
  if (!folders.size) return failAll(`no folder could be read: ${Object.values(pathErrors)[0] ?? "error"}`);

  for (const name of wanted) {
    const keys = [...keyCandidates(name), ...(aliases[name] ?? []).flatMap(keyCandidates)];
    let hit = null;
    for (const key of keys) {
      for (const path of paths) {
        const v = folders.get(path)?.get(key.toUpperCase());
        if (typeof v === "string" && v.trim() !== "") { hit = { v, source: `${path}:${key}` }; break; }
      }
      if (hit) break;
    }
    if (!hit) { missing.push({ name, reason: "not found in Phase" }); continue; }
    env[name] = hit.v;
    loaded.push(name);
    from[name] = hit.source;
  }
  loaded.sort();
  missing.sort((a, b) => a.name.localeCompare(b.name));
  // Nothing loaded: say what the app does hold (names only) so the cause is visible in the boot log.
  let inventory;
  if (!loaded.length) {
    try { inventory = await inventoryApp({ id, ctx, base }); } catch { /* diagnostics must never break boot */ }
  }
  return { loaded, missing, skipped, from, pathErrors, ...(inventory ? { inventory } : {}) };
}
