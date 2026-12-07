CREATE TABLE learner_milestones (
  learner_count INTEGER PRIMARY KEY CHECK (learner_count > 0),
  reached_at TEXT,
  article_views INTEGER CHECK (article_views >= 0),
  CHECK ((reached_at IS NULL) = (article_views IS NULL))
);

INSERT INTO learner_milestones (learner_count)
VALUES (3000), (5000), (8000), (10000);

-- Match the two public homepage counters and snapshot them in the account write transaction.
CREATE TRIGGER users_record_learner_milestone_on_insert
AFTER INSERT ON users
WHEN NEW.role = 'learner'
BEGIN
  UPDATE learner_milestones
  SET reached_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      article_views = (SELECT COALESCE(SUM(view_count), 0) FROM article_stats WHERE series IN ('study', 'notes'))
  WHERE reached_at IS NULL
    AND learner_count <= (SELECT count(*) FROM users WHERE role = 'learner');
END;

CREATE TRIGGER users_record_learner_milestone_on_role_change
AFTER UPDATE OF role ON users
WHEN NEW.role = 'learner' AND OLD.role <> 'learner'
BEGIN
  UPDATE learner_milestones
  SET reached_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
      article_views = (SELECT COALESCE(SUM(view_count), 0) FROM article_stats WHERE series IN ('study', 'notes'))
  WHERE reached_at IS NULL
    AND learner_count <= (SELECT count(*) FROM users WHERE role = 'learner');
END;
