CREATE TABLE learner_student_numbers (
  number INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO learner_student_numbers (user_id)
SELECT id FROM users
WHERE role = 'learner'
ORDER BY julianday(created_at), id;

CREATE TRIGGER users_assign_student_number
AFTER INSERT ON users
WHEN NEW.role = 'learner'
BEGIN
  INSERT INTO learner_student_numbers (user_id) VALUES (NEW.id);
END;

CREATE TRIGGER users_assign_student_number_on_role_change
AFTER UPDATE OF role ON users
WHEN NEW.role = 'learner' AND OLD.role <> 'learner'
  AND NOT EXISTS (SELECT 1 FROM learner_student_numbers WHERE user_id = NEW.id)
BEGIN
  INSERT INTO learner_student_numbers (user_id) VALUES (NEW.id);
END;
