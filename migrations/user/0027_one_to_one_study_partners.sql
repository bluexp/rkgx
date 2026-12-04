ALTER TABLE study_partner_requests ADD COLUMN ended_at TEXT;

CREATE TABLE study_partner_slots (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id TEXT NOT NULL REFERENCES study_partner_requests(request_id) ON DELETE CASCADE
);

CREATE INDEX idx_study_partner_slots_request ON study_partner_slots(request_id);

INSERT INTO study_partner_slots (user_id, request_id)
SELECT sender_id, request_id FROM study_partner_requests WHERE status = 'accepted'
UNION ALL
SELECT recipient_id, request_id FROM study_partner_requests WHERE status = 'accepted';

CREATE TRIGGER study_partner_slots_on_new_pair
AFTER INSERT ON study_partner_requests
WHEN NEW.status = 'accepted' AND NEW.ended_at IS NULL
BEGIN
  INSERT INTO study_partner_slots (user_id, request_id)
  VALUES (NEW.sender_id, NEW.request_id), (NEW.recipient_id, NEW.request_id);
END;

CREATE TRIGGER study_partner_slots_on_accept
AFTER UPDATE OF status, ended_at ON study_partner_requests
WHEN NEW.status = 'accepted' AND NEW.ended_at IS NULL
 AND (OLD.status <> 'accepted' OR OLD.ended_at IS NOT NULL)
BEGIN
  INSERT INTO study_partner_slots (user_id, request_id)
  VALUES (NEW.sender_id, NEW.request_id), (NEW.recipient_id, NEW.request_id);
END;

CREATE TRIGGER study_partner_slots_on_end
AFTER UPDATE OF status, ended_at ON study_partner_requests
WHEN OLD.status = 'accepted' AND OLD.ended_at IS NULL
 AND (NEW.status <> 'accepted' OR NEW.ended_at IS NOT NULL)
BEGIN
  DELETE FROM study_partner_slots WHERE request_id = OLD.request_id;
END;

CREATE TRIGGER users_end_study_partnership_on_role_change
AFTER UPDATE OF role ON users
WHEN OLD.role = 'learner' AND NEW.role <> 'learner'
BEGIN
  UPDATE study_partner_requests SET ended_at = datetime('now')
  WHERE request_id = (SELECT request_id FROM study_partner_slots WHERE user_id = OLD.id);
END;

CREATE TABLE study_partner_likes (
  sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  liked_on TEXT NOT NULL,
  PRIMARY KEY (sender_id, recipient_id, liked_on),
  CHECK (sender_id <> recipient_id)
);

CREATE INDEX idx_study_partner_likes_recipient ON study_partner_likes(recipient_id);
