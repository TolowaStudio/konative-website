/**
 * KON-77: move form records off public (dotless) ids onto private ones.
 *
 * For each record: copy to private.<type>.<old id>, read both back, and delete
 * the original only if the copy matches it. Safe to re-run.
 * Prints counts and ids only, never document contents.
 *
 * Dry run (default): cd web && npx tsx --env-file=.env.local scripts/migrate-inquiry-ids.ts
 * Apply:             cd web && npx tsx --env-file=.env.local scripts/migrate-inquiry-ids.ts --apply
 */
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { createClient, type SanityClient } from "@sanity/client";

import { privateDocumentId } from "../src/lib/forms/privateId";

const TYPES = ["contactInquiry", "auditInquiry", "newsletterSubscriber"];
const DRAFT = "drafts.";

type Doc = { _id: string; _type: string } & Record<string, unknown>;

/** The private id for a record, or null if it already has one. Drafts stay drafts. */
function targetId(doc: Doc): string | null {
  const draft = doc._id.startsWith(DRAFT) ? DRAFT : "";
  const publishedId = doc._id.slice(draft.length);
  return publishedId.includes(".") ? null : draft + privateDocumentId(doc._type, publishedId);
}

/** Document content without the fields that legitimately differ between copies. */
function content(doc: Record<string, unknown>) {
  const { _id, _rev, _createdAt, _updatedAt, ...rest } = doc;
  return rest;
}

export async function migrateInquiryIds(
  client: Pick<SanityClient, "fetch" | "getDocuments" | "createIfNotExists" | "delete">,
  { apply, log = console.log }: { apply: boolean; log?: (line: string) => void },
): Promise<{ found: number; moved: number; failed: number }> {
  const docs = await client.fetch<Doc[]>(`*[_type in $types]`, { types: TYPES });
  const pending = docs.flatMap((doc) => {
    const to = targetId(doc);
    return to ? [{ doc, to }] : [];
  });

  for (const type of TYPES) {
    log(`${type}: ${pending.filter((p) => p.doc._type === type).length} to move`);
  }

  let moved = 0;
  let failed = 0;
  for (const { doc, to } of pending) {
    if (!apply) {
      log(`would move ${doc._id} -> ${to}`);
      continue;
    }
    try {
      const { _rev, _updatedAt, ...body } = doc;
      await client.createIfNotExists({ ...body, _id: to });
      // Re-read the original too, so an edit made since the listing is not lost.
      const [original, copy] = await client.getDocuments([doc._id, to]);
      if (!original || !copy || !isDeepStrictEqual(content(original), content(copy))) {
        failed++;
        log(`FAILED ${doc._id}: copy ${to} does not match, original kept`);
        continue;
      }
      await client.delete(doc._id);
      moved++;
      log(`moved ${doc._id} -> ${to}`);
    } catch (err) {
      failed++;
      // Status only: Sanity error messages can quote document values.
      log(`FAILED ${doc._id}: request error ${(err as { statusCode?: number }).statusCode ?? "unknown"}`);
    }
  }

  log(
    apply
      ? `moved ${moved}, failed ${failed}, of ${pending.length}`
      : `dry run: ${pending.length} to move, nothing written (pass --apply)`,
  );
  return { found: pending.length, moved, failed };
}

async function main() {
  const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
  const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || "production";
  const token = process.env.SANITY_API_TOKEN;
  if (!projectId || !token) {
    throw new Error("NEXT_PUBLIC_SANITY_PROJECT_ID and SANITY_API_TOKEN are required");
  }
  const client = createClient({
    projectId,
    dataset,
    token,
    apiVersion: "2024-01-01",
    useCdn: false,
    perspective: "raw",
  });
  const { failed } = await migrateInquiryIds(client, { apply: process.argv.includes("--apply") });
  if (failed) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : "migration failed");
    process.exit(1);
  });
}
