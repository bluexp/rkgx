-- 0005_qr_login_and_magic_links.sql
-- Dynamic web QR scan-to-confirm sessions (PC <-> bound mobile WeChat) and Official Account 1-tap magic login tokens.

CREATE TABLE IF NOT EXISTS qr_login_sessions (
  scan_id TEXT PRIMARY KEY,
  poll_secret_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scanned', 'approved', 'cancelled', 'consumed')),
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_qr_login_expires ON qr_login_sessions(expires_at);

CREATE TABLE IF NOT EXISTS wechat_magic_tokens (
  token_hash TEXT PRIMARY KEY,
  openid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'consumed')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_magic_tokens_expires ON wechat_magic_tokens(expires_at);
