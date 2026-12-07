CREATE TABLE article_highlights (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  article_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  marks_json TEXT NOT NULL,
  PRIMARY KEY (user_id, article_id)
) WITHOUT ROWID;
