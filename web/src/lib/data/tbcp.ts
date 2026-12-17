import {
  CloudflareBindingUnavailableError,
  queryTbcpAwards,
  DatabaseUnavailableError,
} from "@/lib/db";

/**
 * Server-side reader for the `tbcp_awards` table (D1 / Postgres via DATABASE_URI).
 */

export interface TbcpStateStat {
  state: string;
  count: number;
  totalUsd: number;
}

export interface TbcpRoundSplit {
  round1: { count: number; totalUsd: number };
  round2: { count: number; totalUsd: number };
}

export interface TbcpSummary {
  totalAwards: number;
  totalUsd: number;
  distinctStates: number;
  topStatesByUsd: TbcpStateStat[];
  topStatesByCount: TbcpStateStat[];
  roundSplit: TbcpRoundSplit;
}

interface AwardRow {
  state: string | null;
  award_amount_usd: number | string | null;
  nofo_round: string | null;
}

function roundBucket(raw: string | null): "1" | "2" | null {
  if (!raw) return null;
  const s = raw.toLowerCase();
  if (s.includes("1")) return "1";
  if (s.includes("2")) return "2";
  return null;
}

function toNumber(v: number | string | null): number {
  if (v == null) return 0;
  const n = typeof v === "number" ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
}

async function fetchAwardRows(): Promise<AwardRow[] | null> {
  const rows = await queryTbcpAwards("state, award_amount_usd, nofo_round");
  if (!rows || rows.length === 0) return null;
  return rows as AwardRow[];
}

export async function getTbcpSummary(
  topN = 6,
): Promise<TbcpSummary | null> {
  try {
    const rows = await fetchAwardRows();
    if (!rows || rows.length === 0) return null;

    let totalUsd = 0;
    const byState = new Map<string, { count: number; totalUsd: number }>();
    const roundSplit: TbcpRoundSplit = {
      round1: { count: 0, totalUsd: 0 },
      round2: { count: 0, totalUsd: 0 },
    };

    for (const row of rows) {
      const amount = toNumber(row.award_amount_usd);
      totalUsd += amount;

      const state = (row.state || "").trim();
      if (state) {
        const cur = byState.get(state) || { count: 0, totalUsd: 0 };
        cur.count += 1;
        cur.totalUsd += amount;
        byState.set(state, cur);
      }

      const bucket = roundBucket(row.nofo_round);
      if (bucket === "1") {
        roundSplit.round1.count += 1;
        roundSplit.round1.totalUsd += amount;
      } else if (bucket === "2") {
        roundSplit.round2.count += 1;
        roundSplit.round2.totalUsd += amount;
      }
    }

    const stateStats: TbcpStateStat[] = Array.from(byState.entries()).map(
      ([state, v]) => ({ state, count: v.count, totalUsd: v.totalUsd }),
    );

    const topStatesByUsd = [...stateStats]
      .sort((a, b) => b.totalUsd - a.totalUsd)
      .slice(0, topN);

    const topStatesByCount = [...stateStats]
      .sort((a, b) => b.count - a.count)
      .slice(0, topN);

    return {
      totalAwards: rows.length,
      totalUsd,
      distinctStates: byState.size,
      topStatesByUsd,
      topStatesByCount,
      roundSplit,
    };
  } catch (error) {
    if (
      error instanceof CloudflareBindingUnavailableError ||
      error instanceof DatabaseUnavailableError
    ) {
      throw error;
    }
    // The summary block is decorative: any other failure hides it rather than
    // taking down the page, but never silently.
    console.error("TBCP summary unavailable; rendering without it", {
      operation: "getTbcpSummary",
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

export function formatUsdCompact(usd: number): string {
  if (usd >= 1_000_000_000) {
    return `$${(usd / 1_000_000_000).toFixed(2)}B`;
  }
  if (usd >= 1_000_000) {
    return `$${(usd / 1_000_000).toFixed(1)}M`;
  }
  if (usd >= 1_000) {
    return `$${Math.round(usd / 1_000)}K`;
  }
  return `$${Math.round(usd)}`;
}