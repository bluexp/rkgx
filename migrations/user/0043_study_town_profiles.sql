CREATE TABLE IF NOT EXISTS study_town_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sharing INTEGER NOT NULL DEFAULT 0 CHECK (sharing IN (0, 1)),
  bio TEXT NOT NULL DEFAULT '' CHECK (length(bio) <= 120)
);
