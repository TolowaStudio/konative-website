"use client";

import React, { useState, useEffect } from "react";

/**
 * Counts returned by GET /api/v1/health. The article/feed/deal totals shown on this
 * page come from /api/v1/dashboard/intel instead, so every card agrees with the
 * lists beneath it and with the one database that serves both.
 */
interface HealthData {
  facilitiesScored: number;
  generatorsTracked: number;
  waterSitesIndexed: number;
  networkNodesIndexed: number;
}

interface FeedSource {
  id: string;
  name: string;
  source_type: string;
  last_fetched_at: string | null;
  error_count: number | null;
  is_active: boolean;
}

interface Article {
  id: string;
  title: string;
  source_name: string;
  category: string;
  published_at: string;
  url: string;
}

interface Deal {
  id: string;
  entity_name: string;
  deal_type: string;
  deal_value_usd: number | null;
  status: string;
  power_capacity_mw: number | null;
}

interface CategoryCount {
  category: string;
  count: number;
}

/** Describe a non-2xx API response, including the server's own reason when it gave one. */
async function describeFailure(label: string, res: Response): Promise<string> {
  let reason = "";
  try {
    const body = (await res.json()) as { error?: unknown; emptyTables?: unknown };
    if (typeof body.error === "string") reason = body.error;
    if (Array.isArray(body.emptyTables) && body.emptyTables.length > 0) {
      reason += ` (${body.emptyTables.join(", ")})`;
    }
  } catch {
    // Non-JSON error body: the status code is all we have.
  }
  return `${label} failed with HTTP ${res.status}${reason ? `: ${reason}` : ""}`;
}

function formatCurrency(val: number | null): string {
  if (val == null) return "N/A";
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(1)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(0)}M`;
  return `$${val.toLocaleString()}`;
}

export default function DashboardPage() {
  const [health, setHealth] = useState<HealthData | null>(null);
  const [feeds, setFeeds] = useState<FeedSource[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [categories, setCategories] = useState<CategoryCount[]>([]);
  const [dealsTotal, setDealsTotal] = useState(0);
  const [intelLoaded, setIntelLoaded] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function fetchAll() {
      try {
        const [healthRes, intelRes] = await Promise.all([
          fetch("/api/v1/health"),
          fetch("/api/v1/dashboard/intel"),
        ]);

        const failures: string[] = [];

        if (healthRes.ok) {
          setHealth(await healthRes.json());
        } else {
          failures.push(await describeFailure("Platform health", healthRes));
        }

        if (intelRes.ok) {
          const intel = await intelRes.json();
          setFeeds(intel.feeds ?? []);
          setArticles(intel.articles ?? []);
          setDeals(intel.deals ?? []);
          setDealsTotal(intel.dealsTotal ?? intel.deals?.length ?? 0);
          setCategories(intel.categories ?? []);
          setIntelLoaded(true);
        } else {
          failures.push(await describeFailure("Intelligence data", intelRes));
        }

        setErrors(failures);
      } catch (err) {
        console.error("Dashboard fetch error:", err);
        setErrors([
          `Dashboard data could not be loaded: ${err instanceof Error ? err.message : "network error"}`,
        ]);
      }
      setLoading(false);
    }
    fetchAll();
  }, []);

  if (loading) {
    return (
      <section className="dashboard">
        <div className="dashboard__inner">
          <p className="dashboard__loading">Loading dashboard...</p>
        </div>
      </section>
    );
  }

  const maxCategoryCount = categories.length > 0 ? categories[0].count : 1;
  const totalArticles = categories.reduce((sum, c) => sum + c.count, 0);
  const activeFeeds = feeds.filter((f) => f.is_active).length;

  const categoryLabels: Record<string, string> = {
    power_grid: "Power / Grid",
    investment_ma: "Investment / M&A",
    modular_build: "Modular Build",
    tribal_indigenous: "Tribal / Indigenous",
    saudi_gulf: "Saudi / Gulf",
    supply_chain: "Supply Chain",
    industry_news: "Industry News",
    regulatory: "Regulatory",
  };

  return (
    <section className="dashboard">
      <div className="dashboard__inner">
        <div className="dashboard__header">
          <h1>Dashboard</h1>
          <p>Platform overview and real-time intelligence metrics.</p>
        </div>

        {errors.length > 0 && (
          <div className="dashboard__section" role="alert">
            <h2 className="dashboard__section-title">Some data could not be loaded</h2>
            <ul>
              {errors.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Platform Health */}
        {(health || intelLoaded) && (
          <div className="dashboard__section">
            <h2 className="dashboard__section-title">Platform Health</h2>
            <div className="dashboard__stats">
              {intelLoaded && (
                <>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{totalArticles}</span>
                    <span className="dashboard__stat-label">Published Articles</span>
                  </div>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{activeFeeds}</span>
                    <span className="dashboard__stat-label">Active Feeds</span>
                  </div>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{dealsTotal}</span>
                    <span className="dashboard__stat-label">Deals Tracked</span>
                  </div>
                </>
              )}
              {health && (
                <>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{health.facilitiesScored}</span>
                    <span className="dashboard__stat-label">Facilities Scored</span>
                  </div>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{health.generatorsTracked}</span>
                    <span className="dashboard__stat-label">Generators Tracked</span>
                  </div>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{health.networkNodesIndexed}</span>
                    <span className="dashboard__stat-label">Network Nodes</span>
                  </div>
                  <div className="dashboard__stat-card">
                    <span className="dashboard__stat-value">{health.waterSitesIndexed}</span>
                    <span className="dashboard__stat-label">Water Sites Indexed</span>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Feed Status */}
        {feeds.length > 0 && (
          <div className="dashboard__section">
            <h2 className="dashboard__section-title">Feed Status</h2>
            <div className="dashboard__table-wrap">
              <table className="dashboard__table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Type</th>
                    <th>Last Fetched</th>
                    <th>Errors</th>
                    <th>Active</th>
                  </tr>
                </thead>
                <tbody>
                  {feeds.map((feed) => (
                    <tr key={feed.id}>
                      <td>{feed.name}</td>
                      <td>{feed.source_type}</td>
                      <td>
                        {feed.last_fetched_at
                          ? new Date(feed.last_fetched_at).toLocaleDateString()
                          : "Never"}
                      </td>
                      <td>
                        <span
                          className={`dashboard__error-badge ${
                            feed.error_count === null
                              ? ""
                              : feed.error_count === 0
                                ? "dashboard__error-badge--ok"
                                : feed.error_count <= 3
                                  ? "dashboard__error-badge--warn"
                                  : "dashboard__error-badge--error"
                          }`}
                        >
                          {feed.error_count ?? "—"}
                        </span>
                      </td>
                      <td>{feed.is_active ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Content by Category */}
        {categories.length > 0 && (
          <div className="dashboard__section">
            <h2 className="dashboard__section-title">Content by Category</h2>
            <div className="dashboard__chart">
              {categories.map((cat) => (
                <div key={cat.category} className="dashboard__chart-row">
                  <span className="dashboard__chart-label">
                    {categoryLabels[cat.category] || cat.category}
                  </span>
                  <div className="dashboard__chart-bar-wrap">
                    <div
                      className="dashboard__chart-bar"
                      style={{
                        width: `${(cat.count / maxCategoryCount) * 100}%`,
                      }}
                    />
                  </div>
                  <span className="dashboard__chart-count">{cat.count}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Recent Articles */}
        {articles.length > 0 && (
          <div className="dashboard__section">
            <h2 className="dashboard__section-title">Recent Articles</h2>
            <div className="dashboard__article-list">
              {articles.map((article) => (
                <div key={article.id} className="dashboard__article-row">
                  <a
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dashboard__article-title"
                  >
                    {article.title}
                  </a>
                  <div className="dashboard__article-meta">
                    <span className="dashboard__article-source">
                      {article.source_name}
                    </span>
                    <span className="dashboard__article-badge">
                      {categoryLabels[article.category] || article.category}
                    </span>
                    <time className="dashboard__article-date">
                      {new Date(article.published_at).toLocaleDateString()}
                    </time>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Investment Deals Tracker */}
        {deals.length > 0 && (
          <div className="dashboard__section">
            <h2 className="dashboard__section-title">Investment Deals Tracker</h2>
            <div className="dashboard__table-wrap">
              <table className="dashboard__table">
                <thead>
                  <tr>
                    <th>Entity</th>
                    <th>Type</th>
                    <th>Value</th>
                    <th>Status</th>
                    <th>Power (MW)</th>
                  </tr>
                </thead>
                <tbody>
                  {deals.map((deal) => (
                    <tr key={deal.id}>
                      <td>{deal.entity_name}</td>
                      <td>{deal.deal_type}</td>
                      <td>{formatCurrency(deal.deal_value_usd)}</td>
                      <td>
                        <span className="dashboard__status-badge">
                          {deal.status}
                        </span>
                      </td>
                      <td>
                        {deal.power_capacity_mw
                          ? `${deal.power_capacity_mw.toLocaleString()} MW`
                          : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
