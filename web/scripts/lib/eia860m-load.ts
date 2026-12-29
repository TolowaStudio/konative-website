/**
 * Download the newest EIA-860M workbook and load it into generation_pipeline (KON-79).
 * Shared by GET /api/ingest-eia860m and scripts/seed-eia860m.ts.
 *
 * Sources, in order: eia.gov, then the Zenodo archive "PUDL Raw EIA Form 860M". eia.gov
 * refuses some scripted clients with a 403; that answer is respected, not worked around.
 * The workbook's month is recorded on data_sources, and an older month is never loaded
 * over a newer one.
 */
import * as XLSX from "xlsx";

import { findWorkbookUrl, parsePlannedGenerators, workbookMonth } from "./eia860m";
import { inTransaction, recordIngest, replaceAllRows } from "./intel-db";
import { listZipMembers, readZipMember, type ReadRange } from "./zip-range";

const EIA_PAGE = "https://www.eia.gov/electricity/data/eia860m/";
const ZENODO_RECORD = "https://zenodo.org/api/records/4281336";
const USER_AGENT = "konative-ingest/1.0 (+https://konative.com)";
/** Per request, so a hung eia.gov still leaves the route time to try Zenodo. */
const TIMEOUT_MS = 60_000;
/** The month of the rows loaded before months were recorded (KON-75). */
const UNRECORDED_MONTH = "2026-11";
const SOURCE = { key: "eia_860m", name: "EIA-860M Planned Generators" };

export interface SourceFailure {
  source: string;
  /** Last HTTP status that source answered with; null if it never answered. */
  status: number | null;
  error: string;
}

export class SourcesFailedError extends Error {
  constructor(readonly failures: SourceFailure[]) {
    super(
      "No EIA-860M source could be loaded: " +
        failures.map((f) => `${f.source} (HTTP ${f.status ?? "no response"}): ${f.error}`).join("; "),
    );
  }
}

interface Workbook {
  /** YYYY-MM, from the sheet's own title. */
  month: string;
  records: ReturnType<typeof parsePlannedGenerators>;
  url: string;
}

type Get = (url: string, headers?: Record<string, string>) => Promise<Response>;

function parse(bytes: Buffer, url: string): Workbook {
  // Only the one sheet: the whole workbook does not need to be in memory.
  const book = XLSX.read(bytes, { sheets: ["Planned"], dense: true });
  const records = parsePlannedGenerators(book);
  if (records.length === 0) throw new Error('The "Planned" sheet holds no generators');
  return { month: workbookMonth(book), records, url };
}

async function fromUrl(get: Get, url: string): Promise<Workbook> {
  const response = await get(url);
  return parse(Buffer.from(await response.arrayBuffer()), url);
}

async function fromEia(get: Get): Promise<Workbook> {
  const page = await get(EIA_PAGE);
  return fromUrl(get, findWorkbookUrl(await page.text()));
}

async function fromZenodo(get: Get): Promise<Workbook> {
  const record = (await (await get(ZENODO_RECORD)).json()) as {
    files?: { key: string; size: number; links: { self: string } }[];
  };
  // Year and month are zero-padded, so the names sort by date.
  const year = (record.files ?? [])
    .filter((f) => /^eia860m-\d{4}\.zip$/.test(f.key))
    .sort((a, b) => a.key.localeCompare(b.key))
    .at(-1);
  if (!year) throw new Error("The latest Zenodo version lists no eia860m-YYYY.zip");

  const read: ReadRange = async (start, end) => {
    const response = await get(year.links.self, { Range: `bytes=${start}-${end}` });
    if (response.status !== 206) {
      // A 200 would be the whole archive; drop it unread.
      await response.body?.cancel();
      throw new Error(`Range request was not honoured (HTTP ${response.status})`);
    }
    return Buffer.from(await response.arrayBuffer());
  };

  const member = (await listZipMembers(read, year.size))
    .filter((m) => /^eia860m-\d{4}-\d{2}\.xlsx$/.test(m.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .at(-1);
  if (!member) throw new Error(`${year.key} holds no monthly workbook`);
  return parse(await readZipMember(read, member), `${year.links.self}#${member.name}`);
}

async function firstWorkbook(overrideUrl: string | undefined) {
  const sources: [string, (get: Get) => Promise<Workbook>][] = overrideUrl
    ? [["EIA860M_URL", (get) => fromUrl(get, overrideUrl)]]
    : [
        ["eia.gov", fromEia],
        ["zenodo", fromZenodo],
      ];

  const failures: SourceFailure[] = [];
  for (const [source, fetchWorkbook] of sources) {
    let status: number | null = null;
    const get: Get = async (url, headers) => {
      const response = await fetch(url, {
        headers: { "User-Agent": USER_AGENT, ...headers },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      status = response.status;
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`HTTP ${response.status} from ${url}`);
      }
      return response;
    };
    try {
      return { source, workbook: await fetchWorkbook(get), failures };
    } catch (error) {
      failures.push({ source, status, error: error instanceof Error ? error.message : String(error) });
      console.warn(`[eia860m] ${source} failed`, failures.at(-1));
    }
  }
  throw new SourcesFailedError(failures);
}

/** Load the newest workbook. Throws, leaving both tables unchanged, if none can be had. */
export async function loadEia860m({ overrideUrl }: { overrideUrl?: string } = {}) {
  const { source, workbook, failures } = await firstWorkbook(overrideUrl);
  const { month, records, url } = workbook;
  const summary = {
    month,
    source,
    url,
    rows: records.length,
    rowsWithoutPlannedYear: records.filter((r) => r.planned_year === null).length,
    failures,
  };

  // One transaction and one lock: the rows and the month that guards them cannot diverge.
  return inTransaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SOURCE.key]);
    const { rows } = await db.query("SELECT notes FROM data_sources WHERE key = $1", [SOURCE.key]);
    const notes = (rows as { notes: string | null }[])[0]?.notes;
    const storedMonth = /workbook_month=(\d{4}-\d{2})/.exec(notes ?? "")?.[1] ?? UNRECORDED_MONTH;

    if (month < storedMonth) {
      const reason = `${source} workbook is ${month}, older than the loaded ${storedMonth}`;
      console.warn(`[eia860m] skipped: ${reason}`);
      return { ...summary, skipped: true as const, reason };
    }

    const inserted = await replaceAllRows("generation_pipeline", records, db);
    await recordIngest({ ...SOURCE, url, notes: `workbook_month=${month}; source=${source}` }, inserted, db);
    return { ...summary, rows: inserted, skipped: false as const };
  });
}
