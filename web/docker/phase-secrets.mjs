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
  // Optional: absent until the operator adds them. /api/cal/webhook stays fail-closed (503) without the
  // webhook secret; the admin lock is simply off without the access token.
  "ADMIN_ACCESS_TOKEN",
  "CAL_WEBHOOK_SECRET",
];

/** Phase keys for env var FOO_BAR: the exact name first, then the hyphenated form (FOO-BAR). Case-insensitive. */
export function keyCandidates(name) {
  const hyphen = name.replaceAll("_", "-");
  return hyphen === name ? [name] : [name, hyphen];
}

/** Pick the one secret for this key out of a Phase response. Throws on any shape it does not understand. */
export function pickValue(body, key, path = "/") {
  const list = Array.isArray(body) ? body : body && typeof body === "object" && Array.isArray(body.data) ? body.data : null;
  if (!list) throw new Error("unexpected response");
  const want = key.toUpperCase();
  const hits = list.filter((s) => s && typeof s === "object" && typeof s.key === "string" && s.key.toUpperCase() === want
    && (typeof s.path !== "string" || s.path === path));
  if (hits.length === 0) return null;
  if (hits.length > 1) throw new Error("more than one secret matches");
  const v = hits[0].value;
  if (typeof v !== "string") throw new Error("secret has no readable value (is server-side encryption on for this app?)");
  return v;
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

/**
 * Fetch every missing secret and set it on `env`. Never overrides a value already in `env` (local runs keep
 * working with plain vars). Never logs or returns a value. A key that cannot be loaded is left unset.
 * Returns { loaded, missing:[{name,reason}], skipped } with names only.
 */
export async function loadPhaseSecrets({
  token, appName, appId, envName = "Production", path = "/", names = RUNTIME_SECRETS, env,
  fetchImpl = globalThis.fetch, base = PHASE_API, timeoutMs = 10000,
}) {
  const ctx = { auth: phaseAuth(token), fetchImpl, timeoutMs };
  const loaded = [];
  const missing = [];
  const skipped = names.filter((n) => env[n]);
  const wanted = names.filter((n) => !env[n]);
  if (!wanted.length) return { loaded, missing, skipped };

  let id = appId;
  if (!id) {
    try { id = await resolveAppId(appName, ctx, base); } catch (err) {
      const reason = `app lookup failed: ${err instanceof Error ? err.message : "error"}`;
      return { loaded, missing: wanted.map((name) => ({ name, reason })).sort((a, b) => a.name.localeCompare(b.name)), skipped };
    }
    if (!id) {
      const reason = `Phase app "${appName}" is not visible to this token`;
      return { loaded, missing: wanted.map((name) => ({ name, reason })).sort((a, b) => a.name.localeCompare(b.name)), skipped };
    }
  }

  await Promise.all(wanted.map(async (name) => {
    try {
      let v = null;
      for (const key of keyCandidates(name)) {
        const q = new URLSearchParams({ app_id: id, env: envName, path, key });
        v = pickValue(await getJson(`${base}/v1/secrets/?${q}`, ctx), key, path);
        if (v !== null && v.trim() !== "") break;
        v = null;
      }
      if (v === null) { missing.push({ name, reason: "not found in Phase" }); return; }
      env[name] = v;
      loaded.push(name);
    } catch (err) {
      missing.push({ name, reason: err instanceof Error ? err.message : "error" });
    }
  }));
  loaded.sort();
  missing.sort((a, b) => a.name.localeCompare(b.name));
  // Everything missing: say what the app does hold (names only) so the cause is visible in the boot log.
  let inventory;
  if (wanted.length && !loaded.length) {
    try { inventory = await inventoryApp({ id, ctx, base }); } catch { /* diagnostics must never break boot */ }
  }
  return { loaded, missing, skipped, ...(inventory ? { inventory } : {}) };
}
