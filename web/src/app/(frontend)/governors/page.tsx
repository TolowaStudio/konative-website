import type { Metadata } from "next";

import { fetchGovernorDeskStats } from "@/lib/governorDeskStats";

import GovernorMapClient from "./GovernorMapClient";

export const metadata: Metadata = {
  title: "Market Signals — Stalled Data Center Projects & Tribal Brief | Konative",
  description:
    "A Konative market-signal brief for stalled data center projects, governors, and Tribal / First Nations data-center context across North America.",
};

export default async function GovernorsPage() {
  const stats = await fetchGovernorDeskStats().catch(() => null);

  return (
    <main className="signals-page">
      <section className="signals-hero">
        <div>
          <p className="signals-eyebrow">Market signals · governors · stalled projects</p>
          <h1>Where infrastructure plans stall, procurement risk shows up.</h1>
          <p>
            This working map tracks stalled data-center projects, state-level context, and Tribal / First
            Nations project signals. It is a research surface for connectivity strategy, not a finished
            public-policy product.
          </p>
          {stats?.asOfLabel ? (
            <p className="signals-as-of" style={{ fontSize: 13, opacity: 0.75, marginTop: 12 }}>
              {stats.asOfLabel}
            </p>
          ) : null}
        </div>
        <div className="signals-stat-grid" aria-label="Current signal layers">
          {stats && !stats.hideStalledStat ? (
            <span>
              <strong>{stats.stalledCount}</strong> stalled project records
            </span>
          ) : (
            <span>
              <strong>—</strong> stalled project records (snapshot refreshing)
            </span>
          )}
          {stats ? (
            <span>
              <strong>{stats.governorFocusCount || "—"}</strong> governor focus states
            </span>
          ) : (
            <span>
              <strong>—</strong> governor focus states
            </span>
          )}
          <span>
            <strong>US + CA</strong> Tribal / First Nations context
          </span>
        </div>
      </section>
      <section className="signals-map-shell">
        <GovernorMapClient />
      </section>
    </main>
  );
}