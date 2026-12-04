-- Assign a built-in avatar once when a learner registers on the web or mini program.
CREATE TRIGGER users_assign_member_avatar
AFTER INSERT ON users
WHEN NEW.role = 'learner'
BEGIN
  UPDATE users
  SET avatar_url = printf('/media/avatars/v1/%s-%d.webp',
    CASE abs(random() % 3) WHEN 0 THEN 'male' WHEN 1 THEN 'female' ELSE 'animal' END,
    1 + abs(random() % 8))
  WHERE id = NEW.id;
END;

-- The launch draw includes learners who already chose an avatar. Later edits persist.
UPDATE users
SET avatar_url = printf('/media/avatars/v1/%s-%d.webp',
  CASE abs(random() % 3) WHEN 0 THEN 'male' WHEN 1 THEN 'female' ELSE 'animal' END,
  1 + abs(random() % 8))
WHERE role = 'learner';
