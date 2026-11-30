-- 0010_security_and_anti_scrape.sql
-- 1. Bind 6-digit WeChat login codes to the originating browser via secret_hash
ALTER TABLE wechat_login_codes ADD COLUMN secret_hash TEXT NOT NULL DEFAULT '';

-- 2. Fixed-window atomic rate limit counters (login brute-force, polling, API burst limits)
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket_key TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_exp ON rate_limits(expires_at);

-- 3. Per-day distinct content access tracker (blocks single-account bulk scraping without hurting normal re-reads)
CREATE TABLE IF NOT EXISTS content_access_daily (
  biz_date TEXT NOT NULL,
  actor_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (biz_date, actor_key, kind, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_content_access_cnt ON content_access_daily(biz_date, actor_key, kind);

CREATE INDEX IF NOT EXISTS idx_content_access_read ON content_access_daily(actor_key, kind, entity_id, biz_date);

CREATE TABLE IF NOT EXISTS content_limit_events (
  biz_date TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (biz_date, user_id, kind, reason)
);

CREATE TABLE IF NOT EXISTS content_watermarks (
  fingerprint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
