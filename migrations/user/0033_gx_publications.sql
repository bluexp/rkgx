CREATE TABLE gx_publications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('career', 'social')),
  title TEXT NOT NULL,
  city TEXT NOT NULL,
  body TEXT NOT NULL,
  contact_via_partner INTEGER NOT NULL DEFAULT 0 CHECK (contact_via_partner IN (0, 1)),
  gx_cost INTEGER NOT NULL CHECK (gx_cost > 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'published', 'rejected', 'withdrawn')),
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  UNIQUE (user_id, request_key)
);

CREATE INDEX gx_publications_directory ON gx_publications (kind, status, reviewed_at DESC, id DESC);
CREATE INDEX gx_publications_review ON gx_publications (status, created_at, id);
CREATE INDEX gx_publications_owner ON gx_publications (user_id, kind, created_at DESC);
CREATE UNIQUE INDEX gx_publications_pending ON gx_publications (user_id, kind) WHERE status = 'pending';

CREATE TRIGGER gx_publications_charge_on_approval
AFTER UPDATE OF status ON gx_publications
WHEN OLD.status = 'pending' AND NEW.status = 'published'
BEGIN
  UPDATE users SET gx_coins_balance = gx_coins_balance - NEW.gx_cost, updated_at = NEW.reviewed_at
  WHERE id = NEW.user_id AND gx_coins_balance >= NEW.gx_cost;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT, 'publication_gx_insufficient') END;

  INSERT INTO gx_coin_ledger
    (id, user_id, event_type, event_key, delta, balance_after, title, biz_date, created_at)
  SELECT 'gx_' || lower(hex(randomblob(10))), id, 'publication', 'publication:' || NEW.id,
         -NEW.gx_cost, gx_coins_balance,
         CASE NEW.kind WHEN 'career' THEN '发布求职' ELSE '发布交友档案' END,
         date(NEW.reviewed_at, '+8 hours'), NEW.reviewed_at
  FROM users WHERE id = NEW.user_id;
END;
