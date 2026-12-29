/**
 * The EIA-860M parser (web/scripts/lib/eia860m.ts) against the header row EIA publishes,
 * copied from the "Planned" sheet of november_generator2026.xlsx (KON-75).
 */
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import { findWorkbookUrl, parsePlannedGenerators } from "../../../../scripts/lib/eia860m";

const HEADER = [
  "Entity ID", "Entity Name", "Plant ID", "Plant Name", "Google Map", "Bing Map", "Plant State", "County",
  "Balancing Authority Code", "Sector", "Generator ID", "Unit Code", "Nameplate Capacity (MW)",
  "Net Summer Capacity (MW)", "Net Winter Capacity (MW)", "Technology", "Energy Source Code",
  "Prime Mover Code", "Planned Operation Month", "Planned Operation Year", "Status", "Latitude", "Longitude",
];

const ROW = [
  11479, "Madison Gas & Electric Co", 68054, "Sunnyside Solar Energy Center", "Map", "Map", "WI", "Dane",
  "MISO", "Electric Utility", "SNSB", "", 2640, 2640, 2640, "Batteries", "MWH",
  "BA", 11, 2027, "(V) Under construction, more than 50 percent complete", 42.985244, -89.43607,
];

function workbook(header: unknown[] = HEADER) {
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Inventory of Planned Generators as of November 2026"],
    [],
    header,
    ROW,
    [],
    ["NOTES: Capacity from facilities under 1 MW is excluded."],
  ]);
  // EIA formats capacity with a thousands separator.
  sheet.M4.z = "#,##0.0";
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, "Planned");
  // Round-trip through the file format, as the script reads a downloaded file.
  return XLSX.read(XLSX.write(book, { type: "buffer", bookType: "xlsx" }), { cellNF: true });
}

describe("parsePlannedGenerators", () => {
  it("reads the planned year and month, and leaves out blank and footnote rows", () => {
    expect(parsePlannedGenerators(workbook())).toEqual([
      {
        plant_id: "68054",
        plant_name: "Sunnyside Solar Energy Center",
        utility_name: "Madison Gas & Electric Co",
        state: "WI",
        county: "Dane",
        technology: "Batteries",
        capacity_mw: 2640,
        planned_year: 2027,
        planned_month: 11,
        status_code: "(V) Under construction, more than 50 percent complete",
        balancing_authority: "MISO",
        location: "POINT(-89.43607 42.985244)",
      },
    ]);
  });

  it("stops on a renamed column instead of loading NULL into every row", () => {
    const renamed = HEADER.map((h) => (h === "Planned Operation Year" ? "Current Year" : h));
    expect(() => parsePlannedGenerators(workbook(renamed))).toThrow(/missing columns: Planned Operation Year/);
  });
});

describe("findWorkbookUrl", () => {
  it("skips the next month's link that EIA leaves commented out", () => {
    const html = `
      <!--<tr><td><a href="/electricity/data/eia860m/xls/december_generator2026.xlsx">XLS</a></td></tr>-->
      <tr><td><a href="/electricity/data/eia860m/xls/november_generator2026.xlsx">XLS</a></td></tr>
      <tr><td><a href="/electricity/data/eia860m/archive/xls/october_generator2026.xlsx">XLS</a></td></tr>`;
    expect(findWorkbookUrl(html)).toBe("https://www.eia.gov/electricity/data/eia860m/xls/november_generator2026.xlsx");
  });
});
