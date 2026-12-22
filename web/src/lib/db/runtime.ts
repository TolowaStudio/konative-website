/**
 * Runtime detection for Konative data access.
 *
 * Production runs on Cloud Run with Postgres (`DATABASE_URI`).
 * Local `next dev` may omit `DATABASE_URI`; intel routes surface availability errors.
 */

export type KonativeDataRuntime = "postgres" | "unconfigured-node";

/** True when running on Google Cloud Run (K_SERVICE is injected by the platform). */
export function isCloudRunRuntime(): boolean {
  return Boolean(process.env.K_SERVICE);
}

export function getKonativeDataRuntime(): KonativeDataRuntime {
  if (process.env.DATABASE_URI) {
    return "postgres";
  }
  return "unconfigured-node";
}