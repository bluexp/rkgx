-- 0003_admin_accounts.sql
-- Dedicated super-admin credentials table (password stored as PBKDF2-HMAC-SHA256 hash; never plaintext).

CREATE TABLE IF NOT EXISTS admin_accounts (
  username TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
