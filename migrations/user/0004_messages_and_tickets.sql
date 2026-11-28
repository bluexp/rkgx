-- 0004_messages_and_tickets.sql
-- In-site messaging (super-admin broadcast & direct notices) and learner-to-admin support tickets.

CREATE TABLE IF NOT EXISTS site_messages (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id),
  recipient_user_id TEXT REFERENCES users(id) ON DELETE CASCADE, -- NULL means broadcast to all learners
  category TEXT NOT NULL DEFAULT 'notice' CHECK (category IN ('notice', 'update', 'exam', 'personal')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link_url TEXT NOT NULL DEFAULT '',
  is_pinned INTEGER NOT NULL DEFAULT 0,
  is_published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_site_messages_list
  ON site_messages(is_published, is_pinned DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_site_messages_recipient
  ON site_messages(recipient_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS site_message_reads (
  message_id TEXT NOT NULL REFERENCES site_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (message_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_site_message_reads_user
  ON site_message_reads(user_id);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  ticket_no TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'question' CHECK (category IN ('question', 'content', 'account', 'suggestion', 'other')),
  subject TEXT NOT NULL,
  related_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'replied', 'closed')),
  unread_by_user INTEGER NOT NULL DEFAULT 0,
  unread_by_admin INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_tickets_user
  ON support_tickets(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_admin
  ON support_tickets(status, unread_by_admin DESC, updated_at DESC);

CREATE TABLE IF NOT EXISTS ticket_replies (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_role TEXT NOT NULL CHECK (sender_role IN ('learner', 'admin')),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ticket_replies_ticket
  ON ticket_replies(ticket_id, created_at ASC);
