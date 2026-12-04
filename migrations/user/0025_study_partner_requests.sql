CREATE TABLE study_partner_requests (
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  responded_at TEXT,
  PRIMARY KEY (sender_id, recipient_id),
  CHECK (sender_id <> recipient_id)
);

CREATE UNIQUE INDEX idx_study_partner_pair
  ON study_partner_requests(min(sender_id, recipient_id), max(sender_id, recipient_id));

CREATE INDEX idx_study_partner_incoming
  ON study_partner_requests(recipient_id, status);

CREATE TRIGGER users_clear_study_partner_rate_limits
AFTER DELETE ON users
BEGIN
  DELETE FROM rate_limits WHERE bucket_key IN (
    'study-partner-lookup:' || OLD.id, 'study-partner-request:' || OLD.id
  );
END;
