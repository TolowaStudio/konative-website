// Container entrypoint (KON-58): load runtime secrets from Phase into this process's env, then start the
// Next standalone server. Never blocks the site: with no token, or any Phase failure, the server still
// starts and only the features whose keys are missing stay off (they fail closed). Logs names, never values.
import { loadPhaseSecrets } from "./phase-secrets.mjs";

const token = process.env.PHASE_SERVICE_TOKEN?.trim();
// The app never needs the Phase token itself, so it is gone before any app code runs.
delete process.env.PHASE_SERVICE_TOKEN;

if (token) {
  try {
    const { loaded, missing, skipped, from, pathErrors, inventory } = await loadPhaseSecrets({
      token,
      appName: process.env.PHASE_APP?.trim() || "konative",
      appId: process.env.PHASE_APP_ID?.trim() || undefined,
      envName: process.env.PHASE_ENV?.trim() || "Production",
      env: process.env,
    });
    const line = { event: "phase.boot", loaded, missing, plainEnvAlreadySet: skipped, from, ...(Object.keys(pathErrors).length ? { pathErrors } : {}), ...(inventory ? { inventory } : {}) };
    (missing.length ? console.error : console.log)(JSON.stringify(line));
  } catch (err) {
    console.error(JSON.stringify({ event: "phase.boot", error: err instanceof Error ? err.message : "error" }));
  }
} else {
  console.log(JSON.stringify({ event: "phase.boot", skipped: "no PHASE_SERVICE_TOKEN" }));
}

await import("./server.js");
