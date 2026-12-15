import { statSync } from "node:fs";
import { join } from "node:path";

const webRoot = process.cwd();

/** Last content change for a route, from the page module mtime at build time (not request time). */
export function lastModifiedFromPage(pageFile: string, fallback: Date = new Date("2024-01-01")): Date {
  try {
    return statSync(join(webRoot, pageFile)).mtime;
  } catch {
    return fallback;
  }
}