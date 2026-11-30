CREATE TABLE IF NOT EXISTS user_suspension_releases (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  suspended_until INTEGER NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL,
  released_by TEXT NOT NULL,
  released_at TEXT NOT NULL
);
