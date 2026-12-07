-- Keep just the last content-open timestamp per account and Beijing day for activity trends.
CREATE TABLE member_activity_access_days (
  biz_date TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_opened_at REAL NOT NULL,
  PRIMARY KEY (biz_date, user_id)
) WITHOUT ROWID;

CREATE INDEX idx_member_activity_access_user ON member_activity_access_days(user_id);
