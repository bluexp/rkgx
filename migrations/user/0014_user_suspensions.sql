-- Store temporary suspensions as Unix timestamps. Apply the rule at session issuance
-- so all authentication methods respect it, including requests crossing a deploy.
CREATE TABLE IF NOT EXISTS user_suspensions (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  started_at INTEGER NOT NULL,
  suspended_until INTEGER NOT NULL CHECK (suspended_until > started_at),
  reason TEXT NOT NULL
);

CREATE TRIGGER IF NOT EXISTS sessions_reject_suspended_user
BEFORE INSERT ON sessions
FOR EACH ROW WHEN EXISTS (
  SELECT 1 FROM user_suspensions WHERE user_id = NEW.user_id AND suspended_until > unixepoch()
)
BEGIN
  SELECT RAISE(ABORT, 'account_suspended');
END;

CREATE TRIGGER IF NOT EXISTS user_suspensions_revoke_sessions_on_insert
AFTER INSERT ON user_suspensions
FOR EACH ROW WHEN NEW.suspended_until > unixepoch()
BEGIN
  DELETE FROM sessions WHERE user_id = NEW.user_id;
END;

CREATE TRIGGER IF NOT EXISTS user_suspensions_revoke_sessions_on_update
AFTER UPDATE OF suspended_until ON user_suspensions
FOR EACH ROW WHEN NEW.suspended_until > unixepoch()
BEGIN
  DELETE FROM sessions WHERE user_id = NEW.user_id;
END;
