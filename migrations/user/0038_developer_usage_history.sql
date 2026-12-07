CREATE INDEX developer_accounts_created ON developer_accounts(created_at, user_id);

CREATE TABLE developer_api_daily_usage (
  day_bucket INTEGER NOT NULL CHECK (day_bucket > 0),
  user_id TEXT NOT NULL REFERENCES developer_accounts(user_id) ON DELETE CASCADE,
  request_count INTEGER NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (day_bucket, user_id)
) WITHOUT ROWID;

CREATE INDEX developer_api_daily_usage_user ON developer_api_daily_usage(user_id, day_bucket);

-- Each account's most recent usage day is available from its existing quota counter.
INSERT INTO developer_api_daily_usage (day_bucket, user_id, request_count)
SELECT day_bucket, user_id, day_count FROM developer_accounts WHERE day_bucket > 0 AND day_count > 0;

CREATE TRIGGER developer_accounts_record_api_usage
AFTER UPDATE OF day_bucket, day_count ON developer_accounts
WHEN NEW.day_count > 0 AND (NEW.day_bucket <> OLD.day_bucket OR NEW.day_count <> OLD.day_count)
BEGIN
  INSERT INTO developer_api_daily_usage (day_bucket, user_id, request_count)
  VALUES (NEW.day_bucket, NEW.user_id, NEW.day_count)
  ON CONFLICT (day_bucket, user_id) DO UPDATE SET request_count = excluded.request_count;
END;
