import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  formatUsdCompact,
  parseAwardAmountUsd,
  sumAwardAmountsUsd,
} from "../tbcpAwardAmount";

const webRoot = resolve(import.meta.dirname, "../../../..");

describe("KON-58 TBCP award totals", () => {
  it("parses comma-separated and string dollar amounts", () => {
    expect(parseAwardAmountUsd("1,250,000")).toBe(1_250_000);
    expect(parseAwardAmountUsd("750000")).toBe(750_000);
    expect(parseAwardAmountUsd("$1,250,000")).toBe(1_250_000);
    expect(parseAwardAmountUsd("not-a-number")).toBe(0);
  });

  it("sums string amounts without NaN (naive reduce concatenates strings)", () => {
    const rows = [
      { award_amount_usd: "1000000" },
      { award_amount_usd: "2000000" },
      { award_amount_usd: null },
    ];
    expect(sumAwardAmountsUsd(rows)).toBe(3_000_000);

    const naive = rows.reduce(
      (s, r) => s + ((r.award_amount_usd as number | null) ?? 0),
      0,
    );
    expect(typeof naive).toBe("string");
    expect(sumAwardAmountsUsd(rows)).not.toBe(naive);
  });

  it("formats compact totals without a NaN substring", () => {
    const total = sumAwardAmountsUsd([
      { award_amount_usd: "1500000000" },
      { award_amount_usd: "700000000" },
    ]);
    const display = formatUsdCompact(total);
    expect(display).not.toMatch(/NaN/);
    expect(display).toBe("$2.20B");
  });

  it("301-redirects duplicate tribal DB URLs to canonical routes", () => {
    const src = readFileSync(resolve(webRoot, "next.config.ts"), "utf8");
    expect(src).toContain(
      '{ source: "/tribal/index", destination: "/tribal/awards", permanent: true }',
    );
    expect(src).toContain(
      '{ source: "/tribal/grants", destination: "/tribal/funding-navigator", permanent: true }',
    );
  });

  it("lists only canonical tribal duplicates in the sitemap", () => {
    const src = readFileSync(resolve(webRoot, "src/app/sitemap.ts"), "utf8");
    expect(src).not.toContain("${BASE}/tribal/grants");
    expect(src).not.toContain("${BASE}/tribal/index");
    expect(src).toContain("${BASE}/tribal/awards");
    expect(src).toContain("${BASE}/tribal/funding-navigator");
  });
});