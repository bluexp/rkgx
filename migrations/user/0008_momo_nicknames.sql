-- 0008_momo_nicknames.sql
-- Randomly assign unique Momo + 4-digit nicknames to learners still using default placeholder names.

WITH seed AS (
  SELECT abs(random()) % 10000 AS base
),
unnamed AS (
  SELECT u.id,
         ROW_NUMBER() OVER (ORDER BY random()) AS rn,
         (SELECT base FROM seed) AS base
  FROM users u
  WHERE u.role = 'learner'
    AND (
      trim(u.nickname) = ''
      OR u.nickname IN ('公众号备考学员', '微信备考学员', '备考学员', '微信学员')
    )
)
UPDATE users
SET nickname = (
  SELECT printf('Momo%04d', (base + rn * 237) % 10000)
  FROM unnamed
  WHERE unnamed.id = users.id
)
WHERE id IN (SELECT id FROM unnamed);
