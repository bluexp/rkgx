-- Keep existing numbers and assign the next available numbers to staff accounts.
INSERT INTO learner_student_numbers (user_id)
SELECT id FROM users
WHERE NOT EXISTS (SELECT 1 FROM learner_student_numbers WHERE user_id = users.id)
ORDER BY julianday(created_at), id;

DROP TRIGGER users_assign_student_number;
DROP TRIGGER users_assign_student_number_on_role_change;
DROP TRIGGER users_end_study_partnership_on_role_change;

CREATE TRIGGER users_assign_student_number
AFTER INSERT ON users
BEGIN
  INSERT INTO learner_student_numbers (user_id) VALUES (NEW.id);
END;
