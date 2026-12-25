/**
 * Unified Konative database client — Cloud SQL Postgres on Cloud Run.
 */
import type { IntelDatabase } from "./types";
import { getKonativeDataRuntime } from "./runtime";
import { PostgresDatabaseUnavailableError } from "./postgres-errors";

export class DatabaseUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type IntelDatabaseClient = IntelDatabase;

export async function getD1(): Promise<IntelDatabaseClient> {
  const runtime = getKonativeDataRuntime();

  if (runtime === "postgres") {
    try {
      const { getPostgresD1 } = await import("./postgres");
      return getPostgresD1();
    } catch (error) {
      console.error("Konative Postgres database unavailable", {
        dependency: "postgres",
        operation: "getD1",
        error: errorMessage(error),
      });
      if (error instanceof PostgresDatabaseUnavailableError) {
        throw new DatabaseUnavailableError(error.message);
      }
      throw error;
    }
  }

  console.error("Konative database unavailable", {
    dependency: "database",
    operation: "getD1",
    runtime,
    error: "DATABASE_URI is required for intel database access",
  });
  throw new DatabaseUnavailableError(
    "DATABASE_URI is not configured. Cloud SQL (TOL-314) is required for intel tables.",
  );
}

export function rethrowD1OperationFailure(operation: string, error: unknown): never {
  const runtime = getKonativeDataRuntime();
  console.error("Konative database operation failed", {
    dependency: runtime === "postgres" ? "postgres" : "database",
    operation,
    error: errorMessage(error),
  });
  throw error;
}