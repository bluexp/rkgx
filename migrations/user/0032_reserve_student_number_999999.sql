DROP TRIGGER users_assign_student_number;

-- A reserved number can sit above the ordinary sequence. Allocate explicitly
-- so SQLite does not use the highest row number to choose the next one.
-- Include the highest ordinary number for multi-row user inserts, since
-- sqlite_sequence is updated only when the outer insert statement completes.
CREATE TRIGGER users_assign_student_number
AFTER INSERT ON users
BEGIN
  INSERT INTO learner_student_numbers (number, user_id)
  SELECT CASE WHEN last_number = 999998 THEN 1000000 ELSE last_number + 1 END, NEW.id
  FROM (
    SELECT MAX(
      COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'learner_student_numbers'), 0),
      COALESCE((
        SELECT number FROM learner_student_numbers
        WHERE number <> 999999
        ORDER BY number DESC LIMIT 1
      ), 0)
    ) AS last_number
  );
END;
