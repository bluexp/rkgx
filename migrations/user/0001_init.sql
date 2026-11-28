-- rkgx-user (D1 read-write learner & WeChat-only auth database)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  wechat_unionid TEXT UNIQUE,
  nickname TEXT NOT NULL DEFAULT '备考学员',
  avatar_url TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'learner' CHECK (role IN ('learner', 'editor', 'admin')),
  target_exam TEXT NOT NULL DEFAULT '2026年下半年',
  daily_goal INTEGER NOT NULL DEFAULT 15,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wechat_identities (
  provider TEXT NOT NULL CHECK (provider IN ('mp_oauth', 'open_qr', 'mp_code', 'dev_mock')),
  openid TEXT NOT NULL,
  unionid TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (provider, openid)
);

CREATE INDEX IF NOT EXISTS idx_wx_user ON wechat_identities(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_agent TEXT NOT NULL DEFAULT '',
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at);

-- For Official Account reply-code login flow (supports unverified/subscription accounts seamlessly)
CREATE TABLE IF NOT EXISTS wechat_login_codes (
  code TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'consumed')),
  openid TEXT,
  nickname TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Objective & practice attempts (idempotent per attempt_key, snapshots question version)
CREATE TABLE IF NOT EXISTS attempts (
  id TEXT PRIMARY KEY,
  idempotency_key TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  bank_type TEXT NOT NULL,
  chapter_code TEXT NOT NULL DEFAULT '',
  section_code TEXT NOT NULL DEFAULT '',
  question_version INTEGER NOT NULL DEFAULT 1,
  selected_answer TEXT NOT NULL,
  correct_answer TEXT NOT NULL,
  is_correct INTEGER NOT NULL,       -- 0 | 1
  is_guessed INTEGER NOT NULL DEFAULT 0,
  viewed_solution INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  error_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_attempts_user_q ON attempts(user_id, question_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attempts_user_chapter ON attempts(user_id, chapter_code);

-- Case study sub-question & essay drafts (cross-device auto-save)
CREATE TABLE IF NOT EXISTS drafts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL CHECK (target_type IN ('case', 'essay')),
  target_id TEXT NOT NULL,
  part_no INTEGER NOT NULL DEFAULT 0,
  content TEXT NOT NULL DEFAULT '',
  self_score INTEGER,
  self_notes TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, target_type, target_id, part_no)
);

-- Spaced repetition queue: Stage 1 = Next Day (+1d), Stage 2 = Day 7 (+7d), Mastered
CREATE TABLE IF NOT EXISTS review_queue (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  chapter_code TEXT NOT NULL DEFAULT '',
  section_code TEXT NOT NULL DEFAULT '',
  stage INTEGER NOT NULL DEFAULT 1,       -- 1: 次日复习, 2: 第7天复测, 3: 已掌握
  reason TEXT NOT NULL DEFAULT 'wrong',   -- wrong | guessed | bookmark
  due_at TEXT NOT NULL,
  last_reviewed_at TEXT,
  wrong_count INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_review_due ON review_queue(user_id, stage, due_at);

CREATE TABLE IF NOT EXISTS bookmarks (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('question', 'case', 'article')),
  entity_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, entity_type, entity_id)
);

CREATE TABLE IF NOT EXISTS errata_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
