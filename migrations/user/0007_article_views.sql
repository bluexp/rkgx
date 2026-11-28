-- 0007_article_views.sql
-- Tracks per-document view counts, unique readers, and visitor/learner reading logs.

CREATE TABLE IF NOT EXISTS article_stats (
  article_id TEXT PRIMARY KEY,
  series TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  view_count INTEGER NOT NULL DEFAULT 0,
  unique_readers INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_article_stats_views ON article_stats(view_count DESC);

CREATE TABLE IF NOT EXISTS article_view_logs (
  id TEXT PRIMARY KEY,
  article_id TEXT NOT NULL,
  series TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  visitor_key TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_article_views_article ON article_view_logs(article_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_article_views_user ON article_view_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_article_views_dedupe ON article_view_logs(article_id, visitor_key, created_at DESC);
