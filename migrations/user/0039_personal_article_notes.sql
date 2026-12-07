CREATE TABLE personal_article_notes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  article_id TEXT NOT NULL,
  note_text TEXT NOT NULL DEFAULT '' CHECK (length(note_text) <= 500),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (user_id, article_id)
) WITHOUT ROWID;
