-- KON-6: market_intel_articles had no Cloud SQL equivalent, so the dashboard
-- kept reading it from a second database. Translated from
-- web/d1/migrations/0002_market_intel_articles.sql (same TEXT/INTEGER conventions
-- as 0001). Idempotent; apply after 0001_konative_intel.sql.

CREATE TABLE IF NOT EXISTS market_intel_articles (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_name TEXT,
  category TEXT NOT NULL DEFAULT 'news',
  published_at TEXT,
  url TEXT,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT (to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'))
);

CREATE INDEX IF NOT EXISTS market_intel_articles_published_idx
  ON market_intel_articles(is_published, published_at);
