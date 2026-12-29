/**
 * Pure parsing for the EIA-860M ingest (lib/eia860m-load.ts): no network, no database.
 *
 * Every column is named exactly as the "Planned" sheet prints it, and a missing one stops
 * the run. A guessed header used to load NULL into every row without an error, which left
 * the map's power layer empty (KON-75).
 */
import * as XLSX from "xlsx";

const ORIGIN = "https://www.eia.gov";

const COLUMNS = [
  "Entity Name",
  "Plant ID",
  "Plant Name",
  "Plant State",
  "County",
  "Balancing Authority Code",
  "Nameplate Capacity (MW)",
  "Technology",
  "Planned Operation Month",
  "Planned Operation Year",
  "Status",
  "Latitude",
  "Longitude",
] as const;

type Column = (typeof COLUMNS)[number];

/**
 * The newest monthly workbook linked from the EIA-860M page. EIA keeps next month's link
 * inside an HTML comment, where it redirects to an unrelated page, so comments are ignored.
 */
export function findWorkbookUrl(html: string): string {
  const live = html.replace(/<!--[\s\S]*?-->/g, "");
  const match =
    live.match(/href="([^"]*eia860m\/(?!archive)[^"]*\.xlsx)"/i) ??
    live.match(/href="([^"]*eia860m\/[^"]*\.xlsx)"/i);
  if (!match) throw new Error("Could not find .xlsx link on EIA-860M page");
  return `${ORIGIN}${match[1]}`;
}

const text = (value: unknown): string | null => String(value ?? "").trim() || null;

function numberOrNull(value: unknown): number | null {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? n : null;
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];

/** The workbook's month as YYYY-MM, from the title above the "Planned" sheet's headers. */
export function workbookMonth(workbook: XLSX.WorkBook): string {
  const [[title] = []] = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Planned, { header: 1, range: 0 });
  const [, name = "", year] = /as of\s+([a-z]+)\s+(\d{4})/i.exec(String(title ?? "")) ?? [];
  const month = MONTHS.indexOf(name.toLowerCase()) + 1;
  if (month === 0) throw new Error(`EIA-860M "Planned" sheet title names no month: ${String(title)}`);
  return `${year}-${String(month).padStart(2, "0")}`;
}

/** generation_pipeline rows from the workbook's "Planned" sheet. */
export function parsePlannedGenerators(workbook: XLSX.WorkBook) {
  const sheet = workbook.Sheets.Planned;
  if (!sheet) throw new Error(`No "Planned" sheet in workbook (sheets: ${workbook.SheetNames.join(", ")})`);

  // A title row and a blank row sit above the headers. Raw cell values, because the
  // formatted text of 2640 MW is "2,640.0", which parses as 2.
  const [header = [], ...body] = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    range: 2,
    defval: null,
    raw: true,
  });
  const names = header.map((h) => String(h ?? "").trim());
  const missing = COLUMNS.filter((c) => !names.includes(c));
  if (missing.length > 0) throw new Error(`EIA-860M "Planned" sheet is missing columns: ${missing.join(", ")}`);

  return body.flatMap((cells) => {
    const cell = (column: Column) => cells[names.indexOf(column)];
    const name = text(cell("Plant Name"));
    const state = text(cell("Plant State"));
    // The footer notes and blank rows have no plant name and two-letter state.
    if (!name || state?.length !== 2) return [];
    const lat = numberOrNull(cell("Latitude"));
    const lon = numberOrNull(cell("Longitude"));
    return [
      {
        plant_id: text(cell("Plant ID")) ?? "",
        plant_name: name,
        utility_name: text(cell("Entity Name")),
        state,
        county: text(cell("County")),
        technology: text(cell("Technology")),
        capacity_mw: numberOrNull(cell("Nameplate Capacity (MW)")),
        planned_year: numberOrNull(cell("Planned Operation Year")),
        planned_month: numberOrNull(cell("Planned Operation Month")),
        status_code: text(cell("Status")),
        balancing_authority: text(cell("Balancing Authority Code")),
        location: lat && lon ? `POINT(${lon} ${lat})` : null,
      },
    ];
  });
}
