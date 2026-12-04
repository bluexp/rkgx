CREATE TABLE member_profile_details (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  birth_month TEXT CHECK (birth_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]' AND substr(birth_month, 6, 2) BETWEEN '01' AND '12'),
  gender TEXT CHECK (gender IN ('male', 'female', 'other')),
  province TEXT,
  show_birth_month INTEGER NOT NULL DEFAULT 0 CHECK (show_birth_month IN (0, 1)),
  show_gender INTEGER NOT NULL DEFAULT 0 CHECK (show_gender IN (0, 1)),
  show_province INTEGER NOT NULL DEFAULT 0 CHECK (show_province IN (0, 1)),
  discoverable_by_number INTEGER NOT NULL DEFAULT 1 CHECK (discoverable_by_number IN (0, 1))
);
