/**
 * KON-78 (one-off): delete the two KON-65 test records, then run the KON-77
 * migration and check the result. Dry run unless --apply.
 *
 * Run by .github/workflows/kon-78-migrate-inquiry-records.yml. This repo is
 * public and so are its Actions logs: print counts only, never ids or contents.
 */
import { pathToFileURL } from "node:url";
import { createClient, type SanityClient } from "@sanity/client";

import { migrateInquiryIds } from "./migrate-inquiry-ids";

const TYPES = ["contactInquiry", "auditInquiry", "newsletterSubscriber"];
const TEST_IDS = ["7x6OKojjtCcYlS1qOGvmN5", "T6YHTR900rG0LpHIWI47oM"];
const TEST_MARKER = "KON-65";

type Client = Pick<SanityClient, "fetch" | "getDocuments" | "createIfNotExists" | "delete">;
type Counts = Record<string, number>;

const COUNT = `count(*[_type == $type])`;

async function counts(countOf: (type: string) => Promise<number>): Promise<Counts> {
  const result: Counts = {};
  for (const type of TYPES) result[type] = await countOf(type);
  return result;
}

const total = (c: Counts) => Object.values(c).reduce((sum, n) => sum + n, 0);

export async function operate(
  client: Client,
  publicCount: (type: string) => Promise<number>,
  { apply, log = console.log }: { apply: boolean; log?: (line: string) => void },
): Promise<boolean> {
  const authenticated = () => counts((type) => client.fetch<number>(COUNT, { type }));
  const before = await authenticated();
  log(`before, authenticated: ${JSON.stringify(before)}`);
  log(`before, public:        ${JSON.stringify(await counts(publicCount))}`);

  // A test record may already sit on its private id if an earlier run moved it.
  const ids = TEST_IDS.flatMap((id) => [id, `private.contactInquiry.${id}`]);
  const found = (await client.getDocuments(ids)).flatMap((doc) => (doc ? [doc] : []));
  const tests = found.filter((doc) => JSON.stringify(doc).includes(TEST_MARKER));
  if (tests.length !== found.length) {
    log(`STOP: ${found.length - tests.length} listed record(s) carry no test marker, nothing written`);
    return false;
  }
  log(`test records ${apply ? "to delete" : "that would be deleted"}: ${tests.length}`);
  if (apply) for (const doc of tests) await client.delete(doc._id);

  const { failed } = await migrateInquiryIds(client, {
    apply,
    // The migration names ids in its per-record lines: keep them out of the log.
    log: (line) => {
      if (/^(would move|moved \S+ ->)/.test(line)) return;
      log(line.replace(/^FAILED \S+:/, "FAILED <id>:").replace(/copy \S+/, "copy <id>"));
    },
  });
  if (!apply) return true;

  const after = await authenticated();
  const open = await counts(publicCount);
  log(`after, authenticated: ${JSON.stringify(after)}`);
  log(`after, public:        ${JSON.stringify(open)}`);
  const expected = total(before) - tests.length;
  const ok = failed === 0 && total(open) === 0 && total(after) === expected;
  log(`${ok ? "PASS" : "FAIL"}: public ${total(open)} (want 0), authenticated ${total(after)} (want ${expected})`);
  return ok;
}

async function main() {
  const projectId = process.env.NEXT_PUBLIC_SANITY_PROJECT_ID;
  const dataset = process.env.NEXT_PUBLIC_SANITY_DATASET || "production";
  const token = process.env.SANITY_API_TOKEN;
  if (!projectId || !token) {
    throw new Error("NEXT_PUBLIC_SANITY_PROJECT_ID and SANITY_API_TOKEN are required");
  }
  const config = { projectId, dataset, apiVersion: "2024-01-01", useCdn: false, perspective: "raw" as const };
  // What anyone on the internet can see: a plain request with no credential, on purpose.
  const publicCount = async (type: string) => {
    const query = new URLSearchParams({ query: COUNT, $type: JSON.stringify(type), perspective: "raw" });
    const res = await fetch(`https://${projectId}.api.sanity.io/v2024-01-01/data/query/${dataset}?${query}`);
    if (!res.ok) throw Object.assign(new Error("public count failed"), { statusCode: res.status });
    return ((await res.json()) as { result: number }).result;
  };
  const ok = await operate(createClient({ ...config, token }), publicCount, {
    apply: process.argv.includes("--apply"),
  });
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // Status only: Sanity error messages can quote ids and document values.
    console.error(`KON-78 run failed: status ${(err as { statusCode?: number }).statusCode ?? "unknown"}`);
    process.exit(1);
  });
}
