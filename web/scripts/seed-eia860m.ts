/**
 * Seed generation_pipeline from EIA-860M (Monthly Preliminary Electric Generator Inventory).
 *
 * Source: https://www.eia.gov/electricity/data/eia860m/
 * Sheet:  "Planned" — proposed/planned utility-scale generators (parsing: lib/eia860m.ts)
 *
 * Usage (from web/, with DATABASE_URI in .env.local):
 *   npx tsx --env-file=.env.local scripts/seed-eia860m.ts
 *
 * Optionally override the download URL:
 *   EIA860M_URL=https://... npx tsx scripts/seed-eia860m.ts
 */

import { findWorkbookUrl, parsePlannedGenerators } from "./lib/eia860m";
import { recordIngest, replaceAllRows, requireDatabase, runScript } from "./lib/intel-db";
import * as XLSX from "xlsx";
import https from "https";
import http from "http";
import fs from "fs";
import path from "path";

requireDatabase();

// EIA-860M URL: resolve current month from their index page, or override via env
const BASE_URL = "https://www.eia.gov/electricity/data/eia860m/";

async function resolveDownloadUrl(): Promise<string> {
  if (process.env.EIA860M_URL) return process.env.EIA860M_URL;

  return findWorkbookUrl(await fetchText(BASE_URL));
}

function fetchText(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith("https") ? https : http;
    mod.get(url, { headers: { "User-Agent": "konative-ingest/1.0" } }, (res) => {
      if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
        fetchText(res.headers.location).then(resolve).catch(reject);
        return;
      }
      let data = "";
      res.on("data", (c) => { data += c; });
      res.on("end", () => resolve(data));
      res.on("error", reject);
    }).on("error", reject);
  });
}

async function downloadBinary(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const mod = url.startsWith("https") ? https : http;
    const go = (u: string) =>
      mod.get(u, { headers: { "User-Agent": "konative-ingest/1.0" } }, (res) => {
        if ((res.statusCode === 301 || res.statusCode === 302) && res.headers.location) {
          go(res.headers.location!);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} from ${u}`));
          return;
        }
        res.pipe(file);
        file.on("finish", () => { file.close(); resolve(); });
      }).on("error", reject);
    go(url);
  });
}

async function main() {
  const xlsxPath = path.join(process.cwd(), ".tmp-eia860m.xlsx");

  try {
    const url = await resolveDownloadUrl();
    console.log(`Downloading EIA-860M from:\n  ${url}`);
    await downloadBinary(url, xlsxPath);
    console.log("  ✓ Downloaded");
  } catch (e) {
    console.error("  ✗ Download failed:", e);
    console.error('  Try: EIA860M_URL="https://www.eia.gov/electricity/data/eia860m/xls/<file>.xlsx" npx tsx scripts/seed-eia860m.ts');
    process.exit(1);
  }

  const workbook = XLSX.readFile(xlsxPath);
  console.log("  Sheets:", workbook.SheetNames);

  const records = parsePlannedGenerators(workbook);
  console.log(`  ${records.length} valid planned generator records`);

  console.log(`  Replacing generation_pipeline with ${records.length} records…`);
  const inserted = await replaceAllRows("generation_pipeline", records);
  console.log("  ✓ Done.");

  await recordIngest({ key: "eia_860m", name: "EIA-860M Planned Generators" }, inserted);

  fs.unlinkSync(xlsxPath);
  console.log(`\nEIA-860M seed complete. ${inserted} planned generators inserted.`);
}

runScript(main);
