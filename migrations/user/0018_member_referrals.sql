CREATE TABLE member_referrals (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE CHECK (
    length(code) = 5 AND code NOT GLOB '*[^23456789ABCDEFGHJKLMNPQRSTUVWXYZ]*'
    AND code GLOB '*[2-9]*' AND code GLOB '*[A-Z]*'
  ),
  referrer_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  referred_at TEXT,
  CHECK (referrer_id IS NULL OR (referrer_id <> user_id AND referred_at IS NOT NULL))
);

CREATE INDEX idx_member_referrals_referrer ON member_referrals(referrer_id);
